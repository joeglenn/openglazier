import {
  zonedParts,
  zonedToUtc,
  type CrewMember,
  type UnscheduledWorkOrder,
  type Visit,
  type WorkOrder,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { codeOf, ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import type { RoutingService } from './routing.js';

const TZ = 'America/Edmonton';
let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
let ana: CrewMember;
let bo: CrewMember;
// SYNTHETIC: every drive is 49 min, like Review Focus 4's 30 km.
const routing: RoutingService = {
  minutes: () => Promise.resolve({ minutes: 49, source: 'straight-line' }),
};

beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { routing });
  api = ownerClient(t, await completeSetup(t));
  ana = await api.post<CrewMember>('/api/crew-members', { name: 'Ana', color: '#1c7ed6' });
  bo = await api.post<CrewMember>('/api/crew-members', { name: 'Bo', color: '#2f9e44' });
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let n = 0;
/** A job at its own site (SYNTHETIC public-looking coordinates) with one work order. */
async function newWo(
  kind: 'measure' | 'install' | 'service',
  o: { status?: string; lat?: number | null } = {},
) {
  n += 1;
  const c = await seedCustomer(db.prisma);
  const lat = o.lat === undefined ? 51 + n / 100 : o.lat;
  const site = await db.prisma.site.create({
    data: {
      customerId: c.id,
      address: `${String(n)} Example Ave, Calgary AB`,
      lat,
      lng: lat === null ? null : -114,
    },
  });
  const job = await db.prisma.job.create({
    data: { number: `J-V${String(n)}`, customerId: c.id, siteId: site.id, title: 'Shower' },
  });
  return db.prisma.workOrder.create({
    data: { jobId: job.id, number: `WO-V${String(n)}`, kind, status: o.status ?? 'ISSUED' },
  });
}
const local = (date: string, time: string) => zonedToUtc(date, time, TZ).toISOString();
const book = (woId: string, body: object) =>
  api.raw('POST', `/api/work-orders/${woId}/visits`, body);
const booked = async (woId: string, body: object) => {
  const res = await book(woId, body);
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json<Visit>();
};
const woOf = (id: string) => api.get<WorkOrder>(`/api/work-orders/${id}`);

describe('visits', () => {
  it('books an install for an ISSUED WO: 201, WO scheduledFor = the local date, a diary entry', async () => {
    const wo = await newWo('install');
    const v = await booked(wo.id, {
      startsAt: local('2027-01-12', '08:00'),
      endsAt: local('2027-01-12', '12:00'),
      crewMemberIds: [ana.id],
      highlight: 'Bring the suction cups',
    });
    expect(v).toMatchObject({
      workOrderId: wo.id,
      workOrderNumber: wo.number,
      kind: 'install',
      status: 'SCHEDULED',
      arrivalWindowMinutes: 120,
      crewMemberIds: [ana.id],
      customerName: 'Smith & Sons <Ltd>',
      confirmedAt: null,
      changeRequest: null,
    });
    expect(v.directionsUrl).toMatch(
      /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=51\.\d+,-114$/,
    );
    expect((await woOf(wo.id)).scheduledFor).toBe('2027-01-12');
    const diary = await db.prisma.diaryEntry.findMany({ where: { jobId: wo.jobId } });
    expect(diary.map((d) => d.body)).toEqual([
      `Visit booked: install 2027-01-12 08:00 (${wo.number})`,
    ]);
    expect(await api.get<Visit[]>(`/api/work-orders/${wo.id}/visits`)).toEqual([v]);
    expect(await api.get<Visit>(`/api/visits/${v.id}`)).toEqual(v);
  });

  it('a COMPLETED or CANCELLED WO is 422 WO_NOT_SCHEDULABLE; an inactive crew member is 400 crewMemberIds.1; an unknown WO is 404', async () => {
    const body = { startsAt: local('2027-01-13', '08:00'), endsAt: local('2027-01-13', '09:00') };
    for (const status of ['COMPLETED', 'CANCELLED']) {
      const res = await book((await newWo('measure', { status })).id, body);
      expect([res.statusCode, codeOf(res)]).toEqual([422, 'WO_NOT_SCHEDULABLE']);
    }
    const gone = await api.post<CrewMember>('/api/crew-members', {
      name: 'Gone',
      color: '#000000',
      active: false,
    });
    const res = await book((await newWo('measure')).id, {
      ...body,
      crewMemberIds: [ana.id, gone.id],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      'crewMemberIds.1',
    ]);
    const missing = await book(ana.id, body);
    expect(missing.statusCode).toBe(404);
  });

  it('dragging to tomorrow (PUT with the same duration) persists and moves scheduledFor (roadmap exit)', async () => {
    const wo = await newWo('measure');
    const v = await booked(wo.id, {
      startsAt: local('2027-01-14', '09:00'),
      endsAt: local('2027-01-14', '10:15'),
    });
    const before = await woOf(wo.id);
    const moved = await api.put<Visit>(`/api/visits/${v.id}`, {
      ...v,
      startsAt: local('2027-01-15', '13:00'),
      endsAt: local('2027-01-15', '14:15'),
    });
    expect(zonedParts(moved.startsAt, TZ)).toMatchObject({ date: '2027-01-15', time: '13:00' });
    expect(Date.parse(moved.endsAt) - Date.parse(moved.startsAt)).toBe(75 * 60_000);
    const after = await woOf(wo.id);
    expect([after.scheduledFor, after.version]).toEqual(['2027-01-15', before.version + 1]);
    const stale = await api.raw('PUT', `/api/visits/${v.id}`, { ...v });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
  });

  it('only a new start counts a reschedule: notes 0, a later end 0, a new start 1, again 2', async () => {
    const wo = await newWo('install');
    let v = await booked(wo.id, {
      startsAt: local('2027-01-19', '09:00'),
      endsAt: local('2027-01-19', '10:00'),
    });
    const counts: number[] = [];
    for (const change of [
      { notes: 'Gate code 1234' },
      { endsAt: local('2027-01-19', '11:00') },
      { startsAt: local('2027-01-19', '09:30') },
      { startsAt: local('2027-01-20', '09:30'), endsAt: local('2027-01-20', '11:00') },
    ]) {
      v = await api.put<Visit>(`/api/visits/${v.id}`, { ...v, ...change });
      counts.push(
        (await db.prisma.visit.findUniqueOrThrow({ where: { id: v.id } })).rescheduleCount,
      );
    }
    expect(counts).toEqual([0, 0, 1, 2]);
  });

  it('rescheduling a CONFIRMED visit returns it to SCHEDULED; a crew-only edit keeps CONFIRMED', async () => {
    const wo = await newWo('measure');
    const v = await booked(wo.id, {
      startsAt: local('2027-01-18', '09:00'),
      endsAt: local('2027-01-18', '10:00'),
    });
    const confirm = () =>
      db.prisma.visit.update({
        where: { id: v.id },
        data: { status: 'CONFIRMED', confirmedAt: new Date() },
      });
    await confirm();
    const crewOnly = await api.put<Visit>(`/api/visits/${v.id}`, { ...v, crewMemberIds: [bo.id] });
    expect([crewOnly.status, crewOnly.crewMemberIds]).toEqual(['CONFIRMED', [bo.id]]);
    const later = await api.put<Visit>(`/api/visits/${v.id}`, {
      ...crewOnly,
      startsAt: local('2027-01-18', '10:00'),
      endsAt: local('2027-01-18', '11:00'),
    });
    expect([later.status, later.confirmedAt]).toEqual(['SCHEDULED', null]);
    const diary = await db.prisma.diaryEntry.findMany({
      where: { jobId: wo.jobId },
      orderBy: { createdAt: 'asc' },
    });
    expect(diary.map((d) => d.body)).toEqual([
      `Visit booked: measure 2027-01-18 09:00 (${wo.number})`,
      `Visit moved: measure 2027-01-18 10:00 (${wo.number})`,
    ]);
  });

  it('double-booked crew and too-short travel come back as conflicts, the save still 201s, times in the company zone', async () => {
    const a = await booked((await newWo('measure')).id, {
      startsAt: local('2027-01-19', '09:00'),
      endsAt: local('2027-01-19', '11:00'),
      crewMemberIds: [ana.id],
    });
    const b = await booked((await newWo('measure')).id, {
      startsAt: local('2027-01-19', '11:00'),
      endsAt: local('2027-01-19', '12:00'),
      crewMemberIds: [ana.id],
    });
    expect(b.conflicts).toEqual([
      {
        code: 'TRAVEL_TOO_SHORT',
        message: 'Ana: 0 min between visits, 64 needed (49 min drive + 15)',
        crewMemberId: ana.id,
        otherVisitId: a.id,
      },
    ]);
    const c = await booked((await newWo('measure')).id, {
      startsAt: local('2027-01-19', '10:00'),
      endsAt: local('2027-01-19', '10:30'),
      crewMemberIds: [ana.id, bo.id],
    });
    expect(c.conflicts.map((x) => [x.code, x.message])).toEqual([
      ['CREW_DOUBLE_BOOKED', 'Ana is booked on another visit 09:00–11:00'],
      ['TRAVEL_TOO_SHORT', 'Ana: 30 min between visits, 64 needed (49 min drive + 15)'],
    ]);
    // The other side sees it too, and a cancelled visit causes nothing.
    expect(
      (await api.get<Visit>(`/api/visits/${a.id}`)).conflicts.map((x) => x.otherVisitId),
    ).toEqual([c.id, b.id]);
    await api.post(`/api/visits/${c.id}/cancel`, { version: c.version });
    expect((await api.get<Visit>(`/api/visits/${a.id}`)).conflicts.map((x) => x.code)).toEqual([
      'TRAVEL_TOO_SHORT',
    ]);
  });

  it('a site without coordinates gets the buffer only and says the drive time is unknown', async () => {
    const a = await booked((await newWo('service', { lat: null })).id, {
      startsAt: local('2027-01-20', '09:00'),
      endsAt: local('2027-01-20', '10:00'),
      crewMemberIds: [bo.id],
    });
    const b = await booked((await newWo('service')).id, {
      startsAt: local('2027-01-20', '10:10'),
      endsAt: local('2027-01-20', '11:00'),
      crewMemberIds: [bo.id],
    });
    expect(b.conflicts.map((x) => [x.otherVisitId, x.message])).toEqual([
      [
        a.id,
        "Bo: 10 min between visits, 15 needed (drive time unknown: add the site's map location)",
      ],
    ]);
  });

  it('an install before the POs are received carries MATERIALS_NOT_READY', async () => {
    const v = await booked((await newWo('install')).id, {
      startsAt: local('2027-01-21', '08:00'),
      endsAt: local('2027-01-21', '12:00'),
    });
    expect(v.conflicts.map((c) => c.code)).toEqual(['MATERIALS_NOT_READY']);
  });

  it('GET /visits?from=&to= returns the local week without cancelled visits; a 43-day span is 400 to', async () => {
    const wo = await newWo('measure');
    const edge = await booked(wo.id, {
      startsAt: local('2027-02-01', '00:00'),
      endsAt: local('2027-02-01', '01:00'),
    });
    const out = await booked(wo.id, {
      startsAt: local('2027-02-07', '23:00'),
      endsAt: local('2027-02-08', '00:30'),
    });
    await booked(wo.id, {
      startsAt: local('2027-02-08', '00:00'),
      endsAt: local('2027-02-08', '01:00'),
    });
    const week = await api.get<Visit[]>('/api/visits?from=2027-02-01&to=2027-02-08');
    expect(week.map((v) => v.id)).toEqual([edge.id, out.id]);
    await api.post(`/api/visits/${out.id}/cancel`, { version: out.version });
    expect(
      (await api.get<Visit[]>('/api/visits?from=2027-02-01&to=2027-02-08')).map((v) => v.id),
    ).toEqual([edge.id]);
    expect(
      await api.get<Visit[]>(`/api/visits?from=2027-02-01&to=2027-02-08&crewMemberId=${ana.id}`),
    ).toEqual([]);
    const span = await api.raw('GET', '/api/visits?from=2027-02-01&to=2027-03-16');
    expect(span.statusCode).toBe(400);
    // The work order's own list keeps the cancelled visit (its history).
    expect(
      (await api.get<Visit[]>(`/api/work-orders/${wo.id}/visits`)).map((v) => v.status),
    ).toEqual(['SCHEDULED', 'CANCELLED', 'SCHEDULED']);
  });

  it('cancel: CANCELLED, scheduledFor follows the next live visit, then null; cancelling again is 409 ILLEGAL_TRANSITION', async () => {
    const wo = await newWo('measure');
    const first = await booked(wo.id, {
      startsAt: local('2027-03-01', '09:00'),
      endsAt: local('2027-03-01', '10:00'),
    });
    const second = await booked(wo.id, {
      startsAt: local('2027-03-03', '09:00'),
      endsAt: local('2027-03-03', '10:00'),
    });
    const c1 = await api.post<Visit>(`/api/visits/${first.id}/cancel`, { version: first.version });
    expect(c1.status).toBe('CANCELLED');
    expect((await woOf(wo.id)).scheduledFor).toBe('2027-03-03');
    await api.post(`/api/visits/${second.id}/cancel`, { version: second.version });
    expect((await woOf(wo.id)).scheduledFor).toBeNull();
    const again = await api.raw('POST', `/api/visits/${first.id}/cancel`, { version: c1.version });
    expect([again.statusCode, codeOf(again)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const edit = await api.raw('PUT', `/api/visits/${first.id}`, { ...c1 });
    expect([edit.statusCode, codeOf(edit)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('a DONE visit shows doneAt and signedBy and cannot be edited or cancelled (scheduling v1.2)', async () => {
    const wo = await newWo('install');
    const v = await booked(wo.id, {
      startsAt: local('2027-03-05', '09:00'),
      endsAt: local('2027-03-05', '10:00'),
    });
    const doneAt = new Date(local('2027-03-05', '10:00'));
    await db.prisma.visit.update({
      where: { id: v.id },
      data: { status: 'DONE', doneAt, signedBy: 'A. Customer' },
    });
    const done = await api.get<Visit>(`/api/visits/${v.id}`);
    expect(done).toMatchObject({
      status: 'DONE',
      doneAt: doneAt.toISOString(),
      signedBy: 'A. Customer',
    });
    const edit = await api.raw('PUT', `/api/visits/${v.id}`, { ...done, notes: 'crew only' });
    expect([edit.statusCode, codeOf(edit)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const cancel = await api.raw('POST', `/api/visits/${v.id}/cancel`, { version: done.version });
    expect([cancel.statusCode, codeOf(cancel)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('unscheduled-work-orders lists ISSUED and DRAFT WOs without a live visit, not cancelled ones', async () => {
    const issued = await newWo('install');
    const draft = await newWo('measure', { status: 'DRAFT' });
    const cancelled = await newWo('measure', { status: 'CANCELLED' });
    const ids = async () =>
      (await api.get<UnscheduledWorkOrder[]>('/api/unscheduled-work-orders')).map((w) => w.id);
    expect(await ids()).toEqual(expect.arrayContaining([issued.id, draft.id]));
    expect(await ids()).not.toContain(cancelled.id);
    const v = await booked(issued.id, {
      startsAt: local('2027-04-01', '09:00'),
      endsAt: local('2027-04-01', '10:00'),
    });
    expect(await ids()).not.toContain(issued.id);
    await api.post(`/api/visits/${v.id}/cancel`, { version: v.version });
    expect(await ids()).toContain(issued.id);
  });
});
