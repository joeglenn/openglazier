import type { PurchaseOrder } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptQuote,
  codeOf,
  DESIGN_BODY,
  first,
  linesOf,
  seedJob,
  SHOWER_BODY,
  TICKED,
  procurementApp,
} from './procurement.test-support.js';

const ctx = procurementApp();
beforeAll(ctx.start);
afterAll(ctx.stop);
const createPo = async (jobId: string, body: object) =>
  ctx.api.post<PurchaseOrder>(`/api/jobs/${jobId}/purchase-orders`, body);

describe('PO drafts', () => {
  it('from an accepted shower quote: 2 glass lines with pinned panels + hardware lines, PO-000001 DRAFT, total = Σ qty × unit cost', async () => {
    const { job, items } = await seedJob(ctx.api, ctx.db.prisma, [SHOWER_BODY]);
    await acceptQuote(ctx.api, ctx.db.prisma, job.id, [first(items).id]);
    const po = await createPo(job.id, { supplierId: await ctx.supplier('Prairie') });
    expect([po.number, po.status, po.jobNumber, po.selfCheck]).toEqual([
      'PO-000001',
      'DRAFT',
      job.number,
      null,
    ]);
    const glass = linesOf(po, 'glass');
    expect(glass.map((l) => l.panel?.panelId)).toEqual(['d1', 'p1']);
    expect(glass.every((l) => l.design?.designId === first(items).designId && !l.stale)).toBe(true);
    expect(glass.every((l) => Money.fromJSON(l.unitCost).cents > 0n)).toBe(true);
    expect(linesOf(po, 'hardware').length).toBeGreaterThan(0);
    const sum = po.lines.reduce(
      (s, l) => s.add(Money.fromJSON(l.unitCost).mulFrac(BigInt(l.qty), 1n)),
      Money.zero(),
    );
    expect(po.total).toEqual(sum.toJSON());
  });

  it('no accepted quote: every job item becomes lines (ad-hoc job)', async () => {
    const { job, items } = await seedJob(ctx.api, ctx.db.prisma, [DESIGN_BODY, null]);
    const po = await createPo(job.id, { supplierId: await ctx.supplier('Prairie') });
    expect(po.lines.map((l) => [l.kind, l.jobItemId])).toEqual([
      ['glass', first(items).id],
      ['other', items[1]?.id],
    ]);
  });

  it('a hardware-only supplier with kinds ["hardware"] gets no glass lines', async () => {
    const { job } = await seedJob(ctx.api, ctx.db.prisma, [SHOWER_BODY]);
    const po = await createPo(job.id, {
      supplierId: await ctx.supplier('Northline'),
      kinds: ['hardware'],
    });
    expect(linesOf(po, 'glass')).toEqual([]);
    expect(po.lines.every((l) => l.kind === 'hardware' && l.sku !== null)).toBe(true);
  });

  it('editing a line or the header after the self-check clears it (Review Focus 1)', async () => {
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    const po = await createPo(job.id, { supplierId: await ctx.supplier('Prairie') });
    const checked = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}/self-check`, {
      version: po.version,
      ...TICKED,
    });
    expect(checked.selfCheck).toEqual(TICKED);
    const line = first(checked.lines);
    const edited = await ctx.api.put<PurchaseOrder>(`/api/po-lines/${line.id}`, {
      version: checked.version,
      kind: line.kind,
      description: line.description,
      qty: 2,
      unitCost: line.unitCost,
      jobItemId: line.jobItemId,
    });
    expect([edited.selfCheck, first(edited.lines).qty]).toEqual([null, 2]);
    const again = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}/self-check`, {
      version: edited.version,
      ...TICKED,
    });
    const header = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}`, {
      version: again.version,
      expectedAt: '2026-12-31',
      notes: 'Deliver to the shop',
    });
    expect([header.selfCheck, header.expectedAt]).toEqual([null, '2026-12-31']);
  });

  it('a stale PO version is 409 CONFLICT and the line is not added', async () => {
    const supplierId = await ctx.supplier('Prairie');
    const po = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', { supplierId });
    const line = {
      kind: 'other',
      description: 'Setting blocks',
      qty: 4,
      unitCost: { cents: '125' },
    };
    const added = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/lines`, {
      version: po.version,
      ...line,
    });
    const stale = await ctx.api.raw('POST', `/api/purchase-orders/${po.id}/lines`, {
      version: po.version,
      ...line,
    });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    expect((await ctx.api.get<PurchaseOrder>(`/api/purchase-orders/${po.id}`)).lines).toHaveLength(
      1,
    );
    expect([added.jobId, added.total]).toEqual([null, { cents: '500' }]);
  });

  it('a line naming another job’s item is 400; a sent PO is 409 PO_LOCKED', async () => {
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    const other = await seedJob(ctx.api, ctx.db.prisma);
    const po = await createPo(job.id, { supplierId: await ctx.supplier('Prairie'), from: 'empty' });
    const line = { kind: 'other', description: 'x', qty: 1, unitCost: { cents: '0' } };
    const wrong = await ctx.api.raw('POST', `/api/purchase-orders/${po.id}/lines`, {
      version: po.version,
      ...line,
      jobItemId: first(other.items).id,
    });
    expect([wrong.statusCode, codeOf(wrong)]).toEqual([400, 'VALIDATION_FAILED']);
    await ctx.db.prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'SENT' } });
    const locked = await ctx.api.raw('POST', `/api/purchase-orders/${po.id}/lines`, {
      version: po.version,
      ...line,
    });
    expect([locked.statusCode, codeOf(locked)]).toEqual([409, 'PO_LOCKED']);
  });
});
