import { randomUUID } from 'node:crypto';
import type { PurchaseOrder } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, first, procurementApp, seedJob, TICKED } from './procurement.test-support.js';

const ctx = procurementApp();
beforeAll(ctx.start);
afterAll(ctx.stop);
/** SYNTHETIC: a hinge on hand 1, reorder at 2. */
const hinge = (sku: string) =>
  ctx.db.prisma.hardwareItem.create({
    data: { sku, name: 'SYNTHETIC hinge', onHand: 1, reorderPoint: 2 },
  });
const onHand = async (sku: string) =>
  (await ctx.db.prisma.hardwareItem.findUniqueOrThrow({ where: { sku } })).onHand;
/** An ad-hoc (stock) PO with one hardware line of `qty`, sent. */
async function stockPo(sku: string | null, qty = 4): Promise<PurchaseOrder> {
  const po = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
    supplierId: await ctx.supplier('Northline'),
  });
  const withLine = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/lines`, {
    version: po.version,
    kind: 'hardware',
    description: 'SYNTHETIC hinge',
    qty,
    unitCost: { cents: '1250' },
    jobItemId: null,
    ...(sku === null ? {} : { sku }),
  });
  const checked = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}/self-check`, {
    ...TICKED,
    version: withLine.version,
  });
  return (
    await ctx.api.post<{ po: PurchaseOrder }>(`/api/purchase-orders/${po.id}/send`, {
      version: checked.version,
    })
  ).po;
}
const receive = (po: PurchaseOrder, receivedQty: number, version = po.version) =>
  ctx.api.raw('POST', `/api/purchase-orders/${po.id}/receive`, {
    version,
    lines: [{ lineId: first(po.lines).id, receivedQty }],
  });

