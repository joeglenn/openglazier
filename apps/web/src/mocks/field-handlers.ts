import {
  AttachmentTagSchema,
  ClockInSchema,
  ClockOutSchema,
  FIELD_DEFAULTS,
  FieldMeasuresWriteSchema,
  FieldNoteSchema,
  FieldSettingsSchema,
  FieldVisitsQuerySchema,
  IDEMPOTENCY_HEADER,
  PairSchema,
  TimeLogEditSchema,
  UPLOAD_MAX_BYTES,
  VisitDoneSchema,
  VisitTaskOutcomeSchema,
  addDays,
  zonedParts,
  type Design,
  type DiaryEntry,
  type FieldDesign,
  type FieldVisit,
  type TimeLog,
} from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import { MeasurePathError, measureFields, withMeasures } from '@openglazier/core/design-engine';
import { formatCut } from '@openglazier/core/units';
import { drawElevationSvg, drawPlanSvg } from '@openglazier/render';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { z } from 'zod';
import { guard, problem } from './catalog-handlers.js';
import {
  created,
  dataUrl,
  isImage,
  noContent,
  notFound,
  now,
  parseBody,
  stale,
  withWork,
  type WorkCtx,
} from './crm-handlers.js';
import { loadDb } from './db.js';
import { designById, saveDesignInput } from './design-handlers.js';
import { randomToken } from './sales-handlers.js';
import { view as visitView } from './schedule-handlers.js';
import { visitTasksOf, type StoredVisit, type WorkDb } from './work-db.js';

/**
 * Stateful MSW mock of docs/contracts/field.md v1. It refuses what the api refuses: the missing or
 * reused Idempotency-Key, the outcome note, pending tasks, cancelled visits, stale measures, a
 * second clock-in and a skewed `at`. Mock-only shortcuts: photos and signatures are kept as data:
 * URLs (not re-encoded); the og_field cookie is `WorkDb.fieldDevice`; no rate limits; drawings are
 * the real `drawPlanSvg`/`drawElevationSvg` of each design's result.
 */

const MIN = 60_000;
const DAY = 86_400_000;
type Principal = { kind: 'owner' } | { kind: 'crew'; crewMemberId: string; name: string };
const person = (p: Principal) => (p.kind === 'owner' ? null : p.crewMemberId);
const tz = () => loadDb().company.timezone;
const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const illegal = (detail: string) => problem(409, 'ILLEGAL_TRANSITION', detail);
const notVisible = () => problem(404, 'NOT_FOUND', 'Not found');

/** The owner session, else a live device of an active crew member; else the api's 401. */
function principalOf(db: WorkDb, request: Request): Principal | Response {
  const auth = loadDb();
  if (auth.configured && auth.session) {
    const refused = guard(request);
    return refused ?? { kind: 'owner' };
  }
  const d = db.devices.find((x) => x.id === db.fieldDevice && x.revokedAt === null);
  const crew = d && db.crew.find((c) => c.id === d.crewMemberId && c.active);
  if (!d || !crew) return problem(401, 'UNAUTHENTICATED', 'Authentication required');
  if (request.method !== 'GET' && request.headers.get('x-csrf-token') !== d.csrf)
    return problem(403, 'CSRF_FAILED', 'Missing or invalid CSRF token.');
  d.lastSeenAt = now();
  return { kind: 'crew', crewMemberId: crew.id, name: crew.name };
}

/** A device sees its crew member's visits from yesterday through today + 7 (company dates). */
function visible(p: Principal, v: StoredVisit): boolean {
  if (p.kind === 'owner') return true;
  const today = zonedParts(new Date().toISOString(), tz()).date;
  const day = zonedParts(v.startsAt, tz()).date;
  return (
    v.crewMemberIds.includes(p.crewMemberId) &&
    day >= addDays(today, -1) &&
    day <= addDays(today, 7)
  );
}

