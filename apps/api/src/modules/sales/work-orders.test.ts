import type { Design, Job, JobDetail, JobItem, WorkOrder } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { pickingList } from './application/work-orders.js';
import { codeOf, ownerClient, seedCustomer } from './sales.test-support.js';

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

const newJob = async () => {
  const c = await seedCustomer(db.prisma);
  return api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
};
const newWo = (jobId: string, body: object) =>
  api.post<WorkOrder>(`/api/jobs/${jobId}/work-orders`, body);
const move = (w: WorkOrder, action: string) =>
  api.post<WorkOrder>(`/api/work-orders/${w.id}/${action}`, { version: w.version });
const statusOf = async (jobId: string) =>
  (await api.get<JobDetail>(`/api/jobs/${jobId}`)).status.auto;

describe('work orders', () => {
  it('pickingList: one row per SKU and cut length, × each item qty, in first-seen order', () => {
    const result = (hardware: { sku: string; qty: number; lengthTicks?: number }[]) => ({
      hardware,
    });
    expect(
      pickingList([
        {
          result: result([
            { sku: 'TRACK', qty: 1, lengthTicks: 100 },
            { sku: 'HINGE', qty: 2 },
          ]),
          qty: 2,
        },
        {
          result: result([
            { sku: 'TRACK', qty: 1, lengthTicks: 200 },
            { sku: 'HINGE', qty: 1 },
          ]),
          qty: 1,
        },
      ]),
    ).toEqual([
      { sku: 'TRACK', qty: 2, lengthTicks: 100 },
      { sku: 'HINGE', qty: 5, lengthTicks: null },
      { sku: 'TRACK', qty: 1, lengthTicks: 200 },
    ]);
    // A finish is its own row: the installer picks matte-black hinges, not chrome ones.
    expect(
      pickingList([
        { result: { hardware: [{ sku: 'HINGE', qty: 2, finish: 'matte-black' }] }, qty: 1 },
        { result: { hardware: [{ sku: 'HINGE', qty: 1 }] }, qty: 1 },
      ]),
    ).toEqual([
      { sku: 'HINGE matte-black', qty: 2, lengthTicks: null },
      { sku: 'HINGE', qty: 1, lengthTicks: null },
    ]);
  });

  it('create → WO-000001 DRAFT for every item; issue → ISSUED, diary + audit; complete → COMPLETED', async () => {
    const job = await newJob();
    const wo = await newWo(job.id, { kind: 'install', notes: 'Side door' });
    expect(wo).toMatchObject({
      number: 'WO-000001',
      status: 'DRAFT',
      jobItemIds: [],
      jobId: job.id,
      issuedAt: null,
    });
    const issued = await move(wo, 'issue');
    expect(issued).toMatchObject({ status: 'ISSUED', version: 1 });
    expect(issued.issuedAt).not.toBeNull();
    const done = await move(issued, 'complete');
    expect(done.status).toBe('COMPLETED');
    expect(done.completedAt).not.toBeNull();
    const diary = await db.prisma.diaryEntry.findMany({ where: { jobId: job.id } });
    expect(diary.map((d) => d.body)).toEqual(
      expect.arrayContaining(['Work order WO-000001 issued', 'Work order WO-000001 completed']),
    );
    const audits = await db.prisma.auditLog.findMany({
      where: { entityId: wo.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((a) => a.action)).toEqual(['wo.issue', 'wo.complete']);
    const detail = await api.get<JobDetail>(`/api/jobs/${job.id}`);
    expect(detail.workOrders.map((w) => w.id)).toEqual([wo.id]);
  });

  it('completing a measure WO makes the job MEASURED; an install WO → AWAITING_INVOICE', async () => {
    const job = await newJob();
    expect(await statusOf(job.id)).toBe('NEW');
    await move(await move(await newWo(job.id, { kind: 'measure' }), 'issue'), 'complete');
    expect(await statusOf(job.id)).toBe('MEASURED');
    await move(await move(await newWo(job.id, { kind: 'install' }), 'issue'), 'complete');
    expect(await statusOf(job.id)).toBe('AWAITING_INVOICE');
  });

  it('complete from DRAFT is 409 ILLEGAL_TRANSITION; an edit after issuing is 409 WO_LOCKED; a stale version is 409 CONFLICT', async () => {
    const job = await newJob();
    const wo = await newWo(job.id, { kind: 'service' });
    const early = await api.raw('POST', `/api/work-orders/${wo.id}/complete`, { version: 0 });
    expect([early.statusCode, codeOf(early)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const edited = await api.put<WorkOrder>(`/api/work-orders/${wo.id}`, {
      kind: 'service',
      notes: 'Bring the ladder',
      scheduledFor: '2026-12-15',
      version: 0,
    });
    expect(edited).toMatchObject({ notes: 'Bring the ladder', scheduledFor: '2026-12-15' });
    const stale = await api.raw('POST', `/api/work-orders/${wo.id}/issue`, { version: 0 });
    expect(codeOf(stale)).toBe('CONFLICT');
    const issued = await move(edited, 'issue');
    const locked = await api.raw('PUT', `/api/work-orders/${wo.id}`, {
      kind: 'service',
      version: issued.version,
    });
    expect([locked.statusCode, codeOf(locked)]).toEqual([409, 'WO_LOCKED']);
    expect((await move(issued, 'cancel')).status).toBe('CANCELLED');
  });

  it('an item of another job is 400 at jobItemIds.0; an unknown job is 404', async () => {
    const job = await newJob();
    const other = await newJob();
    const item = await api.post<JobItem>(`/api/jobs/${other.id}/items`, { description: 'x' });
    const res = await api.raw('POST', `/api/jobs/${job.id}/work-orders`, {
      kind: 'install',
      jobItemIds: [item.id],
    });
    expect([res.statusCode, res.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
      400,
      'jobItemIds.0',
    ]);
    const missing = await api.raw('POST', `/api/jobs/${item.id}/work-orders`, { kind: 'install' });
    expect(missing.statusCode).toBe(404);
  });

  it('PDF (fake renderer) lists the glass cut sizes and a picking row per SKU × item qty, with a plan and an elevation', async () => {
    const job = await newJob();
    const template = DESIGN_MODULES.shower.templates().find((x) => x.id === 'door-panel');
    const design = await api.post<Design>('/api/designs', {
      moduleId: 'shower',
      name: 'Door + panel',
      input: template?.input,
    });
    const item = await api.post<JobItem>(`/api/jobs/${job.id}/items`, {
      description: 'Shower <ensuite>',
      qty: 2,
      designId: design.id,
    });
    await api.post<JobItem>(`/api/jobs/${job.id}/items`, { description: 'Not on this WO' });
    const wo = await newWo(job.id, { kind: 'install', jobItemIds: [item.id] });
    const res = await api.raw('GET', `/api/work-orders/${wo.id}/pdf`);
    expect([res.statusCode, res.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(res.headers['content-disposition']).toBe(`inline; filename="${wo.number}.pdf"`);
    const html = res.body;
    expect(html).toMatch(/^%PDF-FAKE/);
    expect(html).toContain('Shower &lt;ensuite&gt;');
    expect(html).not.toContain('Not on this WO');
    expect(html).toContain('24&quot; × 71 1/2&quot;');
    expect(html).toContain('35 1/4&quot; × 71 3/4&quot;');
    expect(html).toContain('clear 3/8&quot;');
    const row = (sku: string) =>
      new RegExp(`<td>☐</td><td>${sku}</td><td class="num">(\\d+)</td>`).exec(html)?.[1];
    expect([row('GENERIC-HINGE'), row('GENERIC-PULL'), row('GENERIC-CLAMP')]).toEqual([
      '4',
      '2',
      '8',
    ]);
    expect(html.match(/<svg/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('install sheet (fake renderer): the job the design is on, its notes, sizes and hardware, no prices', async () => {
    const job = await newJob();
    const template = DESIGN_MODULES.shower.templates().find((x) => x.id === 'door-panel');
    const design = await api.post<Design>('/api/designs', {
      moduleId: 'shower',
      name: 'Ensuite <steam>',
      input: template?.input,
      installNotes: 'Level the curb first',
    });
    const lone = await api.raw('GET', `/api/designs/${design.id}/install-sheet.pdf`);
    expect([lone.statusCode, lone.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(lone.body).toContain('Not on a job yet');
    await api.post<JobItem>(`/api/jobs/${job.id}/items`, {
      description: 'Shower',
      designId: design.id,
    });
    const html = (await api.raw('GET', `/api/designs/${design.id}/install-sheet.pdf`)).body;
    expect(html).toMatch(/^%PDF-FAKE/);
    expect(html).toContain('Ensuite &lt;steam&gt;');
    expect(html).toContain('Level the curb first');
    expect(html).toContain('24&quot; × 71 1/2&quot;');
    expect(html).toContain('<td>GENERIC-HINGE</td><td class="num">2</td>');
    expect(html).not.toContain('$');
    expect(html.match(/<svg/g)?.length).toBeGreaterThanOrEqual(2);
    const missing = await api.raw(
      'GET',
      '/api/designs/00000000-0000-7000-8000-000000000000/install-sheet.pdf',
    );
    expect(missing.statusCode).toBe(404);
  });
});
