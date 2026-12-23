import type { PurchaseOrder } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptQuote,
  autoStatus,
  codeOf,
  DESIGN_BODY,
  first,
  sentPo,
  procurementApp,
} from './procurement.test-support.js';

const ctx = procurementApp();
beforeAll(ctx.start);
afterAll(ctx.stop);
const sent = async (bodies?: readonly (object | null)[]) =>
  sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'), bodies);
const receive = (po: PurchaseOrder, lines: object[], version = po.version) =>
  ctx.api.raw('POST', `/api/purchase-orders/${po.id}/receive`, { version, lines });
const full = (po: PurchaseOrder) => po.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty }));
const allReceived = (jobId: string) =>
  ctx.db.prisma.diaryEntry.count({ where: { jobId, body: { endsWith: 'all lines received' } } });
const receipts = (po: PurchaseOrder) =>
  ctx.db.prisma.auditLog.count({ where: { entityId: po.id, action: 'po.receive' } });

describe('receive', () => {
  it('receiving every line flips the job to AWAITING_INSTALL (exit criterion) with one diary entry', async () => {
    const { job, items, po } = await sent([DESIGN_BODY, null]);
    await acceptQuote(ctx.api, ctx.db.prisma, job.id, [first(items).id]);
    expect(await autoStatus(ctx.db.prisma, job.id)).toBe('ORDERED');
    const part = await receive(po, [{ lineId: first(po.lines).id, receivedQty: 1 }]);
    const partial = part.json<PurchaseOrder>();
    expect([part.statusCode, partial.status, partial.acknowledgedAt === null]).toEqual([
      200,
      'PARTIAL',
      false,
    ]);
    expect(await autoStatus(ctx.db.prisma, job.id)).toBe('AWAITING_DELIVERY');
    const res = await receive(partial, full(partial));
    expect([res.statusCode, res.json<PurchaseOrder>().status]).toEqual([200, 'RECEIVED']);
    expect(await autoStatus(ctx.db.prisma, job.id)).toBe('AWAITING_INSTALL');
    expect(await allReceived(job.id)).toBe(1);
  });

  it('replaying the same receive changes nothing; receivedQty above qty is 422 OVER_RECEIVED (Review Focus 3)', async () => {
    const { po } = await sent();
    const once = (await receive(po, full(po))).json<PurchaseOrder>();
    const replay = await receive(po, full(po));
    expect([replay.statusCode, replay.json<PurchaseOrder>()]).toEqual([200, once]);
    expect(await receipts(po)).toBe(1);
    const over = await receive(once, [{ lineId: first(po.lines).id, receivedQty: 2 }]);
    expect([over.statusCode, codeOf(over)]).toEqual([422, 'OVER_RECEIVED']);
  });

  it('two concurrent receives of the last line: both 200, one diary entry', async () => {
    const { job, po } = await sent();
    const [a, b] = await Promise.all([receive(po, full(po)), receive(po, full(po))]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect([await allReceived(job.id), await receipts(po)]).toEqual([1, 1]);
  });

  it('a stale version that changes quantities is 409; another PO’s line is 400; a draft is 409 ILLEGAL_TRANSITION', async () => {
    const { po } = await sent([DESIGN_BODY, DESIGN_BODY]);
    const other = await sent();
    const part = (
      await receive(po, [{ lineId: first(po.lines).id, receivedQty: 1 }])
    ).json<PurchaseOrder>();
    const stale = await receive(po, full(po), po.version);
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    const wrong = await receive(part, [{ lineId: first(other.po.lines).id, receivedQty: 1 }]);
    expect([
      wrong.statusCode,
      wrong.json<{ errors: { path: string }[] }>().errors[0]?.path,
    ]).toEqual([400, 'lines.0.lineId']);
    const draft = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
      supplierId: po.supplierId,
    });
    const withLine = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${draft.id}/lines`, {
      version: draft.version,
      kind: 'other',
      description: 'Shims',
      qty: 1,
      unitCost: { cents: '100' },
    });
    const notSent = await receive(withLine, full(withLine));
    expect([notSent.statusCode, codeOf(notSent)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('an actual unit cost is kept with the received quantity', async () => {
    const { po } = await sent();
    const res = await receive(po, [
      { lineId: first(po.lines).id, receivedQty: 1, actualUnitCost: { cents: '4321' } },
    ]);
    expect(first(res.json<PurchaseOrder>().lines)).toMatchObject({
      receivedQty: 1,
      actualUnitCost: { cents: '4321' },
    });
  });
});
