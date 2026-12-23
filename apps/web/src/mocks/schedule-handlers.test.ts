import { VisitSchema, WorkOrderSchema, addDays, zonedToUtc } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../api/client.js';
import { crmApi } from '../features/crm/api.js';
import { jobsApi, workOrdersApi } from '../features/jobs/api.js';
import { appointmentApi, crewApi, feedApi, visitsApi } from '../features/schedule/api.js';
import { loadDb, resetMockDb, seededOwner } from './db.js';
import { loadWork, saveWork } from './work-db.js';

const rejected = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => e,
  );
const DAY = '2027-01-11'; // a Monday
const tz = () => loadDb().company.timezone;
/** The instant of a company-local wall time, through Intl: no offset is written down. */
const at = (date: string, time: string) => zonedToUtc(date, time, tz()).toISOString();
const getWo = (id: string) => apiFetch(`/work-orders/${id}`, { schema: WorkOrderSchema });
const listOn = (date: string) =>
  apiFetch(`/visits?from=${date}&to=${addDays(date, 1)}`, { schema: VisitSchema.array() });

/** SYNTHETIC: a customer's job with one draft work order of `kind`. */
async function workOrder(kind: 'measure' | 'install' = 'install', fresh = true) {
  if (fresh) resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  return workOrdersApi.create(job.id, { kind });
}
const slot = (date: string, from: string, to: string, crewMemberIds: string[] = []) => ({
  startsAt: at(date, from),
  endsAt: at(date, to),
  crewMemberIds,
});

