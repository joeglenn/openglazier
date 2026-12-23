import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { fieldVisitQuery } from '../features/field/api.js';
import { crewApi } from '../features/schedule/api.js';
import { fieldVisit, send } from '../test/field.js';
import { server } from '../test/server.js';
import { resetMockDb, seededOwner } from './db.js';

const bundle = async (id: string) =>
  (await (await fetch(new URL(`/api/field/visits/${id}`, location.origin))).json()) as {
    entries: unknown[];
    tasks: { id: string; outcome: string }[];
    designs: {
      designId: string;
      version: number;
      measures: { path: string; valueTicks: number }[];
    }[];
    glass: unknown[];
    drawings: { plan: string }[];
  };
const code = async (r: Response) => ((await r.json()) as { code: string }).code;

describe('field mock refuses what the api refuses', () => {
  it('mock: a note sent twice with one key is one entry; the second response has idempotency-replayed', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    const key = crypto.randomUUID();
    const first = await send(
      'POST',
      `/field/visits/${visit.id}/notes`,
      { body: 'Tile cracked' },
      key,
    );
    expect(first.status).toBe(201);
    const again = await send(
      'POST',
      `/field/visits/${visit.id}/notes`,
      { body: 'Tile cracked' },
      key,
    );
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotency-replayed')).toBe('true');
    expect(await again.json()).toEqual(await first.json());
    expect((await bundle(visit.id)).entries).toHaveLength(1);
    const other = await send('POST', `/field/visits/${visit.id}/notes`, { body: 'Other' }, key);
    expect([other.status, await code(other)]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    const keyless = await fetch(new URL(`/api/field/visits/${visit.id}/notes`, location.origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': 'seeded-csrf' },
      body: JSON.stringify({ body: 'x' }),
    });
    expect([keyless.status, await code(keyless)]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
  });

  it('mock: unsuccessful without a note is 400 note; Done with a pending task is 422', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    const [task] = (await bundle(visit.id)).tasks;
    if (!task) throw new Error('booking seeds a task per item');
    const bare = await send('PUT', `/field/visit-tasks/${task.id}/outcome`, {
      outcome: 'unsuccessful',
    });
    expect(bare.status).toBe(400);
    expect(((await bare.json()) as { errors: { path: string }[] }).errors[0]?.path).toBe('note');
    const done = await send('POST', `/field/visits/${visit.id}/done`, {
      at: new Date().toISOString(),
    });
    expect([done.status, await code(done)]).toEqual([422, 'VISIT_TASKS_PENDING']);
    const ok = await send('PUT', `/field/visit-tasks/${task.id}/outcome`, { outcome: 'complete' });
    expect(ok.status).toBe(200);
    const signed = await send('POST', `/field/visits/${visit.id}/done`, {
      at: new Date().toISOString(),
      signedBy: 'Jo Smith',
      completeWorkOrder: true,
    });
    expect(signed.status).toBe(200);
    expect(await signed.json()).toMatchObject({
      status: 'DONE',
      signedBy: 'Jo Smith',
      tasks: { open: 0 },
    });
    const late = await send('PUT', `/field/visit-tasks/${task.id}/outcome`, {
      outcome: 'complete',
    });
    expect([late.status, await code(late)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('mock: a stale measures version is 409; the same values are 200', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    const b = await bundle(visit.id);
    expect(b.glass.length).toBeGreaterThan(0);
    expect(b.drawings[0]?.plan).toMatch(/^<svg/);
    const d = b.designs[0];
    const m = d?.measures.find((x) => x.path === 'opening.widthTop');
    if (!d || !m) throw new Error('the shower has an opening width');
    const write = (version: number, valueTicks: number) =>
      send('PUT', `/field/designs/${d.designId}/measures`, {
        version,
        measures: [{ path: m.path, valueTicks, accuracy: 'approximate' }],
      });
    const moved = await write(d.version, m.valueTicks + 127);
    expect(moved.status).toBe(200);
    expect(await write(d.version, m.valueTicks + 127).then((r) => r.status)).toBe(200);
    const stale = await write(d.version, m.valueTicks + 254);
    expect([stale.status, await code(stale)]).toEqual([409, 'CONFLICT']);
  });

  it('mock: a second clock-in is 409, a skewed at is 400 at, a used pairing token is 404', async () => {
    resetMockDb(seededOwner());
    const sam = await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    const { visit } = await fieldVisit([sam.id]);
    const clockIn = (at: Date) =>
      send('POST', `/field/visits/${visit.id}/clock-in`, {
        id: crypto.randomUUID(),
        at: at.toISOString(),
      });
    expect((await clockIn(new Date(Date.now() + 6 * 60_000))).status).toBe(400);
    expect((await clockIn(new Date())).status).toBe(201);
    const twice = await clockIn(new Date());
    expect([twice.status, await code(twice)]).toEqual([409, 'ALREADY_CLOCKED_IN']);

    const link = await send('POST', `/crew-members/${sam.id}/devices`, {});
    const token = ((await link.json()) as { url: string }).url.split('#')[1];
    resetMockDb({ ...seededOwner(), session: false });
    const pair = () =>
      fetch(new URL('/api/field/pair', location.origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
    expect(await (await pair()).json()).toEqual({ crewMemberName: 'Sam' });
    expect((await pair()).status).toBe(404);
    const mine = await fetch(new URL(`/api/field/visits/${visit.id}`, location.origin));
    expect(mine.status).toBe(200);
    const office = await fetch(new URL('/api/jobs', location.origin));
    expect(office.status).toBe(401);
  });

  it('fieldVisitQuery falls back to the IndexedDB snapshot when fetch throws', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    const online = await new QueryClient().query(fieldVisitQuery(visit.id));
    expect(online).toMatchObject({ offline: false, data: { visit: { id: visit.id } } });
    server.use(http.get('/api/field/visits/:id', () => HttpResponse.error()));
    const offline = await new QueryClient().query(fieldVisitQuery(visit.id));
    expect(offline).toMatchObject({ offline: true, data: { visit: { id: visit.id } } });
  });
});
