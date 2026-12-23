import {
  SCHEDULING_DEFAULTS,
  zonedDayRange,
  zonedToUtc,
  type BlockedTime,
  type CrewMember,
  type SchedulingSettings,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { codeOf, ownerClient } from '../sales/sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const TZ = 'America/Edmonton';
const NO_ID = '01900000-0000-7000-8000-000000000000';
const pathOf = (res: { json: () => unknown }) =>
  (res.json() as { errors: { path: string }[] }).errors.map((e) => e.path);

describe('crew members', () => {
  it('creates and renames a crew member; a stale version is 409; a taken name is 400 name', async () => {
    const ana = await api.post<CrewMember>('/api/crew-members', { name: 'Ana', color: '#1c7ed6' });
    expect(ana).toMatchObject({ name: 'Ana', active: true, version: 0 });
    await api.post<CrewMember>('/api/crew-members', { name: 'Ben', color: '#2f9e44' });
    const renamed = await api.put<CrewMember>(`/api/crew-members/${ana.id}`, {
      name: 'Ana B',
      color: '#1c7ed6',
      version: 0,
    });
    expect(renamed).toMatchObject({ name: 'Ana B', version: 1 });
    const stale = await api.raw('PUT', `/api/crew-members/${ana.id}`, {
      name: 'Ana C',
      color: '#1c7ed6',
      version: 0,
    });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    const taken = await api.raw('POST', '/api/crew-members', { name: 'Ben', color: '#000000' });
    expect([taken.statusCode, pathOf(taken)]).toEqual([400, ['name']]);
    const takenPut = await api.raw('PUT', `/api/crew-members/${ana.id}`, {
      name: 'Ben',
      color: '#1c7ed6',
      version: 1,
    });
    expect([takenPut.statusCode, pathOf(takenPut)]).toEqual([400, ['name']]);
    const missing = await api.raw('PUT', `/api/crew-members/${NO_ID}`, {
      name: 'X',
      color: '#000000',
      version: 0,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('deactivating keeps the member listed after the active ones, in a stable name order; there is no DELETE route', async () => {
    const zed = await api.post<CrewMember>('/api/crew-members', { name: 'Zed', color: '#000000' });
    await api.post<CrewMember>('/api/crew-members', { name: 'émile', color: '#000000' });
    await api.put(`/api/crew-members/${zed.id}`, { ...zed, active: false });
    const names = (await api.get<CrewMember[]>('/api/crew-members')).map((c) => c.name);
    expect(names.at(-1)).toBe('Zed');
    // 'émile' sorts as 'emile' (base letters), after 'Ben', not after every ASCII name.
    expect(names.slice(0, -1)).toEqual(['Ana B', 'Ben', 'émile']);
    const del = await api.raw('DELETE', `/api/crew-members/${zed.id}`);
    expect(del.statusCode).toBe(404);
  });
});

describe('blocked time', () => {
  it('blocked time for everyone (crewMemberId null) lists in the local week range', async () => {
    const inside = await api.post<BlockedTime>('/api/blocked-time', {
      startsAt: zonedToUtc('2027-01-04', '00:00', TZ).toISOString(),
      endsAt: zonedToUtc('2027-01-05', '00:00', TZ).toISOString(),
      reason: 'Stat holiday',
    });
    expect(inside.crewMemberId).toBeNull();
    // Ends exactly where the week starts: half-open, so not listed.
    await api.post<BlockedTime>('/api/blocked-time', {
      startsAt: zonedToUtc('2027-01-03', '12:00', TZ).toISOString(),
      endsAt: zonedToUtc('2027-01-04', '00:00', TZ).toISOString(),
    });
    const week = zonedDayRange('2027-01-04', '2027-01-11', TZ);
    const listed = await api.get<BlockedTime[]>('/api/blocked-time?from=2027-01-04&to=2027-01-11');
    expect(listed.map((b) => b.id)).toEqual([inside.id]);
    expect(Date.parse(inside.startsAt)).toBe(week.start.getTime());
    const span = await api.raw('GET', '/api/blocked-time?from=2027-01-04&to=2027-02-16');
    expect([span.statusCode, pathOf(span)]).toEqual([400, ['to']]);
  });

  it('an unknown crewMemberId is 400 crewMemberId; update is version-guarded; delete is 204 then 404', async () => {
    const body = {
      startsAt: '2027-01-12T15:00:00.000Z',
      endsAt: '2027-01-12T17:00:00.000Z',
    };
    const bad = await api.raw('POST', '/api/blocked-time', {
      ...body,
      crewMemberId: NO_ID,
    });
    expect([bad.statusCode, pathOf(bad)]).toEqual([400, ['crewMemberId']]);
    const b = await api.post<BlockedTime>('/api/blocked-time', body);
    const moved = await api.put<BlockedTime>(`/api/blocked-time/${b.id}`, {
      ...body,
      reason: 'Dentist',
      version: 0,
    });
    expect(moved).toMatchObject({ reason: 'Dentist', version: 1 });
    const stale = await api.raw('PUT', `/api/blocked-time/${b.id}`, { ...body, version: 0 });
    expect(stale.statusCode).toBe(409);
    expect((await api.raw('DELETE', `/api/blocked-time/${b.id}`)).statusCode).toBe(204);
    expect((await api.raw('DELETE', `/api/blocked-time/${b.id}`)).statusCode).toBe(404);
  });
});

describe('scheduling settings', () => {
  it('default to SCHEDULING_DEFAULTS and persist a change', async () => {
    expect(await api.get<SchedulingSettings>('/api/settings/scheduling')).toEqual(
      SCHEDULING_DEFAULTS,
    );
    const changed = { ...SCHEDULING_DEFAULTS, travelBufferMinutes: 20, weekStartsOn: 'sunday' };
    expect(await api.put('/api/settings/scheduling', changed)).toEqual(changed);
    expect(await api.get('/api/settings/scheduling')).toEqual(changed);
    const bad = await api.raw('PUT', '/api/settings/scheduling', {
      ...changed,
      dayStartHour: 18,
      dayEndHour: 7,
    });
    expect(bad.statusCode).toBe(400);
  });
});
