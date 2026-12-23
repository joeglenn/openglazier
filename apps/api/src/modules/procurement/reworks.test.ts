import type { JobCosting, PurchaseOrder, Rework, ReworkList } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptQuote,
  autoStatus,
  codeOf,
  DESIGN_BODY,
  first,
  sentPo,
  TICKED,
  procurementApp,
} from './procurement.test-support.js';

const ctx = procurementApp();
beforeAll(ctx.start);
afterAll(ctx.stop);
const receiveAll = (po: PurchaseOrder, actual?: { cents: string }) =>
  ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/receive`, {
    version: po.version,
    lines: po.lines.map((l) => ({
      lineId: l.id,
      receivedQty: l.qty,
      ...(actual ? { actualUnitCost: actual } : {}),
    })),
  });
const rework = (lineId: string, body: object) =>
  ctx.api.raw('POST', `/api/po-lines/${lineId}/rework`, body);

describe('reworks', () => {
  it('rework of a received glass line → a draft PO with the same pinned panel, a rework row and a diary entry', async () => {
    const { job, po } = await sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'));
    const received = await receiveAll(po);
    const line = first(received.lines);
    const res = await rework(line.id, { fault: 'supplier', reason: 'Chipped edge', qty: 1 });
    const r = res.json<Rework>();
    expect([res.statusCode, r.fault, r.qty, r.poLineId]).toEqual([201, 'supplier', 1, line.id]);
    const copy = await ctx.api.get<PurchaseOrder>(
      `/api/purchase-orders/${r.replacementPoId ?? ''}`,
    );
    expect([copy.status, copy.supplierId, copy.jobId]).toEqual(['DRAFT', po.supplierId, job.id]);
    expect(first(copy.lines)).toMatchObject({
      kind: 'glass',
      qty: 1,
      panel: line.panel,
      design: line.design,
      description: `REWORK: ${line.description}`,
    });
    const diary = await ctx.db.prisma.diaryEntry.findMany({ where: { jobId: job.id } });
    expect(diary.map((d) => d.body)).toContain(
      `Rework of ${line.description} (fault: supplier): Chipped edge`,
    );
  });

  it('the job stays AWAITING_INSTALL while the rework PO is a draft; sending it → ORDERED (Review Focus 4)', async () => {
    const { job, po } = await sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'));
    const received = await receiveAll(po);
    expect(await autoStatus(ctx.db.prisma, job.id)).toBe('AWAITING_INSTALL');
    const r = (
      await rework(first(received.lines).id, { fault: 'me', reason: 'Mis-measured', qty: 1 })
    ).json<Rework>();
    expect(await autoStatus(ctx.db.prisma, job.id)).toBe('AWAITING_INSTALL');
    const copy = await ctx.api.get<PurchaseOrder>(
      `/api/purchase-orders/${r.replacementPoId ?? ''}`,
    );
    const ticked = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${copy.id}/self-check`, {
      version: copy.version,
      ...TICKED,
    });
    await ctx.api.post(`/api/purchase-orders/${copy.id}/send`, { version: ticked.version });
    expect(await autoStatus(ctx.db.prisma, job.id)).toBe('ORDERED');
  });

  it('a rework on a never-sent PO is 409 ILLEGAL_TRANSITION; more than the line’s qty is 400', async () => {
    const { po } = await sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'));
    const over = await rework(first(po.lines).id, { fault: 'me', reason: 'x', qty: 2 });
    expect([over.statusCode, codeOf(over)]).toEqual([400, 'VALIDATION_FAILED']);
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
    const res = await rework(first(withLine.lines).id, { fault: 'me', reason: 'x', qty: 1 });
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('GET /reworks counts by fault', async () => {
    const before = await ctx.api.get<ReworkList>('/api/reworks');
    const { po } = await sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'));
    const lineId = first(po.lines).id;
    for (const fault of ['site_condition', 'site_condition', 'supplier']) {
      expect((await rework(lineId, { fault, reason: 'Broken', qty: 1 })).statusCode).toBe(201);
    }
    const all = await ctx.api.get<ReworkList>('/api/reworks');
    expect(all.byFault).toEqual({
      supplier: before.byFault.supplier + 1,
      me: before.byFault.me,
      site_condition: before.byFault.site_condition + 2,
    });
    const site = await ctx.api.get<ReworkList>('/api/reworks?fault=site_condition');
    expect(site.reworks.every((r) => r.fault === 'site_condition')).toBe(true);
    expect(site.reworks).toHaveLength(before.byFault.site_condition + 2);
  });
});

describe('job costing', () => {
  it('costing: quoted sell and cost from the accepted option, ordered and actual from the sent and received lines', async () => {
    const { job, items, po } = await sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'), [
      DESIGN_BODY,
      DESIGN_BODY,
    ]);
    const quote = await acceptQuote(
      ctx.api,
      ctx.db.prisma,
      job.id,
      items.map((i) => i.id),
    );
    const totals = first(quote.revision.options).totals;
    const unit = BigInt(first(po.lines).unitCost.cents);
    // Nothing received yet: no actual cost, so no margin (not +100%).
    expect(await ctx.api.get<JobCosting>(`/api/jobs/${job.id}/costing`)).toMatchObject({
      actual: { cents: '0' },
      actualMarginBp: null,
    });
    // SYNTHETIC: one line received at an actual $50.00, the other still outstanding.
    await ctx.api.post(`/api/purchase-orders/${po.id}/receive`, {
      version: po.version,
      lines: [{ lineId: first(po.lines).id, receivedQty: 1, actualUnitCost: { cents: '5000' } }],
    });
    const c = await ctx.api.get<JobCosting>(`/api/jobs/${job.id}/costing`);
    expect(c).toEqual({
      quoted: { sell: totals.subtotal, cost: totals.cost },
      ordered: { cents: String(2n * unit) },
      actual: { cents: '5000' },
      // (sell − actual) / sell in basis points, half-up.
      actualMarginBp: String(
        ((BigInt(totals.subtotal.cents) - 5000n) * 10_000n * 2n + BigInt(totals.subtotal.cents)) /
          (2n * BigInt(totals.subtotal.cents)),
      ),
      labour: { minutes: 0, cost: { cents: '0' } },
    });
    const draftOnly = await ctx.api.post<{ id: string }>(`/api/jobs/${job.id}/purchase-orders`, {
      supplierId: po.supplierId,
    });
    expect(draftOnly.id).not.toBe(po.id);
    expect((await ctx.api.get<JobCosting>(`/api/jobs/${job.id}/costing`)).ordered).toEqual(
      c.ordered,
    );
    const missing = await ctx.api.raw('GET', `/api/jobs/${po.id}/costing`);
    expect(missing.statusCode).toBe(404);
  });

  it('no accepted quote: quoted and margin are null', async () => {
    const { job } = await sentPo(ctx.api, ctx.db.prisma, await ctx.supplier('Prairie'));
    expect(await ctx.api.get<JobCosting>(`/api/jobs/${job.id}/costing`)).toMatchObject({
      quoted: null,
      actual: { cents: '0' },
      actualMarginBp: null,
    });
  });
});
