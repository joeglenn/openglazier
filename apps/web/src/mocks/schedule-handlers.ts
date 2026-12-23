import {
  AppointmentChangeSchema,
  AppointmentConfirmSchema,
  BlockedTimeInputSchema,
  BlockedTimeUpdateSchema,
  CrewMemberInputSchema,
  CrewMemberUpdateSchema,
  SCHEDULING_DEFAULTS,
  SchedulingSettingsSchema,
  VersionSchema,
  VisitCreateSchema,
  VisitListQuerySchema,
  VisitUpdateSchema,
  compareCrew,
  findConflicts,
  zonedDayRange,
  zonedParts,
  type PortalAppointment,
  type Visit,
  type VisitSlot,
  type WorkOrder,
} from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler } from 'msw';
import type { z } from 'zod';
import { problem } from './catalog-handlers.js';
import { created, noContent, notFound, now, parseBody, stale, withWork } from './crm-handlers.js';
import { loadDb } from './db.js';
import { randomToken } from './sales-handlers.js';
import { jobProgress, visitTasksOf, type StoredVisit, type WorkDb } from './work-db.js';
import { diary } from './workflow-handlers.js';

/**
 * Stateful MSW mock of docs/contracts/scheduling.md v1; conflicts come from the shared
 * `findConflicts`. Mock-only shortcuts: no routing in the mock, buffer only (every drive time is
 * unknown); no rate limits; the run sheet answers 503; the calendar feed body is a placeholder.
 */

const DAY = 86_400_000;
const tz = () => loadDb().company.timezone;
const settingsOf = (db: WorkDb) => db.scheduling ?? SCHEDULING_DEFAULTS;
const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const illegal = (detail: string) => problem(409, 'ILLEGAL_TRANSITION', detail);
const schedulable = (w: WorkOrder) => w.status === 'DRAFT' || w.status === 'ISSUED';
const iso = (t: string) => new Date(t).toISOString();
const local = (t: string) => {
  const p = zonedParts(t, tz());
  return `${p.date} ${p.time}`;
};

export function parseQuery<S extends z.ZodType>(request: Request, schema: S) {
  const r = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (r.success) return { ok: true as const, data: r.data };
  const errors = r.error.issues.map((i) => ({
    path: i.path.map(String).join('.'),
    message: i.message,
    code: i.code,
  }));
  return {
    ok: false as const,
    res: problem(400, 'VALIDATION_FAILED', 'Request validation failed', errors),
  };
}

function woOf(db: WorkDb, v: StoredVisit) {
  const w = db.workOrders.find((x) => x.id === v.workOrderId);
  const job = db.jobs.find((j) => j.id === w?.jobId);
  if (!w || !job) throw new Error('a visit books a work order of a job');
  return { w, job };
}

function slot(db: WorkDb, v: StoredVisit): VisitSlot {
  const { w, job } = woOf(db, v);
  return {
    id: v.id,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
    crewMemberIds: v.crewMemberIds,
    siteId: job.siteId,
    kind: w.kind,
    materialsReady: jobProgress(db, job).materialsReadyAt !== null,
    live: v.status !== 'CANCELLED' && schedulable(w),
  };
}

