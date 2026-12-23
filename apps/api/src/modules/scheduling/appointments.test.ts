import {
  zonedToUtc,
  type AppointmentLink,
  type PortalAppointment,
  type SchedulingSettings,
  type Visit,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  buildDbTestApp,
  completeSetup,
  type DbTestApp,
  type RecordingJobQueue,
} from '../../test-app.js';
import { mintToken } from '../sales/index.js';
import { codeOf, ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import { visitReminderDue } from './visits.js';

const TZ = 'America/Edmonton';
const HOUR = 3_600_000;
const local = (date: string, time: string) => zonedToUtc(date, time, TZ);
// The clock is fixed, so every expected instant derives from it.
const NOW = local('2027-01-10', '12:00');

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
let jobs: RecordingJobQueue;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  jobs = t.deps.jobs as RecordingJobQueue;
  api = ownerClient(t, await completeSetup(t));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let n = 0;
let ip = 0;
async function newVisit(
  kind: 'measure' | 'install' = 'install',
  start = local('2027-01-12', '08:00'),
) {
  n += 1;
  const c = await seedCustomer(db.prisma, { phoneE164: '+14035550100' });
  const site = await db.prisma.site.create({
    data: { customerId: c.id, address: `${String(n)} Example Ave, Calgary AB`, lat: 51, lng: -114 },
  });
  const job = await db.prisma.job.create({
    data: { number: `J-A${String(n)}`, customerId: c.id, siteId: site.id, title: 'Shower' },
  });
  const wo = await db.prisma.workOrder.create({
    data: { jobId: job.id, number: `WO-A${String(n)}`, kind, status: 'ISSUED' },
  });
  return api.post<Visit>(`/api/work-orders/${wo.id}/visits`, {
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * HOUR).toISOString(),
  });
}
const linkOf = async (v: Visit) => {
  const l = await api.post<AppointmentLink>(`/api/visits/${v.id}/appointment-link`, {});
  return l.url.split('/a/')[1] ?? '';
};
/** Each call is its own client IP, so the per-IP limits never mix tests. */
const pub = (method: 'GET' | 'POST', url: string, payload?: object) => {
  ip += 1;
  return t.app.inject({
    method,
    url,
    headers: { 'x-forwarded-for': `203.0.113.${String(ip)}` },
    ...(payload === undefined ? {} : { payload }),
  });
};
const view = async (tok: string) =>
  (await pub('GET', `/api/appointments/${tok}`)).json<PortalAppointment>();
const confirm = (tok: string, startsAt: string) =>
  pub('POST', `/api/appointments/${tok}/confirm`, { startsAt });
const diaryOf = (v: Visit) =>
  db.prisma.diaryEntry.findMany({ where: { jobId: v.jobId }, orderBy: { createdAt: 'asc' } });
const emails = (template: string, visitId: string) =>
  jobs.sent.filter(
    ({ data }) =>
      'template' in data &&
      data.template === template &&
      'visitId' in data &&
      data.visitId === visitId,
  );

