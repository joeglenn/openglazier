import type { ItemCategory, Job, JobDetail, JobItem } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { DESIGN_BODY, ownerClient, seedCustomer } from './sales.test-support.js';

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

const IN = 8128;
const newJob = async (customerId: string, title = 'Ensuite shower') =>
  api.post<Job>('/api/jobs', { customerId, title });

describe('jobs', () => {
  it('jobs are numbered J-000001, J-000002 and list newest first with the customer name', async () => {
    const c = await seedCustomer(db.prisma);
    const first = await newJob(c.id);
    const second = await newJob(c.id, 'Mirror');
    expect([first.number, second.number]).toEqual(['J-000001', 'J-000002']);
    const list = await api.get<Job[]>('/api/jobs');
    expect(list.map((j) => [j.number, j.customerName])).toEqual([
      ['J-000002', 'Smith & Sons <Ltd>'],
      ['J-000001', 'Smith & Sons <Ltd>'],
    ]);
    expect((await api.get<Job[]>('/api/jobs?q=mirror')).map((j) => j.number)).toEqual(['J-000002']);
    const diary = await db.prisma.diaryEntry.findMany({ where: { jobId: first.id } });
    expect(diary.map((d) => [d.kind, d.body])).toEqual([['system', 'Job J-000001 created']]);
  });

  it('a site from another customer is 400 on siteId; an unknown customer is 404', async () => {
    const a = await seedCustomer(db.prisma);
    const b = await seedCustomer(db.prisma, { name: 'Other' });
    const site = await db.prisma.site.create({
      data: { customerId: b.id, address: '2 Elsewhere' },
    });
    const res = await api.raw('POST', '/api/jobs', {
      customerId: a.id,
      siteId: site.id,
      title: 'x',
    });
    expect([res.statusCode, res.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
      400,
      'siteId',
    ]);
    const missing = await api.raw('POST', '/api/jobs', {
      customerId: '00000000-0000-7000-8000-000000000000',
      title: 'x',
    });
    expect(missing.statusCode).toBe(404);
    const ok = await api.post<Job>('/api/jobs', { customerId: b.id, siteId: site.id, title: 'x' });
    expect(ok.siteAddress).toBe('2 Elsewhere');
  });

  it('a stale job update is 409 CONFLICT', async () => {
    const c = await seedCustomer(db.prisma);
    const j = await newJob(c.id);
    const body = { customerId: c.id, title: 'Renamed', version: 0 };
    expect((await api.put<Job>(`/api/jobs/${j.id}`, body)).title).toBe('Renamed');
    const stale = await api.raw('PUT', `/api/jobs/${j.id}`, body);
    expect([stale.statusCode, stale.json<{ code: string }>().code]).toEqual([409, 'CONFLICT']);
  });

  it('a framed-shower item takes width/height as ticks and rejects an unknown field', async () => {
    const c = await seedCustomer(db.prisma);
    const job = (await newJob(c.id)).id;
    const cats = await api.get<ItemCategory[]>('/api/catalog/item-categories');
    const cat = cats.find((x) => x.name === 'Framed shower');
    const item = (fields: object) =>
      api.raw('POST', `/api/jobs/${job}/items`, {
        description: 'Framed',
        categoryId: cat?.id,
        fields,
      });
    const ok = await item({ width: 60 * IN, height: 75 * IN, notes: 'Bronze' });
    expect(ok.statusCode).toBe(201);
    expect(ok.json<JobItem>()).toMatchObject({ qty: 1, fields: { width: 60 * IN } });
    for (const [fields, path] of [
      [{ colour: 'red' }, 'fields.colour'],
      [{ width: '60in' }, 'fields.width'],
      [{ width: 1.5 }, 'fields.width'],
      [{ notes: 3 }, 'fields.notes'],
    ] as const) {
      const bad = await item(fields);
      expect([bad.statusCode, bad.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
        400,
        path,
      ]);
    }
    const detail = await api.get<JobDetail>(`/api/jobs/${job}`);
    expect(detail.items.map((i) => i.description)).toEqual(['Framed']);
    const inUse = await api.raw('DELETE', `/api/catalog/item-categories/${cat?.id ?? ''}`);
    expect(inUse.statusCode).toBe(409);
  });

  it('an item with a design shows that design’s current resultHash; an unknown design is 404', async () => {
    const c = await seedCustomer(db.prisma);
    const job = (await newJob(c.id)).id;
    const design = await api.post<{ id: string; resultHash: string }>('/api/designs', DESIGN_BODY);
    const item = await api.post<JobItem>(`/api/jobs/${job}/items`, {
      description: 'Lite',
      designId: design.id,
    });
    expect(item.designHash).toBe(design.resultHash);
    const missing = await api.raw('POST', `/api/jobs/${job}/items`, {
      description: 'x',
      designId: '00000000-0000-7000-8000-000000000000',
    });
    expect(missing.statusCode).toBe(404);
    const moved = await api.put<JobItem>(`/api/job-items/${item.id}`, {
      description: 'Lite 2',
      qty: 2,
      designId: design.id,
      version: 0,
    });
    expect(moved).toMatchObject({ description: 'Lite 2', qty: 2, version: 1 });
    expect((await api.raw('DELETE', `/api/job-items/${item.id}`)).statusCode).toBe(204);
    expect((await api.raw('DELETE', `/api/job-items/${item.id}`)).statusCode).toBe(404);
  });
});