type FieldCtx = WorkCtx & { p: Principal };
/** Every /field route but pair (withWork's owner guard is replaced by `principalOf`): a principal, and on writes the Idempotency-Key replay rules. */
function field(fn: (c: FieldCtx) => Promise<Response> | Response, keyed = false) {
  return withWork(async (c) => {
    // Mock-only: the worker answers even in airplane mode, so it fails like the network would.
    if (!navigator.onLine) return HttpResponse.error();
    const p = principalOf(c.db, c.request);
    if (p instanceof Response) return p;
    if (!keyed) return fn({ ...c, p });
    // Measures are idempotent by state, so they keep no key.
    return replayable(
      c,
      p.kind === 'owner' ? 'owner' : `crew:${p.crewMemberId}`,
      () => fn({ ...c, p }),
      !new URL(c.request.url).pathname.endsWith('/measures'),
    );
  }, true);
}

/** The api's Idempotency-Key rules: a uuid key per `scope`, a replay answers the stored 2xx, another body is 422. */
export async function replayable(
  c: WorkCtx,
  scope: string,
  fn: () => Promise<Response> | Response,
  keep = true,
): Promise<Response> {
  const raw = c.request.headers.get(IDEMPOTENCY_HEADER) ?? '';
  if (!z.uuid().safeParse(raw).success)
    return problem(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key (a uuid).');
  const key = `${scope}:${raw}`;
  const hash = await hashOf(c.request.clone());
  const seen = c.db.idempotency[key];
  if (seen && seen.hash !== hash)
    return problem(422, 'IDEMPOTENCY_KEY_REUSED', 'That key was used for another request.');
  if (seen)
    return HttpResponse.json(seen.body as object, {
      status: seen.status,
      headers: { 'idempotency-replayed': 'true' },
    });
  const res = await fn();
  // Like the api: only a committed (2xx) write keeps its key.
  if (res.ok && keep)
    c.db.idempotency[key] = { hash, status: res.status, body: await res.clone().json() };
  return res;
}

async function hashOf(request: Request): Promise<string> {
  const path = new URL(request.url).pathname;
  if (!(request.headers.get('content-type') ?? '').startsWith('multipart/'))
    return `${request.method} ${path} ${await request.text()}`;
  const form = await request.formData();
  const parts = [...form.entries()].map(([k, v]) =>
    typeof v === 'string' ? `${k}=${v}` : `${k}:${String(v.size)}`,
  );
  return `${request.method} ${path} ${parts.join('&')}`;
}

/** 400 on `at` when more than 5 min ahead of the server or more than 7 days behind it. */
function skewed(at: string): Response | undefined {
  const t = Date.parse(at);
  if (t > Date.now() + 5 * MIN) return invalid('at', 'This phone’s clock is ahead of the server');
  if (t < Date.now() - 7 * DAY) return invalid('at', 'More than 7 days ago');
  return undefined;
}

function visitFor(c: FieldCtx, id: string): StoredVisit | undefined {
  const v = c.db.visits.find((x) => x.id === id);
  return v && visible(c.p, v) ? v : undefined;
}

const woOf = (db: WorkDb, v: StoredVisit) => db.workOrders.find((w) => w.id === v.workOrderId);
const itemsOf = (db: WorkDb, v: StoredVisit) => {
  const w = woOf(db, v);
  return db.items.filter(
    (i) => i.jobId === w?.jobId && (w.jobItemIds.length === 0 || w.jobItemIds.includes(i.id)),
  );
};
const logView = (db: WorkDb, l: WorkDb['timeLogs'][number]): TimeLog => ({
  ...l,
  who: db.crew.find((c) => c.id === l.crewMemberId)?.name ?? 'Owner',
});
const entryView = (db: WorkDb, e: WorkDb['diary'][number]): DiaryEntry => ({
  ...e,
  jobNumber: db.jobs.find((j) => j.id === e.jobId)?.number ?? '',
});
const fieldDesign = (d: Design, item: string): FieldDesign => ({
  designId: d.id,
  version: d.version,
  name: d.name,
  item,
  moduleId: d.moduleId,
  measures: measureFields(d.input).map((m) => ({ ...m, label: m.path })),
});

function bundle(db: WorkDb, v: StoredVisit): FieldVisit {
  const w = woOf(db, v);
  const job = db.jobs.find((j) => j.id === w?.jobId);
  const units = loadDb().company.units;
  const designed = itemsOf(db, v).flatMap((item) => {
    const d = item.designId === null ? undefined : designById(item.designId);
    return d ? [{ item, d, result: d.result as unknown as DesignResult }] : [];
  });
  const picking = new Map<string, { sku: string; qty: number; lengthTicks: number | null }>();
  for (const { item, result } of designed)
    for (const h of result.hardware) {
      const lengthTicks = h.lengthTicks ?? null;
      const sku = h.finish === undefined ? h.sku : `${h.sku} ${h.finish}`;
      const key = `${sku}\u0000${String(lengthTicks)}`;
      const row = picking.get(key) ?? { sku, qty: 0, lengthTicks };
      row.qty += h.qty * item.qty;
      picking.set(key, row);
    }
  return {
    visit: visitView(db, v),
    customerPhone: db.customers.find((c) => c.id === job?.customerId)?.phone ?? null,
    accessNotes: db.sites.find((s) => s.id === job?.siteId)?.accessNotes ?? '',
    workOrderNotes: w?.notes ?? '',
    glass: designed.flatMap(({ item, result }) =>
      result.panels.map((p) => ({
        item: item.description,
        panelId: p.id,
        widthTicks: p.cutSize.widthTicks,
        heightTicks: p.cutSize.heightTicks,
        glass: `${p.glass.type} ${formatCut(p.glass.thicknessTicks, 16, units)}`,
      })),
    ),
    picking: [...picking.values()],
    drawings: designed.map(({ item, result }) => ({
      item: item.description,
      plan: drawPlanSvg(result),
      elevation: drawElevationSvg(result, { units }),
    })),
    tasks: visitTasksOf(db, v),
    timeLogs: db.timeLogs
      .filter((l) => l.visitId === v.id)
      .sort((a, b) => a.clockIn.localeCompare(b.clockIn))
      .map((l) => logView(db, l)),
    entries: db.diary
      .filter((e) => e.tags.includes(`visit:${v.id}`))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((e) => entryView(db, e)),
    designs: designed.map(({ item, d }) => fieldDesign(d, item.description)),
    fetchedAt: now(),
  };
}

function fieldEntry(
  db: WorkDb,
  v: StoredVisit,
  kind: DiaryEntry['kind'],
  body: string,
  attachments: DiaryEntry['attachments'] = [],
) {
  const w = woOf(db, v);
  const e = {
    id: crypto.randomUUID(),
    jobId: w?.jobId ?? '',
    kind,
    body,
    pinned: false,
    tags: ['field', `visit:${v.id}`],
    createdAt: now(),
    attachments,
  };
  db.diary.push(e);
  return entryView(db, e);
}

const fileError = (message: string) => invalid('file', message);
const list = (s: FormDataEntryValue | null) =>
  (typeof s === 'string' ? s : '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
const sameMeasure = (
  input: unknown,
  ms: readonly { path: string; valueTicks: number; accuracy: string }[],
) => {
  const have = new Map(measureFields(input).map((m) => [m.path, m]));
  return ms.every((m) => {
    const h = have.get(m.path);
    return h?.valueTicks === m.valueTicks && h.accuracy === m.accuracy;
  });
};
function base64Bytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
}

export const fieldHandlers: HttpHandler[] = [
  http.post(
    '/api/field/pair',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, PairSchema);
      if (!b.ok) return b.res;
      const t = db.pairTokens.find(
        (x) => x.token === b.data.token && !x.used && Date.parse(x.expiresAt) > Date.now(),
      );
      const crew = t && db.crew.find((c) => c.id === t.crewMemberId && c.active);
      if (!t || !crew) return notVisible();
      t.used = true;
      const device = {
        id: crypto.randomUUID(),
        crewMemberId: crew.id,
        label: 'Phone',
        createdAt: now(),
        lastSeenAt: null,
        revokedAt: null,
        token: randomToken(),
        csrf: randomToken(),
      };
      db.devices.push(device);
      db.fieldDevice = device.id;
      document.cookie = `og_csrf=${device.csrf}; path=/`;
      return HttpResponse.json({ crewMemberName: crew.name });
    }, true),
  ),
  http.get(
    '/api/field/me',
    field(({ db, p }) => {
      const c = loadDb().company;
      return HttpResponse.json({
        kind: p.kind,
        name: p.kind === 'owner' ? 'Owner' : p.name,
        crewMemberId: person(p),
        timeZone: c.timezone,
        units: c.units,
        stampLocation: (db.fieldSettings ?? FIELD_DEFAULTS).stampLocation,
      });
    }),
  ),
  http.get(
    '/api/field/visits',
    field(({ db, p, request }) => {
      const q = FieldVisitsQuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams),
      );
      if (!q.success) return invalid('date', 'A date such as 2027-01-11');
      const today = zonedParts(new Date().toISOString(), tz()).date;
      if (
        p.kind === 'crew' &&
        (q.data.date < addDays(today, -1) || q.data.date > addDays(today, 7))
      )
        return notVisible();
      return HttpResponse.json(
        db.visits
          .filter(
            (v) =>
              v.status !== 'CANCELLED' &&
              zonedParts(v.startsAt, tz()).date === q.data.date &&
              visible(p, v),
          )
          .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
          .map((v) => visitView(db, v)),
      );
    }),
  ),
  http.get(
    '/api/field/visits/:id',
    field((c) => {
      const v = visitFor(c, c.id);
      return v ? HttpResponse.json(bundle(c.db, v)) : notVisible();
    }),
  ),
  http.post(
    '/api/field/visits/:id/notes',
    field(async (c) => {
      const b = await parseBody(c.request, FieldNoteSchema);
      if (!b.ok) return b.res;
      const v = visitFor(c, c.id);
      return v ? created(fieldEntry(c.db, v, 'note', b.data.body)) : notVisible();
    }, true),
  ),
  http.post(
    '/api/field/visits/:id/photos',
    field(async (c) => {
      const v = visitFor(c, c.id);
      if (!v) return notVisible();
      const form = await c.request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) return fileError('Choose a photo');
      if (file.size > UPLOAD_MAX_BYTES)
        return problem(413, 'REQUEST_REJECTED', 'The request was rejected: Content Too Large.');
      if (!isImage(new Uint8Array(await file.slice(0, 12).arrayBuffer())))
        return fileError('PNG, JPEG or WebP only');
      const tags = AttachmentTagSchema.array().safeParse(list(form.get('attachmentTags')));
      if (!tags.success) return invalid('attachmentTags', 'Unknown attachment tag');
      const body = form.get('body');
      const attachment = {
        id: crypto.randomUUID(),
        mime: file.type || 'image/jpeg',
        bytes: file.size,
        tags: tags.data,
        url: await dataUrl(file),
      };
      return created(
        fieldEntry(c.db, v, 'photo', typeof body === 'string' ? body : '', [attachment]),
      );
    }, true),
  ),
  http.post(
    '/api/field/visits/:id/clock-in',
    field(async (c) => {
      const b = await parseBody(c.request, ClockInSchema);
      if (!b.ok) return b.res;
      const v = visitFor(c, c.id);
      if (!v) return notVisible();
      const bad = skewed(b.data.at);
      if (bad) return bad;
      const who = person(c.p);
      if (c.db.timeLogs.some((l) => l.id === b.data.id))
        return problem(409, 'CONFLICT', 'That time log id is taken.');
      if (c.db.timeLogs.some((l) => l.visitId === v.id && l.crewMemberId === who && !l.clockOut))
        return problem(409, 'ALREADY_CLOCKED_IN', 'You are already clocked in on this visit.');
      const log = {
        id: b.data.id,
        visitId: v.id,
        crewMemberId: who,
        clockIn: new Date(b.data.at).toISOString(),
        clockOut: null,
        lat: b.data.lat,
        lng: b.data.lng,
        source: 'field' as const,
        version: 0,
      };
      c.db.timeLogs.push(log);
      return created(logView(c.db, log));
    }, true),
  ),
  http.post(
    '/api/field/time-logs/:id/clock-out',
    field(async (c) => {
      const b = await parseBody(c.request, ClockOutSchema);
      if (!b.ok) return b.res;
      const log = c.db.timeLogs.find((l) => l.id === c.id && l.crewMemberId === person(c.p));
      const v = log && visitFor(c, log.visitId);
      if (!log || !v) return notVisible();
      const bad = skewed(b.data.at);
      if (bad) return bad;
      const out = new Date(b.data.at).toISOString();
      const span = Date.parse(out) - Date.parse(log.clockIn);
      if (span <= 0) return invalid('at', 'Must be after the clock-in');
      if (span > 16 * 60 * MIN) return invalid('at', 'A time log is at most 16 hours');
      if (log.clockOut !== null && log.clockOut !== out)
        return problem(409, 'CONFLICT', 'The office changed this time log.');
      if (log.clockOut === null) {
        log.clockOut = out;
        log.version += 1;
      }
      return HttpResponse.json(logView(c.db, log));
    }, true),
  ),
  http.put(
    '/api/field/visit-tasks/:id/outcome',
    field(async (c) => {
      const b = await parseBody(c.request, VisitTaskOutcomeSchema);
      if (!b.ok) return b.res;
      const t = c.db.visitTasks.find((x) => x.id === c.id);
      const v = t && visitFor(c, t.visitId);
      if (!t || !v) return notVisible();
      if (v.status === 'DONE') return illegal('This visit is already done.');
      if (v.status === 'CANCELLED') return illegal('The office cancelled this visit.');
      Object.assign(t, { outcome: b.data.outcome, outcomeNote: b.data.note });
      t.version += 1;
      return HttpResponse.json(t);
    }, true),
  ),
  http.put(
    '/api/field/designs/:id/measures',
    field(async (c) => {
      const b = await parseBody(c.request, FieldMeasuresWriteSchema);
      if (!b.ok) return b.res;
      const v = c.db.visits.find(
        (x) => visible(c.p, x) && itemsOf(c.db, x).some((i) => i.designId === c.id),
      );
      const d = designById(c.id);
      const item = v && itemsOf(c.db, v).find((i) => i.designId === c.id);
      if (!v || !d || !item) return notVisible();
      if (sameMeasure(d.input, b.data.measures))
        return HttpResponse.json(fieldDesign(d, item.description));
      if (b.data.version !== d.version) return stale('design');
      let input: unknown;
      try {
        input = withMeasures(d.input, b.data.measures);
      } catch (e) {
        if (!(e instanceof MeasurePathError)) throw e;
        const i = b.data.measures.findIndex((m) => m.path === e.path);
        return invalid(`measures.${String(i)}.path`, 'No measure at that path');
      }
      const next = saveDesignInput(d.id, input as typeof d.input);
      return next ? HttpResponse.json(fieldDesign(next, item.description)) : notVisible();
    }, true),
  ),
  http.post(
    '/api/field/visits/:id/done',
    field(async (c) => {
      const b = await parseBody(c.request, VisitDoneSchema);
      if (!b.ok) return b.res;
      const v = visitFor(c, c.id);
      if (!v) return notVisible();
      if (v.status === 'DONE') return HttpResponse.json(visitView(c.db, v));
      if (v.status === 'CANCELLED') return illegal('The office cancelled this visit.');
      if (visitTasksOf(c.db, v).some((t) => t.outcome === 'pending'))
        return problem(422, 'VISIT_TASKS_PENDING', 'Set an outcome on every task first.');
      const w = woOf(c.db, v);
      if (b.data.completeWorkOrder && w?.status !== 'ISSUED')
        return illegal('Only an issued work order can be finished.');
      let signatureUrl: string | null = null;
      if (b.data.signaturePng !== null) {
        const png = base64Bytes(b.data.signaturePng);
        if (png.length > 256 * 1024 || !(png[0] === 0x89 && png[1] === 0x50))
          return invalid('signaturePng', 'A PNG of at most 256 KB');
        signatureUrl = `data:image/png;base64,${b.data.signaturePng}`;
      }
      const at = new Date(b.data.at).toISOString();
      Object.assign(v, { status: 'DONE', doneAt: at, version: v.version + 1 });
      if (b.data.signedBy !== null) {
        c.db.signOffs[v.id] = { name: b.data.signedBy, at, signatureUrl };
        fieldEntry(c.db, v, 'acceptance', `Visit signed off by ${b.data.signedBy}`);
      } else fieldEntry(c.db, v, 'system', 'Visit marked done');
      if (b.data.completeWorkOrder && w)
        Object.assign(w, { status: 'COMPLETED', completedAt: at, version: w.version + 1 });
      return HttpResponse.json(visitView(c.db, v));
    }, true),
  ),

  // Owner side.
  http.get(
    '/api/settings/field',
    withWork(({ db }) => HttpResponse.json(db.fieldSettings ?? FIELD_DEFAULTS)),
  ),
  http.put(
    '/api/settings/field',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, FieldSettingsSchema);
      if (!b.ok) return b.res;
      db.fieldSettings = b.data;
      return HttpResponse.json(b.data);
    }),
  ),
  http.post(
    '/api/crew-members/:id/devices',
    withWork(({ db, request, id }) => {
      const crew = db.crew.find((c) => c.id === id);
      if (!crew) return notFound('Crew member');
      if (!crew.active) return illegal('Pair phones only for active crew members.');
      const token = randomToken();
      const expiresAt = new Date(Date.now() + 15 * MIN).toISOString();
      db.pairTokens.push({ token, crewMemberId: id, expiresAt, used: false });
      return created({ url: `${new URL(request.url).origin}/pair#${token}`, expiresAt });
    }),
  ),
  http.get(
    '/api/crew-members/:id/devices',
    withWork(({ db, id }) => {
      if (!db.crew.some((c) => c.id === id)) return notFound('Crew member');
      return HttpResponse.json(
        db.devices
          .filter((d) => d.crewMemberId === id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((d) => ({
            id: d.id,
            crewMemberId: d.crewMemberId,
            label: d.label,
            createdAt: d.createdAt,
            lastSeenAt: d.lastSeenAt,
            revokedAt: d.revokedAt,
          })),
      );
    }),
  ),
  http.delete(
    '/api/field-devices/:id',
    withWork(({ db, id }) => {
      const d = db.devices.find((x) => x.id === id);
      if (!d) return notFound('Device');
      d.revokedAt ??= now();
      return noContent();
    }),
  ),
  http.get(
    '/api/jobs/:id/time-logs',
    withWork(({ db, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const visits = new Set(db.visits.filter((v) => woOf(db, v)?.jobId === id).map((v) => v.id));
      return HttpResponse.json(
        db.timeLogs
          .filter((l) => visits.has(l.visitId))
          .sort((a, b) => a.clockIn.localeCompare(b.clockIn))
          .map((l) => logView(db, l)),
      );
    }),
  ),
  http.put(
    '/api/time-logs/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, TimeLogEditSchema);
      if (!b.ok) return b.res;
      const log = db.timeLogs.find((l) => l.id === id);
      if (!log) return notFound('Time log');
      if (log.version !== b.data.version) return stale('time log');
      Object.assign(log, {
        clockIn: new Date(b.data.clockIn).toISOString(),
        clockOut: b.data.clockOut === null ? null : new Date(b.data.clockOut).toISOString(),
        source: 'office',
        version: log.version + 1,
      });
      return HttpResponse.json(logView(db, log));
    }),
  ),
  http.get(
    '/api/visits/:id/field',
    withWork(({ db, id }) => {
      const v = db.visits.find((x) => x.id === id);
      if (!v) return notFound('Visit');
      return HttpResponse.json({
        tasks: visitTasksOf(db, v),
        timeLogs: db.timeLogs
          .filter((l) => l.visitId === id)
          .sort((a, b) => a.clockIn.localeCompare(b.clockIn))
          .map((l) => logView(db, l)),
        signOff: db.signOffs[id] ?? null,
      });
    }),
  ),
];
