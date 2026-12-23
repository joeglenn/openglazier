import { randomUUID } from 'node:crypto';
import { FieldVisitSchema, VisitSchema, type Visit, type VisitTask } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Auth } from '../../test-app.js';
import { addEntry } from '../diary/index.js';
import { codeOf, fieldApp, type FieldApp } from './field.test-support.js';

let f: FieldApp;
let ana: { id: string };
let ben: { id: string };
let anaPhone: Auth;
beforeAll(async () => {
  f = await fieldApp(new Date('2027-03-03T18:00:00.000Z'));
  ana = await f.crew('Ana');
  ben = await f.crew('Ben');
  anaPhone = await f.pair(ana.id);
});
afterAll(() => f.close());

const get = (auth: Auth, url: string) => f.client(auth).req('GET', url);
/** The problem body with the asked-for id blanked, so two 404s compare equal when they say the same. */
const blank = (res: { body: string }, id: string) => ({
  ...(JSON.parse(res.body.replaceAll(id, 'X')) as object),
  traceId: '',
});

/** Every key anywhere in a JSON value. */
const keysOf = (v: unknown): string[] =>
  typeof v === 'object' && v !== null
    ? Object.entries(v).flatMap(([k, c]) => [k, ...keysOf(c)])
    : [];

describe('visit tasks seeded on booking', () => {
  it('booking a visit for a WO with two items seeds two pending tasks; a WO with none seeds "Install"', async () => {
    const two = await f.visitFor([ana.id], { bodies: [null, null], dayOffset: 20 });
    expect(two.visit.tasks).toEqual({ total: 2, open: 2 });
    const tasks = await f.db.prisma.visitTask.findMany({
      where: { visitId: two.visit.id },
      orderBy: { sort: 'asc' },
    });
    expect(tasks.map((x) => [x.title, x.outcome, x.jobItemId])).toEqual([
      ['Item 1', 'pending', two.items[0]?.id],
      ['Item 2', 'pending', two.items[1]?.id],
    ]);
    const none = await f.visitFor([ana.id], { bodies: [], dayOffset: 21 });
    const [only] = await f.db.prisma.visitTask.findMany({ where: { visitId: none.visit.id } });
    expect([only?.title, only?.jobItemId]).toEqual(['Install', null]);
  });
});

describe('field reads', () => {
  it('GET /field/visits?date=today lists the day’s visits for the owner; a device sees only its crew member’s', async () => {
    const a = await f.visitFor([ana.id], { bodies: [null], time: '08:00' });
    const b = await f.visitFor([ben.id], { bodies: [null], time: '07:00' });
    const gone = await f.visitFor([ana.id], { bodies: [null], time: '12:00' });
    await f.api.post(`/api/visits/${gone.visit.id}/cancel`, { version: gone.visit.version });
    const today = f.day();
    const owner = await f.api.get<Visit[]>(`/api/field/visits?date=${today}`);
    expect(owner.map((v) => v.id)).toEqual([b.visit.id, a.visit.id]);
    const res = await get(anaPhone, `/api/field/visits?date=${today}`);
    expect(
      z
        .array(VisitSchema)
        .parse(res.json())
        .map((v) => v.id),
    ).toEqual([a.visit.id]);
    expect((await get(anaPhone, `/api/field/visits?date=${f.day(-1)}`)).statusCode).toBe(200);
    expect((await get(anaPhone, `/api/field/visits?date=${f.day(7)}`)).statusCode).toBe(200);
    for (const n of [-2, 8]) {
      const out = await get(anaPhone, `/api/field/visits?date=${f.day(n)}`);
      expect([n, out.statusCode, codeOf(out)]).toEqual([n, 404, 'NOT_FOUND']);
    }
    expect((await f.api.raw('GET', `/api/field/visits?date=${f.day(30)}`)).statusCode).toBe(200);
    const bad = await get(anaPhone, '/api/field/visits?date=today');
    expect(bad.statusCode).toBe(400);
  });

  it('a device asking for another crew’s visit, or one 8 days out, gets the same 404 as a random uuid (Review Focus 2)', async () => {
    const other = await f.visitFor([ben.id], { bodies: [null] });
    const far = await f.visitFor([ana.id], { bodies: [null], dayOffset: 8 });
    const near = await f.visitFor([ana.id], { bodies: [null], dayOffset: 7 });
    const randomId = randomUUID();
    const random = await get(anaPhone, `/api/field/visits/${randomId}`);
    expect([random.statusCode, codeOf(random)]).toEqual([404, 'NOT_FOUND']);
    for (const v of [other.visit, far.visit]) {
      const res = await get(anaPhone, `/api/field/visits/${v.id}`);
      expect(blank(res, v.id)).toEqual(blank(random, randomId));
      expect((await f.api.raw('GET', `/api/field/visits/${v.id}`)).statusCode).toBe(200);
    }
    expect((await get(anaPhone, `/api/field/visits/${near.visit.id}`)).statusCode).toBe(200);
  });

  it('the bundle has the glass list, picking rows, both SVG views per design, tasks and measures; no "cents" key anywhere', async () => {
    const { visit, job, wo } = await f.visitFor([ana.id], { notes: 'Bring the long level' });
    await addEntry(f.db.prisma, {
      jobId: job.id,
      kind: 'note',
      body: 'On this visit',
      tags: ['field', `visit:${visit.id}`],
    });
    await addEntry(f.db.prisma, { jobId: job.id, kind: 'note', body: 'Office only' });
    const res = await get(anaPhone, `/api/field/visits/${visit.id}`);
    expect(res.statusCode).toBe(200);
    const b = FieldVisitSchema.parse(res.json());
    expect(b.visit).toMatchObject({
      id: visit.id,
      workOrderId: wo.id,
      tasks: { total: 1, open: 1 },
    });
    expect([b.customerPhone, b.accessNotes, b.workOrderNotes]).toEqual([
      '+14035550100',
      'Side gate',
      'Bring the long level',
    ]);
    expect(b.glass.length).toBeGreaterThanOrEqual(2);
    expect(b.glass[0]).toMatchObject({ item: 'Item 1' });
    expect(b.picking.length).toBeGreaterThan(0);
    expect(b.drawings).toHaveLength(1);
    expect(b.drawings[0]?.plan).toMatch(/^<svg/);
    expect(b.drawings[0]?.elevation).toMatch(/^<svg/);
    expect(b.tasks.map((x: VisitTask) => [x.title, x.outcome])).toEqual([['Item 1', 'pending']]);
    expect(b.designs).toHaveLength(1);
    expect(b.designs[0]).toMatchObject({
      item: 'Item 1',
      moduleId: 'shower',
      name: 'Door + panel',
    });
    expect(b.designs[0]?.measures.map((m) => m.path)).toContain('opening.widthTop');
    expect(b.designs[0]?.measures.every((m) => m.label === m.path)).toBe(true);
    expect(b.entries.map((e) => e.body)).toEqual(['On this visit']);
    expect(b.timeLogs).toEqual([]);
    expect(Date.parse(b.fetchedAt)).toBe(f.clock.now.getTime());
    expect(keysOf(res.json()).filter((k) => /cents|price|cost|margin/i.test(k))).toEqual([]);
  });
});
