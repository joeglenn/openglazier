import type { Dashboard, DashboardSettings, PurchaseOrder } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { sentPo } from '../procurement/procurement.test-support.js';
import { ownerClient } from '../sales/sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
// 23:30 on 2026-12-10 in Regina (UTC−6 all year, unlike tzdata's moving Alberta rules); the 11th in UTC.
const NOW = new Date('2026-12-11T05:30:00.000Z');
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  api = ownerClient(t, await completeSetup(t, { timezone: 'America/Regina' }));
  await seedSampleCatalog(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const supplier = async (name: string) =>
  (await db.prisma.supplier.findFirstOrThrow({ where: { name: { contains: name } } })).id;
const card = async (id: string) => {
  const c = (await api.get<Dashboard>('/api/dashboard')).cards.find((x) => x.id === id);
  if (c === undefined) throw new Error(`no card ${id}`);
  return c;
};
const expectOn = (po: PurchaseOrder, ymd: string) =>
  db.prisma.purchaseOrder.update({ where: { id: po.id }, data: { expectedAt: new Date(ymd) } });

describe('dashboard', () => {
  it('a job whose POs are all received is on install-ready with since = the last receipt (exit: materials ready)', async () => {
    const { job, po } = await sentPo(api, db.prisma, await supplier('Prairie'));
    expect((await card('awaiting-delivery')).items.map((i) => i.id)).toContain(job.id);
    const received = await api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/receive`, {
      version: po.version,
      lines: po.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty })),
    });
    const ready = await card('install-ready');
    expect(ready.items).toEqual([
      {
        kind: 'job',
        id: job.id,
        label: `${job.number} · Ensuite`,
        sub: 'Smith & Sons <Ltd>',
        since: received.receivedAt,
        href: `/jobs/${job.id}`,
      },
    ]);
    expect(ready.count).toBe(1);
    expect((await card('awaiting-delivery')).items.map((i) => i.id)).not.toContain(job.id);
  });

  it('overdue POs are grouped by supplier with counts; an expected date of today is not overdue at 23:30 local', async () => {
    const prairie = await supplier('Prairie');
    const north = await supplier('Northline');
    const a = await sentPo(api, db.prisma, prairie);
    const b = await sentPo(api, db.prisma, prairie);
    const c = await sentPo(api, db.prisma, north);
    const today = await sentPo(api, db.prisma, north);
    await expectOn(a.po, '2026-12-09');
    await expectOn(b.po, '2026-12-01');
    await expectOn(c.po, '2026-12-09');
    // UTC says the 11th, so a UTC "today" would wrongly call this overdue.
    await expectOn(today.po, '2026-12-10');
    const overdue = await card('overdue-pos');
    expect(overdue.items.map((i) => [i.id, i.since])).toEqual([
      [b.po.id, '2026-12-01'],
      [a.po.id, '2026-12-09'],
      [c.po.id, '2026-12-09'],
    ]);
    expect(overdue.count).toBe(3);
    const names = await db.prisma.supplier.findMany({ where: { id: { in: [prairie, north] } } });
    const nameOf = (id: string) => names.find((s) => s.id === id)?.name;
    expect(overdue.groups).toEqual(
      expect.arrayContaining([
        { label: nameOf(prairie), count: 2 },
        { label: nameOf(north), count: 1 },
      ]),
    );
    expect(overdue.groups).toHaveLength(2);
  });

  it('tasks due today or earlier, oldest first; done and future ones are not listed', async () => {
    const { job } = await sentPo(api, db.prisma, await supplier('Prairie'));
    const add = (title: string, dueOn: string) =>
      api.post<{ id: string }>(`/api/jobs/${job.id}/tasks`, { title, dueOn });
    const todayTask = await add('Call the builder', '2026-12-10');
    const late = await add('Order the pull', '2026-12-02');
    await add('Install', '2026-12-11');
    const tasks = await card('tasks-due');
    expect(tasks.items.map((i) => [i.id, i.since, i.sub])).toEqual([
      [late.id, '2026-12-02', job.number],
      [todayTask.id, '2026-12-10', job.number],
    ]);
  });

  it('hide + reorder persists; an unknown card id is 400', async () => {
    expect(await api.get<DashboardSettings>('/api/settings/dashboard')).toEqual({
      order: [
        'quotes-follow-up',
        'install-ready',
        'awaiting-delivery',
        'overdue-pos',
        'ready-to-invoice',
        'overdue-invoices',
        'tasks-due',
        'low-stock',
      ],
      hidden: [],
    });
    const saved = await api.put<DashboardSettings>('/api/settings/dashboard', {
      order: ['tasks-due', 'overdue-pos'],
      hidden: ['overdue-invoices', 'quotes-follow-up'],
    });
    expect(saved.order.slice(0, 3)).toEqual(['tasks-due', 'overdue-pos', 'quotes-follow-up']);
    expect(await api.get('/api/settings/dashboard')).toEqual(saved);
    const ids = (await api.get<Dashboard>('/api/dashboard')).cards.map((c) => c.id);
    expect(ids).toEqual([
      'tasks-due',
      'overdue-pos',
      'install-ready',
      'awaiting-delivery',
      'ready-to-invoice',
      'low-stock',
    ]);
    const bad = await api.raw('PUT', '/api/settings/dashboard', { order: ['weather'], hidden: [] });
    expect(bad.statusCode).toBe(400);
  });

  it('stored settings with a card id from another version are read without it', async () => {
    await db.prisma.instanceSettings.updateMany({
      data: { dashboard: { order: ['retired-card', 'tasks-due'], hidden: ['retired-card'] } },
    });
    const s = await api.get<DashboardSettings>('/api/settings/dashboard');
    expect([s.order[0], s.order.length, s.hidden]).toEqual(['tasks-due', 8, []]);
  });

  it('low stock lists items at or below their reorder point, worst first; never one without a point (Review Focus 9)', async () => {
    // SYNTHETIC counts.
    const mk = (sku: string, onHand: number, reorderPoint: number | null) =>
      db.prisma.hardwareItem.create({
        data: { sku, name: 'SYNTHETIC part', onHand, reorderPoint },
      });
    await mk('SYN-L1', 1, 2);
    await mk('SYN-L2', 2, 2);
    await mk('SYN-L3', -1, 0);
    await mk('SYN-L4', 3, 2);
    await mk('SYN-L5', 0, null);
    const low = await card('low-stock');
    expect(low.items.map((i) => [i.kind, i.label, i.sub, i.since, i.href])).toEqual([
      ['hardware', 'SYN-L1 · SYNTHETIC part', 'On hand 1 · reorder at 2', null, '/catalog'],
      ['hardware', 'SYN-L3 · SYNTHETIC part', 'On hand -1 · reorder at 0', null, '/catalog'],
      ['hardware', 'SYN-L2 · SYNTHETIC part', 'On hand 2 · reorder at 2', null, '/catalog'],
    ]);
    expect([low.title, low.count]).toEqual(['Low stock', 3]);
    await api.put('/api/settings/dashboard', { order: [], hidden: ['low-stock'] });
    expect(
      (await api.get<Dashboard>('/api/dashboard')).cards.some((c) => c.id === 'low-stock'),
    ).toBe(false);
  });
});