describe('scheduling mock refuses what the api refuses', () => {
  it('mock: book → move to tomorrow → the list for tomorrow has it; a stale version is 409', async () => {
    const wo = await workOrder();
    const sam = await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    const v = await visitsApi.create(wo.id, slot(DAY, '09:00', '13:00', [sam.id]));
    expect(v).toMatchObject({
      status: 'SCHEDULED',
      kind: 'install',
      workOrderNumber: wo.number,
      customerName: 'Jo Smith',
      arrivalWindowMinutes: 120,
    });
    const next = addDays(DAY, 1);
    const moved = await visitsApi.update(v.id, { ...v, ...slot(next, '09:00', '13:00', [sam.id]) });
    expect((await listOn(next)).map((x) => x.id)).toEqual([v.id]);
    expect(await listOn(DAY)).toEqual([]);
    expect((await getWo(wo.id)).scheduledFor).toBe(next);
    expect(await rejected(visitsApi.update(v.id, { ...moved, version: v.version }))).toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('mock: bad crew, a 17 h visit, a closed work order and an edit after cancel are refused', async () => {
    const wo = await workOrder();
    expect(
      await rejected(visitsApi.create(wo.id, slot(DAY, '09:00', '10:00', [crypto.randomUUID()]))),
    ).toMatchObject({ status: 400, errors: [{ path: 'crewMemberIds.0' }] });
    const off = await crewApi.create({ name: 'Old hand', color: '#868e96', active: false });
    expect(
      await rejected(visitsApi.create(wo.id, slot(DAY, '09:00', '10:00', [off.id]))),
    ).toMatchObject({ status: 400, errors: [{ path: 'crewMemberIds.0' }] });
    expect(
      await rejected(
        visitsApi.create(wo.id, {
          startsAt: at(DAY, '06:00'),
          endsAt: at(addDays(DAY, 1), '00:00'),
        }),
      ),
    ).toMatchObject({ status: 400, errors: [{ path: 'endsAt' }] });
    const v = await visitsApi.create(wo.id, slot(DAY, '09:00', '10:00'));
    const cancelled = await visitsApi.cancel(v.id, v.version);
    expect(cancelled.status).toBe('CANCELLED');
    // v1.1: the calendar list leaves cancelled visits out; the work order's history keeps them.
    expect(await listOn(DAY)).toEqual([]);
    expect(
      (await apiFetch(`/work-orders/${wo.id}/visits`, { schema: VisitSchema.array() })).map(
        (x) => x.status,
      ),
    ).toEqual(['CANCELLED']);
    expect(await rejected(visitsApi.update(v.id, cancelled))).toMatchObject({
      status: 409,
      code: 'ILLEGAL_TRANSITION',
    });
    // v1.2: a DONE visit cannot change either.
    const other = await visitsApi.create(wo.id, slot(DAY, '11:00', '12:00'));
    const work = loadWork();
    for (const x of work.visits) if (x.id === other.id) x.status = 'DONE';
    saveWork(work);
    const done = { ...other, status: 'DONE' as const };
    for (const p of [visitsApi.update(other.id, done), visitsApi.cancel(other.id, other.version)]) {
      expect(await rejected(p)).toMatchObject({ status: 409, code: 'ILLEGAL_TRANSITION' });
    }
    await workOrdersApi.cancel(wo.id, (await getWo(wo.id)).version);
    expect(await rejected(visitsApi.create(wo.id, slot(DAY, '09:00', '10:00')))).toMatchObject({
      status: 422,
      code: 'WO_NOT_SCHEDULABLE',
    });
  });

  it('mock: two visits for one crew member overlapping → both carry CREW_DOUBLE_BOOKED', async () => {
    resetMockDb(seededOwner());
    const sam = await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    const a = await visitsApi.create((await workOrder('measure', false)).id, {
      ...slot(DAY, '09:00', '12:00', [sam.id]),
    });
    const b = await visitsApi.create((await workOrder('measure', false)).id, {
      ...slot(DAY, '11:00', '13:00', [sam.id]),
    });
    // The message names the other visit's local times, in the company timezone.
    expect(b.conflicts).toEqual([
      expect.objectContaining({
        code: 'CREW_DOUBLE_BOOKED',
        otherVisitId: a.id,
        message: 'Sam is booked on another visit 09:00–12:00',
      }),
    ]);
    const listed = await listOn(DAY);
    expect(listed.map((x) => x.conflicts.map((c) => c.code))).toEqual([
      ['CREW_DOUBLE_BOOKED'],
      ['CREW_DOUBLE_BOOKED'],
    ]);
  });

  it('mock: appointment confirm with an old startsAt is 409 APPOINTMENT_CHANGED', async () => {
    const wo = await workOrder();
    const v = await visitsApi.create(wo.id, slot(DAY, '09:00', '13:00'));
    const { url } = await visitsApi.link(v.id);
    const token = new URL(url).pathname.slice('/a/'.length);
    const page = await appointmentApi.get(token);
    expect(page).toMatchObject({ status: 'SCHEDULED', timeZone: tz(), workOrderNumber: wo.number });
    expect(Date.parse(page.arrivalTo) - Date.parse(page.arrivalFrom)).toBe(120 * 60_000);
    const moved = await visitsApi.update(v.id, { ...v, ...slot(DAY, '10:00', '14:00') });
    expect(await rejected(appointmentApi.confirm(token, page.startsAt))).toMatchObject({
      status: 409,
      code: 'APPOINTMENT_CHANGED',
    });
    expect((await appointmentApi.get(token)).status).toBe('SCHEDULED');
    expect((await appointmentApi.confirm(token, moved.startsAt)).status).toBe('CONFIRMED');
    // Crew or notes keep the confirmation; a new time or arrival window asks the customer again.
    const again = await visitsApi.update(v.id, {
      ...(await visitsApi.get(v.id)),
      notes: 'Gate code 1234',
    });
    expect(again.status).toBe('CONFIRMED');
    const rescheduled = await visitsApi.update(v.id, { ...again, arrivalWindowMinutes: 60 });
    expect(rescheduled.status).toBe('SCHEDULED');
    expect((await appointmentApi.requestChange(token, 'After 1 pm please')).status).toBe(
      'CHANGE_REQUESTED',
    );
    expect(await rejected(appointmentApi.get('x'.repeat(43)))).toMatchObject({ status: 404 });
    // v1.1: once the work order is closed, the customer's answers are refused.
    await workOrdersApi.cancel(wo.id, (await getWo(wo.id)).version);
    expect(await rejected(appointmentApi.requestChange(token, 'Later'))).toMatchObject({
      status: 409,
      code: 'ILLEGAL_TRANSITION',
    });
  });

  it('mock: a regenerated calendar feed link stops the old one; turning it off stops both', async () => {
    resetMockDb(seededOwner());
    const first = await feedApi.rotate();
    expect(first.webcalUrl).toBe(first.url.replace(/^https?:/, 'webcal:'));
    const second = await feedApi.rotate();
    const get = (u: string) => fetch(u);
    expect([(await get(first.url)).status, (await get(second.url)).status]).toEqual([404, 200]);
    await feedApi.revoke();
    expect((await get(second.url)).status).toBe(404);
  });
});