describe('appointment link', () => {
  it('link → the page shows the time, arrival window and address; an unknown, malformed, revoked or quote token is the same 404', async () => {
    const v = await newVisit();
    const link = await api.post<AppointmentLink>(`/api/visits/${v.id}/appointment-link`, {});
    expect(link.url).toMatch(/^http:\/\/localhost(:\d+)?\/a\/[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(link.expiresAt)).toBe(Date.parse(v.endsAt) + 30 * 24 * HOUR);
    expect(emails('visit.appointment', v.id)).toHaveLength(1);
    const tok = link.url.split('/a/')[1] ?? '';
    const page = await view(tok);
    expect(Object.keys(page.company).sort()).toEqual(['email', 'name', 'phone']);
    // The customer's own phone and email never reach the page.
    expect(JSON.stringify(page)).not.toMatch(/5550100|smith@example\.com/);
    expect(page).toEqual({
      company: page.company,
      kind: 'install',
      status: 'SCHEDULED',
      timeZone: TZ,
      startsAt: v.startsAt,
      endsAt: v.endsAt,
      arrivalFrom: v.startsAt,
      arrivalTo: new Date(Date.parse(v.startsAt) + 120 * 60_000).toISOString(),
      siteAddress: v.siteAddress,
      workOrderNumber: v.workOrderNumber,
      confirmedAt: null,
      changeRequestedAt: null,
    });
    const quoteKind = await db.prisma.$transaction((tx) => mintToken(tx, v.id, NOW));
    const revoked = await linkOf(v);
    await db.prisma.portalToken.updateMany({
      where: { subjectId: v.id },
      data: { revokedAt: NOW },
    });
    const bad = await Promise.all(
      ['A'.repeat(43), 'short', quoteKind.token, revoked].map(async (x) => {
        const res = await pub('GET', `/api/appointments/${x}`);
        return [res.statusCode, codeOf(res), res.json<{ detail: string }>().detail];
      }),
    );
    expect(new Set(bad.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bad[0]?.[0]).toBe(404);
    expect(JSON.stringify(bad)).not.toContain('Smith');
  });

  it('confirm with the shown startsAt → CONFIRMED, one diary entry, an email.send visit.confirmed job; replay → no new entry', async () => {
    const v = await newVisit();
    const tok = await linkOf(v);
    const res = await confirm(tok, v.startsAt);
    expect(res.statusCode).toBe(200);
    expect(res.json<PortalAppointment>()).toMatchObject({
      status: 'CONFIRMED',
      confirmedAt: NOW.toISOString(),
    });
    const again = await confirm(tok, v.startsAt);
    expect(again.json<PortalAppointment>().status).toBe('CONFIRMED');
    const lines = (await diaryOf(v)).map((d) => d.body);
    expect(lines.filter((l) => l.startsWith('Customer confirmed'))).toEqual([
      'Customer confirmed the install on 2027-01-12 08:00',
    ]);
    expect(emails('visit.confirmed', v.id)).toHaveLength(1);
    expect((await api.get<Visit>(`/api/visits/${v.id}`)).status).toBe('CONFIRMED');
  });

  it('confirm after the owner moved the visit → 409 APPOINTMENT_CHANGED and nothing changes (Review Focus 2)', async () => {
    const v = await newVisit();
    const tok = await linkOf(v);
    const shown = (await view(tok)).startsAt;
    const moved = await api.put<Visit>(`/api/visits/${v.id}`, {
      ...v,
      startsAt: local('2027-01-12', '09:00').toISOString(),
      endsAt: local('2027-01-12', '13:00').toISOString(),
    });
    const res = await confirm(tok, shown);
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'APPOINTMENT_CHANGED']);
    const after = await api.get<Visit>(`/api/visits/${v.id}`);
    expect([after.status, after.confirmedAt, after.version]).toEqual([
      'SCHEDULED',
      null,
      moved.version,
    ]);
    expect((await confirm(tok, (await view(tok)).startsAt)).statusCode).toBe(200);
  });

  it('request-change pins a diary entry and sets CHANGE_REQUESTED; a cancelled visit → 409 ILLEGAL_TRANSITION', async () => {
    const v = await newVisit('measure');
    const tok = await linkOf(v);
    const res = await pub('POST', `/api/appointments/${tok}/request-change`, {
      message: '  Afternoon please  ',
    });
    expect(res.json<PortalAppointment>()).toMatchObject({
      status: 'CHANGE_REQUESTED',
      changeRequestedAt: NOW.toISOString(),
    });
    const pinned = (await diaryOf(v)).filter((d) => d.pinned);
    expect(pinned.map((d) => d.body)).toEqual([
      'Customer asked to change the measure: Afternoon please',
    ]);
    expect(emails('visit.change-requested', v.id)).toHaveLength(1);
    expect((await api.get<Visit>(`/api/visits/${v.id}`)).changeRequest).toEqual({
      message: 'Afternoon please',
      at: NOW.toISOString(),
    });
    const current = await api.get<Visit>(`/api/visits/${v.id}`);
    await api.post(`/api/visits/${v.id}/cancel`, { version: current.version });
    for (const r of [
      await confirm(tok, v.startsAt),
      await pub('POST', `/api/appointments/${tok}/request-change`, { message: 'x' }),
      await api.raw('POST', `/api/visits/${v.id}/appointment-link`, {}),
    ]) {
      expect([r.statusCode, codeOf(r)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    }
  });
});

describe('reminders', () => {
  const reminders = (visitId: string) => emails('visit.reminder', visitId);

  it('create queues one job at start − 24 h; moving queues another key; visitReminderDue is false for the old start (Review Focus 3)', async () => {
    const v = await newVisit();
    const [first] = reminders(v.id);
    expect(reminders(v.id)).toHaveLength(1);
    expect(first?.data).toEqual({
      template: 'visit.reminder',
      visitId: v.id,
      startsAt: v.startsAt,
    });
    expect(first?.opts).toEqual({
      startAfter: new Date(Date.parse(v.startsAt) - 24 * HOUR),
      singletonKey: `visit.reminder:${v.id}:${v.startsAt}`,
    });
    const moved = await api.put<Visit>(`/api/visits/${v.id}`, {
      ...v,
      startsAt: local('2027-01-13', '08:00').toISOString(),
      endsAt: local('2027-01-13', '12:00').toISOString(),
    });
    expect(reminders(v.id).map((r) => r.opts.singletonKey)).toEqual([
      `visit.reminder:${v.id}:${v.startsAt}`,
      `visit.reminder:${v.id}:${moved.startsAt}`,
    ]);
    const noted = await api.put<Visit>(`/api/visits/${v.id}`, {
      ...moved,
      notes: 'queues nothing',
    });
    // A longer visit at the same start keeps its one reminder.
    await api.put(`/api/visits/${v.id}`, {
      ...noted,
      endsAt: local('2027-01-13', '14:00').toISOString(),
    });
    expect(reminders(v.id)).toHaveLength(2);
    expect(await visitReminderDue(db.prisma, { visitId: v.id, startsAt: v.startsAt })).toBe(false);
    expect(await visitReminderDue(db.prisma, { visitId: v.id, startsAt: moved.startsAt })).toBe(
      true,
    );
    await db.prisma.workOrder.update({
      where: { id: v.workOrderId },
      data: { status: 'COMPLETED' },
    });
    expect(await visitReminderDue(db.prisma, { visitId: v.id, startsAt: moved.startsAt })).toBe(
      false,
    );
    await db.prisma.workOrder.update({ where: { id: v.workOrderId }, data: { status: 'ISSUED' } });
    const latest = await api.get<Visit>(`/api/visits/${v.id}`);
    await api.post(`/api/visits/${v.id}/cancel`, { version: latest.version });
    expect(await visitReminderDue(db.prisma, { visitId: v.id, startsAt: moved.startsAt })).toBe(
      false,
    );
  });

  it('a visit 3 h away gets startAfter = now; a past visit gets no reminder; reminderHoursBefore 0 → none', async () => {
    const soon = await newVisit('install', new Date(NOW.getTime() + 3 * HOUR));
    expect(reminders(soon.id).map((r) => r.opts.startAfter)).toEqual([NOW]);
    const past = await newVisit('install', new Date(NOW.getTime() - 5 * HOUR));
    expect(reminders(past.id)).toEqual([]);
    const s = await api.get<SchedulingSettings>('/api/settings/scheduling');
    await api.put('/api/settings/scheduling', { ...s, reminderHoursBefore: 0 });
    const off = await newVisit();
    expect(reminders(off.id)).toEqual([]);
    await api.put('/api/settings/scheduling', s);
  });
});