describe('stock on receive (A8)', () => {
  it('receive adds the change; a replay adds nothing; a correction subtracts (Review Focus 7)', async () => {
    await hinge('SYN-H1');
    const po = await stockPo('SYN-H1');
    expect(first(po.lines).sku).toBe('SYN-H1');
    const three = (await receive(po, 3)).json<PurchaseOrder>();
    expect(await onHand('SYN-H1')).toBe(4);
    expect((await receive(po, 3)).statusCode).toBe(200);
    expect(await onHand('SYN-H1')).toBe(4);
    expect((await receive(three, 2)).statusCode).toBe(200);
    expect(await onHand('SYN-H1')).toBe(3);
  });

  it('two concurrent identical receives add once; a stale changed receive is 409 and adds nothing', async () => {
    await hinge('SYN-H2');
    const po = await stockPo('SYN-H2');
    await Promise.all([receive(po, 4), receive(po, 4)]);
    expect(await onHand('SYN-H2')).toBe(5);
    await hinge('SYN-H3');
    const other = await stockPo('SYN-H3');
    const one = (await receive(other, 1)).json<PurchaseOrder>();
    const stale = await receive(one, 2, other.version);
    expect([stale.statusCode, codeOf(stale), await onHand('SYN-H3')]).toEqual([409, 'CONFLICT', 2]);
  });

  it('a line SKU must be a catalogue hardware SKU on a hardware line; a line without one never moves stock', async () => {
    const po = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
      supplierId: await ctx.supplier('Northline'),
    });
    const line = (kind: string, sku: string) =>
      ctx.api.raw('POST', `/api/purchase-orders/${po.id}/lines`, {
        version: po.version,
        kind,
        description: 'x',
        qty: 1,
        unitCost: { cents: '1' },
        jobItemId: null,
        sku,
      });
    const bad = await line('hardware', 'NOT-IN-CATALOGUE');
    const glass = await line('glass', 'SYN-H1');
    expect([bad.statusCode, glass.statusCode]).toEqual([400, 400]);
    expect(bad.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual(['sku']);
    const before = await ctx.db.prisma.hardwareItem.aggregate({ _sum: { onHand: true } });
    await receive(await stockPo(null), 4);
    expect(
      (await ctx.db.prisma.hardwareItem.aggregate({ _sum: { onHand: true } }))._sum.onHand,
    ).toBe(before._sum.onHand);
  });

  it('editing a line without a sku keeps it; null clears it', async () => {
    await hinge('SYN-H5');
    const po = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
      supplierId: await ctx.supplier('Northline'),
    });
    const body = {
      kind: 'hardware',
      description: 'SYNTHETIC hinge',
      qty: 1,
      unitCost: { cents: '1' },
      jobItemId: null,
    };
    const added = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/lines`, {
      ...body,
      version: po.version,
      sku: 'SYN-H5',
    });
    const id = first(added.lines).id;
    const kept = await ctx.api.put<PurchaseOrder>(`/api/po-lines/${id}`, {
      ...body,
      qty: 2,
      version: added.version,
    });
    const cleared = await ctx.api.put<PurchaseOrder>(`/api/po-lines/${id}`, {
      ...body,
      version: kept.version,
      sku: null,
    });
    expect([first(kept.lines).sku, first(cleared.lines).sku]).toEqual(['SYN-H5', null]);
  });

  it('a catalogue edit opened before a receive is 409 CONFLICT, not a silent overwrite (Review Focus 8)', async () => {
    const item = await hinge('SYN-H4');
    await receive(await stockPo('SYN-H4'), 4);
    const put = await ctx.api.raw('PUT', `/api/catalog/hardware/${item.id}`, {
      version: item.version,
      sku: 'SYN-H4',
      name: 'SYNTHETIC hinge',
      onHand: 0,
      reorderPoint: 2,
    });
    expect([put.statusCode, await onHand('SYN-H4')]).toEqual([409, 5]);
  });
});

const use = (
  jobId: string,
  hardwareItemId: string,
  qty: number,
  key: string | null = randomUUID(),
) =>
  ctx.api.raw(
    'POST',
    `/api/jobs/${jobId}/stock-uses`,
    { hardwareItemId, qty },
    key === null ? {} : { 'idempotency-key': key },
  );

describe('use from stock (A8)', () => {
  it('subtracts once per key, writes a diary entry, puts back with a negative qty (Review Focus 8)', async () => {
    const item = await hinge('SYN-U1');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    const key = randomUUID();
    const a = await use(job.id, item.id, 2, key);
    const b = await use(job.id, item.id, 2, key);
    expect([a.statusCode, b.statusCode, b.json(), await onHand('SYN-U1')]).toEqual([
      201,
      201,
      a.json(),
      -1,
    ]);
    const reused = await use(job.id, item.id, 3, key);
    expect([reused.statusCode, codeOf(reused)]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    await use(job.id, item.id, -1);
    expect(await onHand('SYN-U1')).toBe(0);
    const diary = await ctx.db.prisma.diaryEntry.findMany({
      where: { jobId: job.id, body: { contains: 'SYN-U1' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(diary.map((d) => d.body)).toEqual([
      'Used from stock: 2 × SYN-U1 SYNTHETIC hinge (-1 left)',
      'Returned to stock: 1 × SYN-U1 SYNTHETIC hinge (0 left)',
    ]);
  });

  it('400 without a key or with qty 0; 404 for an unknown job or item', async () => {
    const item = await hinge('SYN-U2');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    expect((await use(job.id, item.id, 1, null)).statusCode).toBe(400);
    expect((await use(job.id, item.id, 0)).statusCode).toBe(400);
    expect((await use(randomUUID(), item.id, 1)).statusCode).toBe(404);
    expect((await use(job.id, randomUUID(), 1)).statusCode).toBe(404);
    expect(await onHand('SYN-U2')).toBe(1);
  });

  it('five concurrent uses drop stock by exactly five; a receive racing a use nets out', async () => {
    const item = await hinge('SYN-U3');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    await Promise.all(Array.from({ length: 5 }, () => use(job.id, item.id, 1)));
    expect(await onHand('SYN-U3')).toBe(-4);
    const po = await stockPo('SYN-U3');
    await Promise.all([receive(po, 3), use(job.id, item.id, 1)]);
    expect(await onHand('SYN-U3')).toBe(-2);
  });

  it('a catalogue edit opened before a use is 409 CONFLICT (Review Focus 8)', async () => {
    const item = await hinge('SYN-U4');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    await use(job.id, item.id, 1);
    const put = await ctx.api.raw('PUT', `/api/catalog/hardware/${item.id}`, {
      version: item.version,
      sku: 'SYN-U4',
      name: 'SYNTHETIC hinge',
      onHand: 7,
      reorderPoint: 2,
    });
    expect([put.statusCode, await onHand('SYN-U4')]).toEqual([409, 0]);
  });
});