export function view(db: WorkDb, v: StoredVisit): Visit {
  const { w, job } = woOf(db, v);
  const site = db.sites.find((s) => s.id === job.siteId);
  const zone = tz();
  const tasks = visitTasksOf(db, v);
  const where =
    site &&
    (site.lat !== null && site.lng !== null
      ? `${String(site.lat)},${String(site.lng)}`
      : site.address);
  return {
    ...v,
    workOrderNumber: w.number,
    workOrderStatus: w.status,
    kind: w.kind,
    jobId: job.id,
    jobNumber: job.number,
    jobTitle: job.title,
    customerName: db.customers.find((c) => c.id === job.customerId)?.name ?? '',
    siteAddress: site?.address ?? null,
    directionsUrl:
      where === undefined
        ? null
        : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(where)}`,
    conflicts: findConflicts(
      slot(db, v),
      db.visits.map((x) => slot(db, x)),
      db.blocks,
      {
        drive: () => null,
        bufferMinutes: settingsOf(db).travelBufferMinutes,
        crewNames: new Map(db.crew.map((c) => [c.id, c.name])),
        time: (t) => zonedParts(t, zone).time,
      },
    ),
    doneAt: v.doneAt ?? null,
    tasks: { total: tasks.length, open: tasks.filter((t) => t.outcome === 'pending').length },
    signedBy: db.signOffs[v.id]?.name ?? null,
  };
}

const byStart = (a: { startsAt: string }, b: { startsAt: string }) =>
  Date.parse(a.startsAt) - Date.parse(b.startsAt);

/** `work_orders.scheduled_for` follows the earliest live visit's local date. */
function syncScheduledFor(db: WorkDb, woId: string) {
  const w = db.workOrders.find((x) => x.id === woId);
  if (!w) return;
  const first = db.visits
    .filter((v) => v.workOrderId === woId && v.status !== 'CANCELLED')
    .sort(byStart)[0];
  const date = first ? zonedParts(first.startsAt, tz()).date : null;
  if (w.scheduledFor === date) return;
  w.scheduledFor = date;
  w.version += 1;
}

function checkCrew(db: WorkDb, ids: readonly string[]) {
  const bad = ids.findIndex((id) => !db.crew.some((c) => c.id === id && c.active));
  return bad < 0 ? undefined : invalid(`crewMemberIds.${String(bad)}`, 'Not an active crew member');
}

function note(db: WorkDb, v: StoredVisit, what: string) {
  const { w, job } = woOf(db, v);
  diary(db, job.id, `Visit for ${w.number} ${what}`);
}

function appointmentView(db: WorkDb, v: StoredVisit): PortalAppointment {
  const full = view(db, v);
  const c = loadDb().company;
  return {
    company: { name: c.name ?? null, phone: c.phone ?? null, email: c.email ?? null },
    kind: full.kind,
    status: v.status,
    timeZone: c.timezone,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
    arrivalFrom: v.startsAt,
    arrivalTo: new Date(Date.parse(v.startsAt) + v.arrivalWindowMinutes * 60_000).toISOString(),
    siteAddress: full.siteAddress,
    workOrderNumber: full.workOrderNumber,
    confirmedAt: v.confirmedAt,
    changeRequestedAt: v.changeRequest?.at ?? null,
  };
}

/** Malformed, unknown, expired and revoked tokens are the same 404. */
function appointment(
  fn: (db: WorkDb, v: StoredVisit, request: Request) => Promise<Response> | Response,
) {
  return withWork(({ db, params, request }) => {
    const t = db.visitTokens.find(
      (x) =>
        x.token === String(params['token']) && !x.revoked && Date.parse(x.expiresAt) > Date.now(),
    );
    const v = t && db.visits.find((x) => x.id === t.visitId);
    return v ? fn(db, v, request) : problem(404, 'NOT_FOUND', 'Not found');
  }, true);
}

const cancelledVisit = () => illegal('A cancelled or done visit cannot change.');
/** v1.2: a cancelled or done visit has no way out (the api's VISIT_FLOW). */
const closed = (v: StoredVisit) => v.status === 'CANCELLED' || v.status === 'DONE';
/** v1.1: the customer can answer only a live visit of a schedulable work order. */
const answerable = (db: WorkDb, v: StoredVisit) => !closed(v) && schedulable(woOf(db, v).w);

export const scheduleHandlers: HttpHandler[] = [
  http.get(
    '/api/crew-members',
    withWork(({ db }) => HttpResponse.json(db.crew.toSorted(compareCrew))),
  ),
  http.post(
    '/api/crew-members',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, CrewMemberInputSchema);
      if (!b.ok) return b.res;
      if (db.crew.some((c) => c.name === b.data.name)) return invalid('name', 'That name is taken');
      const c = { ...b.data, id: crypto.randomUUID(), version: 0 };
      db.crew.push(c);
      return created(c);
    }),
  ),
  http.put(
    '/api/crew-members/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, CrewMemberUpdateSchema);
      if (!b.ok) return b.res;
      const c = db.crew.find((x) => x.id === id);
      if (!c) return notFound('Crew member');
      if (c.version !== b.data.version) return stale('crew member');
      if (db.crew.some((x) => x.id !== id && x.name === b.data.name))
        return invalid('name', 'That name is taken');
      Object.assign(c, CrewMemberInputSchema.parse(b.data), { version: c.version + 1 });
      return HttpResponse.json(c);
    }),
  ),

  http.get(
    '/api/blocked-time',
    withWork(({ db, request }) => {
      const q = parseQuery(request, VisitListQuerySchema);
      if (!q.ok) return q.res;
      const { start, end } = zonedDayRange(q.data.from, q.data.to, tz());
      const crew = q.data.crewMemberId;
      return HttpResponse.json(
        db.blocks
          .filter(
            (b) => Date.parse(b.startsAt) < end.getTime() && start.getTime() < Date.parse(b.endsAt),
          )
          .filter((b) => crew === undefined || b.crewMemberId === null || b.crewMemberId === crew)
          .sort(byStart),
      );
    }),
  ),
  http.post(
    '/api/blocked-time',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, BlockedTimeInputSchema);
      if (!b.ok) return b.res;
      const who = b.data.crewMemberId;
      if (who !== null && !db.crew.some((c) => c.id === who))
        return invalid('crewMemberId', 'Not a crew member');
      const row = {
        ...b.data,
        startsAt: iso(b.data.startsAt),
        endsAt: iso(b.data.endsAt),
        id: crypto.randomUUID(),
        version: 0,
      };
      db.blocks.push(row);
      return created(row);
    }),
  ),
  http.put(
    '/api/blocked-time/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, BlockedTimeUpdateSchema);
      if (!b.ok) return b.res;
      const row = db.blocks.find((x) => x.id === id);
      if (!row) return notFound('Blocked time');
      if (row.version !== b.data.version) return stale('blocked time');
      const who = b.data.crewMemberId;
      if (who !== null && !db.crew.some((c) => c.id === who))
        return invalid('crewMemberId', 'Not a crew member');
      Object.assign(row, {
        crewMemberId: who,
        startsAt: iso(b.data.startsAt),
        endsAt: iso(b.data.endsAt),
        reason: b.data.reason,
        version: row.version + 1,
      });
      return HttpResponse.json(row);
    }),
  ),
  http.delete(
    '/api/blocked-time/:id',
    withWork(({ db, id }) => {
      if (!db.blocks.some((b) => b.id === id)) return notFound('Blocked time');
      db.blocks = db.blocks.filter((b) => b.id !== id);
      return noContent();
    }),
  ),

  http.get(
    '/api/visits',
    withWork(({ db, request }) => {
      const q = parseQuery(request, VisitListQuerySchema);
      if (!q.ok) return q.res;
      const { start, end } = zonedDayRange(q.data.from, q.data.to, tz());
      const crew = q.data.crewMemberId;
      return HttpResponse.json(
        db.visits
          .filter((v) => {
            const s = Date.parse(v.startsAt);
            return v.status !== 'CANCELLED' && s >= start.getTime() && s < end.getTime();
          })
          .filter((v) => crew === undefined || v.crewMemberIds.includes(crew))
          .sort(byStart)
          .map((v) => view(db, v)),
      );
    }),
  ),
  http.get(
    '/api/work-orders/:id/visits',
    withWork(({ db, id }) => {
      if (!db.workOrders.some((w) => w.id === id)) return notFound('Work order');
      return HttpResponse.json(
        db.visits
          .filter((v) => v.workOrderId === id)
          .sort(byStart)
          .map((v) => view(db, v)),
      );
    }),
  ),
  http.get(
    '/api/unscheduled-work-orders',
    withWork(({ db }) =>
      HttpResponse.json(
        db.workOrders
          .filter(
            (w) =>
              schedulable(w) &&
              !db.visits.some((v) => v.workOrderId === w.id && v.status !== 'CANCELLED'),
          )
          .map((w) => {
            const job = db.jobs.find((j) => j.id === w.jobId);
            return {
              id: w.id,
              number: w.number,
              kind: w.kind,
              status: w.status,
              jobId: w.jobId,
              jobNumber: job?.number ?? '',
              customerName: db.customers.find((c) => c.id === job?.customerId)?.name ?? '',
            };
          }),
      ),
    ),
  ),
  http.post(
    '/api/work-orders/:id/visits',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, VisitCreateSchema);
      if (!b.ok) return b.res;
      const w = db.workOrders.find((x) => x.id === id);
      if (!w) return notFound('Work order');
      const bad = checkCrew(db, b.data.crewMemberIds);
      if (bad) return bad;
      if (!schedulable(w))
        return problem(
          422,
          'WO_NOT_SCHEDULABLE',
          'Only a draft or issued work order can be booked.',
        );
      const v: StoredVisit = {
        ...b.data,
        startsAt: iso(b.data.startsAt),
        endsAt: iso(b.data.endsAt),
        id: crypto.randomUUID(),
        version: 0,
        workOrderId: id,
        status: 'SCHEDULED',
        confirmedAt: null,
        changeRequest: null,
      };
      db.visits.push(v);
      visitTasksOf(db, v);
      note(db, v, `booked for ${local(v.startsAt)}`);
      syncScheduledFor(db, id);
      return created(view(db, v));
    }),
  ),
  http.get(
    '/api/visits/:id',
    withWork(({ db, id }) => {
      const v = db.visits.find((x) => x.id === id);
      return v ? HttpResponse.json(view(db, v)) : notFound('Visit');
    }),
  ),
  http.put(
    '/api/visits/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, VisitUpdateSchema);
      if (!b.ok) return b.res;
      const v = db.visits.find((x) => x.id === id);
      if (!v) return notFound('Visit');
      if (v.version !== b.data.version) return stale('visit');
      if (closed(v)) return cancelledVisit();
      const bad = checkCrew(db, b.data.crewMemberIds);
      if (bad) return bad;
      if (!schedulable(woOf(db, v).w))
        return problem(
          422,
          'WO_NOT_SCHEDULABLE',
          'Only a draft or issued work order can be booked.',
        );
      const next = { ...b.data, startsAt: iso(b.data.startsAt), endsAt: iso(b.data.endsAt) };
      const moved =
        next.startsAt !== v.startsAt ||
        next.endsAt !== v.endsAt ||
        next.arrivalWindowMinutes !== v.arrivalWindowMinutes;
      Object.assign(v, next, { version: v.version + 1 });
      if (moved) {
        v.status = 'SCHEDULED';
        note(db, v, `moved to ${local(v.startsAt)}`);
      }
      syncScheduledFor(db, v.workOrderId);
      return HttpResponse.json(view(db, v));
    }),
  ),
  http.post(
    '/api/visits/:id/cancel',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, VersionSchema);
      if (!b.ok) return b.res;
      const v = db.visits.find((x) => x.id === id);
      if (!v) return notFound('Visit');
      if (v.version !== b.data.version) return stale('visit');
      if (closed(v)) return illegal('This visit is already cancelled or done.');
      v.status = 'CANCELLED';
      v.version += 1;
      note(db, v, 'cancelled');
      syncScheduledFor(db, v.workOrderId);
      return HttpResponse.json(view(db, v));
    }),
  ),
  http.post(
    '/api/visits/:id/appointment-link',
    withWork(({ db, request, id }) => {
      const v = db.visits.find((x) => x.id === id);
      if (!v) return notFound('Visit');
      if (v.status === 'CANCELLED') return cancelledVisit();
      const token = randomToken();
      const expiresAt = new Date(Date.parse(v.endsAt) + 30 * DAY).toISOString();
      db.visitTokens.push({ token, visitId: v.id, expiresAt, revoked: false });
      return created({ url: `${new URL(request.url).origin}/a/${token}`, expiresAt });
    }),
  ),

  http.get(
    '/api/settings/scheduling',
    withWork(({ db }) => HttpResponse.json(settingsOf(db))),
  ),
  http.put(
    '/api/settings/scheduling',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, SchedulingSettingsSchema);
      if (!b.ok) return b.res;
      db.scheduling = b.data;
      return HttpResponse.json(b.data);
    }),
  ),
  http.get(
    '/api/run-sheet',
    withWork(() =>
      problem(503, 'EXTERNAL_SERVICE_ERROR', 'The mock api renders no PDF; run the real api.'),
    ),
  ),

  http.get(
    '/api/calendar-feed',
    withWork(({ db }) =>
      HttpResponse.json({ active: db.feed !== null, createdAt: db.feed?.createdAt ?? null }),
    ),
  ),
  http.post(
    '/api/calendar-feed',
    withWork(({ db, request }) => {
      db.feed = { token: randomToken(), createdAt: now() };
      const url = `${new URL(request.url).origin}/api/calendar/${db.feed.token}`;
      return created({
        url,
        webcalUrl: url.replace(/^https?:/, 'webcal:'),
        createdAt: db.feed.createdAt,
      });
    }),
  ),
  http.delete(
    '/api/calendar-feed',
    withWork(({ db }) => {
      db.feed = null;
      return noContent();
    }),
  ),
  http.get(
    '/api/calendar/:token',
    withWork(
      ({ db, params }) =>
        db.feed?.token === String(params['token'])
          ? new HttpResponse('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', {
              headers: { 'content-type': 'text/calendar; charset=utf-8' },
            })
          : problem(404, 'NOT_FOUND', 'Not found'),
      true,
    ),
  ),

  http.get(
    '/api/appointments/:token',
    appointment((db, v) => HttpResponse.json(appointmentView(db, v))),
  ),
  http.post(
    '/api/appointments/:token/confirm',
    appointment(async (db, v, request) => {
      const b = await parseBody(request, AppointmentConfirmSchema);
      if (!b.ok) return b.res;
      if (!answerable(db, v)) return illegal('This appointment can no longer change.');
      if (Date.parse(b.data.startsAt) !== Date.parse(v.startsAt))
        return problem(409, 'APPOINTMENT_CHANGED', 'The appointment time has changed.');
      v.status = 'CONFIRMED';
      v.confirmedAt = now();
      v.version += 1;
      note(db, v, 'confirmed by the customer');
      return HttpResponse.json(appointmentView(db, v));
    }),
  ),
  http.post(
    '/api/appointments/:token/request-change',
    appointment(async (db, v, request) => {
      const b = await parseBody(request, AppointmentChangeSchema);
      if (!b.ok) return b.res;
      if (!answerable(db, v)) return illegal('This appointment can no longer change.');
      v.status = 'CHANGE_REQUESTED';
      v.changeRequest = { message: b.data.message, at: now() };
      v.version += 1;
      note(db, v, `change asked for by the customer: ${b.data.message}`);
      return HttpResponse.json(appointmentView(db, v));
    }),
  ),
];
