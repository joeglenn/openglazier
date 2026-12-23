import { randomUUID } from 'node:crypto';
import {
  DiaryEntrySchema,
  FieldDesignSchema,
  TimeLogSchema,
  VisitSchema,
  VisitTaskSchema,
  type Design,
  type Visit,
  type WorkOrder,
} from '@openglazier/contracts';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Auth } from '../../test-app.js';
import { codeOf, fieldApp, type FieldApp } from './field.test-support.js';

const NOW = new Date('2027-03-03T18:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;

let f: FieldApp;
let ana: { id: string };
let ben: { id: string };
let anaPhone: Auth;
let benPhone: Auth;
beforeAll(async () => {
  f = await fieldApp(NOW);
  ana = await f.crew('Ana');
  ben = await f.crew('Ben');
  anaPhone = await f.pair(ana.id);
  benPhone = await f.pair(ben.id, '10.0.0.10');
});
afterAll(() => f.close());

const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const send = (
  auth: Auth,
  method: 'POST' | 'PUT',
  url: string,
  payload: object,
  key: string = randomUUID(),
) => f.client(auth).req(method, url, payload, { 'idempotency-key': key });
const pathsOf = (res: { json: () => unknown }) =>
  (res.json() as { errors: { path: string }[] }).errors.map((e) => e.path);
const entries = (jobId: string) => f.db.prisma.diaryEntry.findMany({ where: { jobId } });
/** A visit with one plain item (one task) for Ana today. */
const plainVisit = (crew = [ana.id], o: Parameters<FieldApp['visitFor']>[1] = {}) =>
  f.visitFor(crew, { bodies: [null], ...o });
const taskOf = async (visitId: string) =>
  f.db.prisma.visitTask.findFirstOrThrow({ where: { visitId } });

const boundary = 'fieldb';
function photo(auth: Auth, visitId: string, file: Buffer, key = randomUUID(), body = 'After') {
  return f.t.app.inject({
    method: 'POST',
    url: `/api/field/visits/${visitId}/photos`,
    cookies: auth.cookies,
    headers: {
      ...auth.headers,
      'idempotency-key': key,
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="body"\r\n\r\n${body}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="attachmentTags"\r\n\r\nafter,show_customer\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
}

describe('field notes and photos', () => {
  it('a note sent twice with one key is one diary entry tagged visit:<id>; the second answer is replayed (Review Focus 4)', async () => {
    const { visit, job } = await plainVisit();
    const url = `/api/field/visits/${visit.id}/notes`;
    const key = randomUUID();
    const first = await send(anaPhone, 'POST', url, { body: 'Tile is cracked' }, key);
    expect(first.statusCode).toBe(201);
    const again = await send(anaPhone, 'POST', url, { body: 'Tile is cracked' }, key);
    expect([again.statusCode, again.headers['idempotency-replayed'], again.json()]).toEqual([
      201,
      'true',
      first.json(),
    ]);
    expect(DiaryEntrySchema.parse(first.json())).toMatchObject({
      kind: 'note',
      body: 'Ana: Tile is cracked',
      tags: ['field', `visit:${visit.id}`],
    });
    const reused = await send(anaPhone, 'POST', url, { body: 'Something else' }, key);
    expect([reused.statusCode, codeOf(reused)]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    const owner = await send(f.owner, 'POST', url, { body: 'Tile is cracked' }, key);
    expect([owner.statusCode, owner.headers['idempotency-replayed']]).toEqual([201, undefined]);
    const racing = randomUUID();
    const [a, b] = await Promise.all([
      send(anaPhone, 'POST', url, { body: 'Race' }, racing),
      send(anaPhone, 'POST', url, { body: 'Race' }, racing),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json()).toEqual(b.json());
    const bodies = (await entries(job.id)).map((e) => e.body).filter((x) => x !== 'Visit booked');
    expect(bodies.filter((x) => x.includes('Tile is cracked'))).toHaveLength(2);
    expect(bodies.filter((x) => x.includes('Race'))).toHaveLength(1);
    const nokey = await f
      .client(anaPhone)
      .req('POST', url, { body: 'x' }, { 'idempotency-key': '' });
    expect([nokey.statusCode, codeOf(nokey), pathsOf(nokey)]).toEqual([
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
      ['idempotency-key'],
    ]);
    const csrf = await f.t.app.inject({
      method: 'POST',
      url,
      cookies: anaPhone.cookies,
      headers: { 'idempotency-key': randomUUID() },
      payload: { body: 'x' },
    });
    expect([csrf.statusCode, codeOf(csrf)]).toEqual([403, 'CSRF_FAILED']);
    const other = await send(benPhone, 'POST', url, { body: 'x' });
    expect([other.statusCode, codeOf(other)]).toEqual([404, 'NOT_FOUND']);
  });

  it('a photo with GPS EXIF is stored without EXIF; tagged after + show_customer; a resend is one entry; an SVG is 400 file (Review Focus 9)', async () => {
    const { visit, job } = await plainVisit();
    const gps = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 0/1' } })
      .toBuffer();
    const key = randomUUID();
    const res = await photo(anaPhone, visit.id, gps, key);
    expect(res.statusCode).toBe(201);
    const e = DiaryEntrySchema.parse(res.json());
    expect(e).toMatchObject({
      kind: 'photo',
      body: 'Ana: After',
      tags: ['field', `visit:${visit.id}`],
      attachments: [{ mime: 'image/jpeg', tags: ['after', 'show_customer'] }],
    });
    const file = await f.t.app.inject({ url: e.attachments[0]?.url ?? '' });
    expect((await sharp(file.rawPayload).metadata()).exif).toBeUndefined();
    const again = await photo(anaPhone, visit.id, gps, key);
    expect([again.statusCode, again.headers['idempotency-replayed']]).toEqual([201, 'true']);
    expect((await entries(job.id)).filter((x) => x.kind === 'photo')).toHaveLength(1);
    const other = await photo(anaPhone, visit.id, Buffer.from('<svg/>'), key);
    expect([other.statusCode, codeOf(other)]).toEqual([400, 'VALIDATION_FAILED']);
    const svg = await photo(
      anaPhone,
      visit.id,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    );
    expect([svg.statusCode, pathsOf(svg)]).toEqual([400, ['file']]);
  });
});

describe('field time logs', () => {
  it('clock in → clock out → 2 h log; the same clock-out again is 200; another value is 409 CONFLICT', async () => {
    const { visit } = await plainVisit();
    const id = randomUUID();
    const inRes = await send(anaPhone, 'POST', `/api/field/visits/${visit.id}/clock-in`, {
      id,
      at: at(-2 * HOUR),
      lat: 51.04,
      lng: -114.07,
    });
    expect(inRes.statusCode).toBe(201);
    expect(TimeLogSchema.parse(inRes.json())).toMatchObject({
      id,
      who: 'Ana',
      crewMemberId: ana.id,
      clockOut: null,
      lat: null, // stampLocation is off by default
      source: 'field',
    });
    const resent = await send(anaPhone, 'POST', `/api/field/visits/${visit.id}/clock-in`, {
      id,
      at: at(-2 * HOUR),
    });
    expect([resent.statusCode, resent.json<{ id: string }>().id]).toEqual([201, id]);
    const out = (when: string, who = anaPhone) =>
      send(who, 'POST', `/api/field/time-logs/${id}/clock-out`, { at: when });
    expect((await out(at(0), benPhone)).statusCode).toBe(404);
    const closed = await out(at(0));
    expect([closed.statusCode, closed.json<{ clockOut: string }>().clockOut]).toEqual([200, at(0)]);
    expect((await out(at(0))).statusCode).toBe(200);
    const other = await out(at(-MIN));
    expect([other.statusCode, codeOf(other)]).toEqual([409, 'CONFLICT']);
    const elsewhere = await plainVisit();
    const clash = await send(anaPhone, 'POST', `/api/field/visits/${elsewhere.visit.id}/clock-in`, {
      id,
      at: at(-HOUR),
    });
    expect([clash.statusCode, codeOf(clash)]).toEqual([409, 'CONFLICT']);
  });

  it('a second open clock-in for the same person is 409 ALREADY_CLOCKED_IN; owner and crew can be open together', async () => {
    const { visit } = await plainVisit();
    const url = `/api/field/visits/${visit.id}/clock-in`;
    expect(
      (await send(anaPhone, 'POST', url, { id: randomUUID(), at: at(-HOUR) })).statusCode,
    ).toBe(201);
    const twice = await send(anaPhone, 'POST', url, { id: randomUUID(), at: at(-MIN) });
    expect([twice.statusCode, codeOf(twice)]).toEqual([409, 'ALREADY_CLOCKED_IN']);
    const owner = await send(f.owner, 'POST', url, { id: randomUUID(), at: at(-MIN) });
    expect([owner.statusCode, owner.json<{ who: string }>().who]).toEqual([201, 'Owner']);
  });

  it('at 6 min in the future or 8 days ago is 400 at; a clock-out before the clock-in or over 16 h is 400 at (Review Focus 8)', async () => {
    const { visit } = await plainVisit();
    const url = `/api/field/visits/${visit.id}/clock-in`;
    for (const when of [at(6 * MIN), at(-8 * 24 * HOUR)]) {
      const res = await send(anaPhone, 'POST', url, { id: randomUUID(), at: when });
      expect([when, res.statusCode, pathsOf(res)]).toEqual([when, 400, ['at']]);
    }
    const id = randomUUID();
    await send(anaPhone, 'POST', url, { id, at: at(-20 * HOUR) });
    for (const when of [at(-21 * HOUR), at(0)]) {
      const res = await send(anaPhone, 'POST', `/api/field/time-logs/${id}/clock-out`, {
        at: when,
      });
      expect([when, res.statusCode, pathsOf(res)]).toEqual([when, 400, ['at']]);
    }
  });
});

describe('field task outcomes and Done', () => {
  it('unsuccessful without a note is 400 note; with a note it is stored with a diary line (roadmap exit)', async () => {
    const { visit, job } = await plainVisit();
    const task = await taskOf(visit.id);
    const url = `/api/field/visit-tasks/${task.id}/outcome`;
    const bare = await send(anaPhone, 'PUT', url, { outcome: 'unsuccessful' });
    expect([bare.statusCode, pathsOf(bare)]).toEqual([400, ['note']]);
    const res = await send(anaPhone, 'PUT', url, { outcome: 'unsuccessful', note: 'No access' });
    expect(VisitTaskSchema.parse(res.json())).toMatchObject({
      outcome: 'unsuccessful',
      outcomeNote: 'No access',
      version: 1,
    });
    expect((await entries(job.id)).map((e) => e.body)).toContain(
      'Ana: Item 1 — unsuccessful: No access',
    );
    expect((await send(benPhone, 'PUT', url, { outcome: 'complete' })).statusCode).toBe(404);
  });

  it('Done with a pending task is 422 VISIT_TASKS_PENDING; after outcomes it is DONE with a signed-off acceptance entry and the signature attachment', async () => {
    const { visit, job, wo } = await plainVisit();
    const url = `/api/field/visits/${visit.id}/done`;
    const signature = (
      await sharp({ create: { width: 20, height: 8, channels: 4, background: '#0000' } })
        .png()
        .toBuffer()
    ).toString('base64');
    const done = { at: at(0), signedBy: 'Jo <b>Smith</b>', signaturePng: signature };
    const pending = await send(anaPhone, 'POST', url, done);
    expect([pending.statusCode, codeOf(pending)]).toEqual([422, 'VISIT_TASKS_PENDING']);
    const task = await taskOf(visit.id);
    await send(anaPhone, 'PUT', `/api/field/visit-tasks/${task.id}/outcome`, {
      outcome: 'complete',
    });
    const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer();
    const notPng = await send(anaPhone, 'POST', url, {
      ...done,
      signaturePng: jpeg.toString('base64'),
    });
    expect([notPng.statusCode, pathsOf(notPng)]).toEqual([400, ['signaturePng']]);
    const res = await send(anaPhone, 'POST', url, done);
    expect(res.statusCode).toBe(200);
    expect(VisitSchema.parse(res.json())).toMatchObject({
      status: 'DONE',
      doneAt: at(0),
      signedBy: 'Jo <b>Smith</b>',
      tasks: { total: 1, open: 0 },
    });
    const accepted = (await f.db.prisma.diaryEntry.findMany({
      where: { jobId: job.id, kind: 'acceptance' },
      include: { attachments: true },
    })) as { body: string; attachments: { mime: string }[] }[];
    expect(accepted.map((e) => [e.body, e.attachments.map((a) => a.mime)])).toEqual([
      [`Work signed off by Jo <b>Smith</b> (${wo.number})`, ['image/png']],
    ]);
    const again = await send(anaPhone, 'POST', url, { at: at(0) });
    expect([again.statusCode, again.json<Visit>().signedBy]).toEqual([200, 'Jo <b>Smith</b>']);
    expect(
      await f.db.prisma.diaryEntry.count({ where: { jobId: job.id, kind: 'acceptance' } }),
    ).toBe(1);
    const outcome = await send(anaPhone, 'PUT', `/api/field/visit-tasks/${task.id}/outcome`, {
      outcome: 'complete',
    });
    expect([
      outcome.statusCode,
      codeOf(outcome),
      outcome.json<{ detail: string }>().detail,
    ]).toEqual([409, 'ILLEGAL_TRANSITION', 'This visit is already done.']);
    // The office cannot move or cancel a done visit (scheduling.md v1.2).
    const current = await f.api.get<Visit>(`/api/visits/${visit.id}`);
    const put = await f.api.raw('PUT', `/api/visits/${visit.id}`, {
      startsAt: current.startsAt,
      endsAt: at(5 * HOUR),
      arrivalWindowMinutes: current.arrivalWindowMinutes,
      crewMemberIds: current.crewMemberIds,
      highlight: current.highlight,
      notes: current.notes,
      version: current.version,
    });
    expect([put.statusCode, codeOf(put)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const cancel = await f.api.raw('POST', `/api/visits/${visit.id}/cancel`, {
      version: current.version,
    });
    expect([cancel.statusCode, codeOf(cancel)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('Done with completeWorkOrder on an ISSUED install WO completes it once (one wo.complete audit row on a resend)', async () => {
    const { visit, job, wo } = await plainVisit();
    const task = await taskOf(visit.id);
    await send(anaPhone, 'PUT', `/api/field/visit-tasks/${task.id}/outcome`, {
      outcome: 'partial',
      note: 'One clip short',
    });
    const url = `/api/field/visits/${visit.id}/done`;
    const draft = await send(anaPhone, 'POST', url, { at: at(0), completeWorkOrder: true });
    expect([draft.statusCode, codeOf(draft)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const current = await f.api.get<WorkOrder>(`/api/work-orders/${wo.id}`);
    await f.api.post<WorkOrder>(`/api/work-orders/${wo.id}/issue`, { version: current.version });
    const key = randomUUID();
    const body = { at: at(0), completeWorkOrder: true };
    const [a, b] = await Promise.all([
      send(anaPhone, 'POST', url, body, key),
      send(anaPhone, 'POST', url, body, key),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect((await f.api.get<WorkOrder>(`/api/work-orders/${wo.id}`)).status).toBe('COMPLETED');
    expect(
      await f.db.prisma.auditLog.count({ where: { action: 'wo.complete', entityId: wo.id } }),
    ).toBe(1);
    const [row] = await f.db.prisma.auditLog.findMany({
      where: { entityId: wo.id, action: 'wo.complete' },
    });
    expect(row?.actorId).toBeNull();
    expect((await entries(job.id)).map((e) => e.body)).toContain(
      `Visit done: 1 partial (${wo.number})`,
    );
  });

  it('the office cancels the visit: a queued note still lands; the outcome and Done are 409 ILLEGAL_TRANSITION (Review Focus 7)', async () => {
    const { visit } = await plainVisit();
    await f.api.post(`/api/visits/${visit.id}/cancel`, { version: visit.version });
    const note = await send(anaPhone, 'POST', `/api/field/visits/${visit.id}/notes`, {
      body: 'Left the glass in the garage',
    });
    expect(note.statusCode).toBe(201);
    const task = await taskOf(visit.id);
    const outcome = await send(anaPhone, 'PUT', `/api/field/visit-tasks/${task.id}/outcome`, {
      outcome: 'complete',
    });
    const detail = (r: { json: <T>() => T }) => r.json<{ detail: string }>().detail;
    expect([outcome.statusCode, codeOf(outcome), detail(outcome)]).toEqual([
      409,
      'ILLEGAL_TRANSITION',
      'The office cancelled this visit.',
    ]);
    const done = await send(anaPhone, 'POST', `/api/field/visits/${visit.id}/done`, { at: at(0) });
    expect([done.statusCode, codeOf(done), detail(done)]).toEqual([
      409,
      'ILLEGAL_TRANSITION',
      'The office cancelled this visit.',
    ]);
  });
});

describe('field site measures', () => {
  it('a measure write with the current version re-solves the design; approximate → MEASURE_APPROXIMATE on the design (Review Focus 5)', async () => {
    const { visit, items, job } = await f.visitFor([ana.id]);
    const designId = items[0]?.designId ?? '';
    const before = await f.api.get<Design>(`/api/designs/${designId}`);
    const width = (before.input as { opening: { widthTop: { valueTicks: number } } }).opening
      .widthTop.valueTicks;
    const url = `/api/field/designs/${designId}/measures`;
    const write = {
      version: before.version,
      measures: [{ path: 'opening.widthTop', valueTicks: width + 320, accuracy: 'approximate' }],
    };
    const res = await send(anaPhone, 'PUT', url, write);
    expect(res.statusCode).toBe(200);
    const fd = FieldDesignSchema.parse(res.json());
    expect(fd.version).toBe(before.version + 1);
    expect(fd.measures.find((m) => m.path === 'opening.widthTop')).toMatchObject({
      valueTicks: width + 320,
      accuracy: 'approximate',
    });
    const after = await f.api.get<Design>(`/api/designs/${designId}`);
    expect(after.result.diagnostics.map((d) => d.code)).toContain('MEASURE_APPROXIMATE');
    expect(
      (await entries(job.id)).filter(
        (e) =>
          e.body.startsWith('Ana: Site measures for Door + panel') &&
          e.tags.includes(`visit:${visit.id}`),
      ),
    ).toHaveLength(1);
    const bad = await send(anaPhone, 'PUT', url, {
      version: fd.version,
      measures: [{ path: 'opening.nope', valueTicks: 1, accuracy: 'accurate' }],
    });
    expect([bad.statusCode, pathsOf(bad)]).toEqual([400, ['measures.0.path']]);
    expect((await send(benPhone, 'PUT', url, write)).statusCode).toBe(404);
  });

  it('a measure write with a stale version and other values is 409; the same values after success are 200 with no new version', async () => {
    const { items } = await f.visitFor([ana.id]);
    const designId = items[0]?.designId ?? '';
    const d = await f.api.get<Design>(`/api/designs/${designId}`);
    const url = `/api/field/designs/${designId}/measures`;
    const write = {
      version: d.version,
      measures: [{ path: 'opening.widthTop', valueTicks: 320 * 900, accuracy: 'accurate' }],
    };
    expect((await send(anaPhone, 'PUT', url, write)).statusCode).toBe(200);
    const same = await send(anaPhone, 'PUT', url, write);
    expect([same.statusCode, same.json<{ version: number }>().version]).toEqual([
      200,
      d.version + 1,
    ]);
    const stale = await send(anaPhone, 'PUT', url, {
      ...write,
      measures: [{ path: 'opening.widthTop', valueTicks: 320 * 901, accuracy: 'accurate' }],
    });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    expect((await f.api.get<Design>(`/api/designs/${designId}`)).version).toBe(d.version + 1);
  });
});
