import type { PoSendResult, PurchaseOrder } from '@openglazier/contracts';
import { DESIGN_MODULES, TEMPLATE_20x30 } from '@openglazier/core/design-modules';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { overduePurchaseOrders } from './index.js';
import {
  codeOf,
  DESIGN_BODY,
  first,
  seedJob,
  TICKED,
  procurementApp,
} from './procurement.test-support.js';

const ctx = procurementApp();
beforeAll(ctx.start);
afterAll(ctx.stop);
const IN = 8128;

async function draft(bodies: readonly (object | null)[] = [DESIGN_BODY]) {
  const { job, items } = await seedJob(ctx.api, ctx.db.prisma, bodies);
  const po = await ctx.api.post<PurchaseOrder>(`/api/jobs/${job.id}/purchase-orders`, {
    supplierId: await ctx.supplier('Prairie'),
  });
  return { job, items, po };
}
const tick = (po: PurchaseOrder) =>
  ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}/self-check`, {
    version: po.version,
    ...TICKED,
  });
const send = (po: PurchaseOrder) =>
  ctx.api.raw('POST', `/api/purchase-orders/${po.id}/send`, { version: po.version });
const written = async (po: PurchaseOrder, jobId: string) => ({
  audit: (
    await ctx.db.prisma.auditLog.findMany({
      where: { entityId: po.id },
      orderBy: { createdAt: 'asc' },
    })
  ).map((a) => a.action),
  diary: (
    await ctx.db.prisma.diaryEntry.findMany({
      where: { jobId, body: { startsWith: 'PO ' } },
      orderBy: { createdAt: 'asc' },
    })
  ).map((d) => d.body),
});

describe('send', () => {
  it('send without the self-check is 422 PO_SELF_CHECK_INCOMPLETE; empty is 422 PO_EMPTY (exit criterion)', async () => {
    const { po } = await draft();
    const res = await send(po);
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'PO_SELF_CHECK_INCOMPLETE']);
    const empty = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
      supplierId: po.supplierId,
    });
    const none = await send(await tick(empty));
    expect([none.statusCode, codeOf(none)]).toEqual([422, 'PO_EMPTY']);
  });

  it('a line whose design has an approximate width is 422 PO_APPROXIMATE_MEASURE at lines.0, even with every box ticked (exit criterion, Review Focus 2)', async () => {
    const approximate = {
      ...DESIGN_BODY,
      input: {
        ...TEMPLATE_20x30,
        measures: [{ id: 'w', label: 'Width', valueTicks: 20 * IN, accuracy: 'approximate' }],
      },
    };
    const { job, po } = await draft([approximate]);
    const res = await send(await tick(po));
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'PO_APPROXIMATE_MEASURE']);
    expect(res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      'lines.0',
    ]);
    expect(await written(po, job.id)).toEqual({ audit: [], diary: [] });
    expect((await ctx.api.get<PurchaseOrder>(`/api/purchase-orders/${po.id}`)).status).toBe(
      'DRAFT',
    );
  });

  it('a design with an error diagnostic is 422 DESIGN_HAS_ERRORS', async () => {
    const { items, po } = await draft();
    const designId = first(items).designId ?? '';
    const d = await ctx.db.prisma.design.findUniqueOrThrow({ where: { id: designId } });
    const result = d.result as { diagnostics: object[] };
    await ctx.db.prisma.design.update({
      where: { id: designId },
      data: {
        result: {
          ...result,
          diagnostics: [{ severity: 'error', code: 'X', message: 'x', target: {} }],
        },
      },
    });
    const res = await send(await tick(po));
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'DESIGN_HAS_ERRORS']);
  });

  it('a design edited after the line was added is 422 PO_LINE_STALE; refresh re-pins and send succeeds', async () => {
    const { items, po } = await draft();
    const designId = first(items).designId ?? '';
    const d = await ctx.api.get<{ version: number }>(`/api/designs/${designId}`);
    await ctx.api.put(`/api/designs/${designId}`, {
      version: d.version,
      input: { ...TEMPLATE_20x30, widthTicks: 21 * IN },
    });
    const ticked = await tick(po);
    expect(first(ticked.lines).stale).toBe(true);
    const res = await send(ticked);
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'PO_LINE_STALE']);
    const fresh = await ctx.api.post<PurchaseOrder>(
      `/api/po-lines/${first(ticked.lines).id}/refresh`,
      { version: ticked.version },
    );
    expect([first(fresh.lines).stale, first(fresh.lines).panel?.widthTicks]).toEqual([
      false,
      21 * IN,
    ]);
    expect(first(fresh.lines).description).toContain('21"');
    expect(fresh.selfCheck).toBeNull();
    expect((await send(await tick(fresh))).statusCode).toBe(200);
  });

  it('refresh keeps a hardware line on its own cut length when the SKU comes in several', async () => {
    const exit = first(
      DESIGN_MODULES.entrance.templates().filter((x) => x.id === 'door-2-sidelites-transom'),
    );
    const { po } = await draft([{ moduleId: 'entrance', name: 'Exit', input: exit.input }]);
    // SYNTHETIC exit template: U-channel for the two 29 3/4" sidelites and the 36" transom.
    const channels = po.lines.filter((l) => l.sku === 'GENERIC-U-CHANNEL');
    expect(channels.map((l) => l.description)).toEqual([
      expect.stringContaining('29 3/4"'),
      expect.stringContaining('36"'),
    ]);
    const long = channels[1]?.id ?? '';
    const fresh = await ctx.api.post<PurchaseOrder>(`/api/po-lines/${long}/refresh`, {
      version: po.version,
    });
    expect(fresh.lines.find((l) => l.id === long)?.description).toBe(channels[1]?.description);
  });

  it('refresh follows a SKU that comes in one length to its new length', async () => {
    const wall = first(
      DESIGN_MODULES['flat-glass']
        .templates()
        .filter((x) => x.id === 'glass-wall-120x96-j-channel'),
    );
    const { items, po } = await draft([
      { moduleId: 'flat-glass', name: 'Wall', input: wall.input },
    ]);
    const channel = po.lines.find((l) => l.sku === 'GENERIC-J-CHANNEL');
    const designId = first(items).designId ?? '';
    const d = await ctx.api.get<{ version: number; input: { wall: object } }>(
      `/api/designs/${designId}`,
    );
    // SYNTHETIC: the wall 6" narrower, so its one J-channel length shrinks.
    await ctx.api.put(`/api/designs/${designId}`, {
      version: d.version,
      input: {
        ...d.input,
        wall: { ...d.input.wall, width: { valueTicks: 114 * IN, accuracy: 'accurate' } },
      },
    });
    const fresh = await ctx.api.post<PurchaseOrder>(`/api/po-lines/${channel?.id ?? ''}/refresh`, {
      version: po.version,
    });
    const now = fresh.lines.find((l) => l.id === channel?.id);
    expect([now?.stale, now?.description.startsWith('GENERIC-J-CHANNEL × ')]).toEqual([
      false,
      true,
    ]);
    expect(now?.description).not.toBe(channel?.description);
  });

  it('send: SENT, diary, one audit row, mailto with the supplier email and the PO number', async () => {
    await ctx.db.prisma.supplier.updateMany({
      where: { name: { contains: 'Prairie' } },
      data: { emailOrders: 'orders@example.com' },
    });
    const { job, po } = await draft();
    const res = await send(await tick(po));
    const { po: sent, mailto } = res.json<PoSendResult>();
    expect([res.statusCode, sent.status, sent.sentAt === null]).toEqual([200, 'SENT', false]);
    expect(mailto).toMatch(new RegExp(`^mailto:orders@example\\.com\\?subject=${po.number}&body=`));
    expect(await written(po, job.id)).toEqual({
      audit: ['po.send'],
      diary: [`PO ${po.number} sent to SAMPLE – Prairie Glass Supply`],
    });
    const again = await send(sent);
    expect([again.statusCode, codeOf(again)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const other = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
      supplierId: await ctx.supplier('Northline'),
    });
    const line = { kind: 'other', description: 'Clips', qty: 1, unitCost: { cents: '100' } };
    const withLine = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${other.id}/lines`, {
      version: other.version,
      ...line,
    });
    expect((await send(await tick(withLine))).json<PoSendResult>().mailto).toBeNull();
  });

  it('acknowledge after send; cancel writes the diary and the audit; cancelling twice is 409', async () => {
    const { job, po } = await draft();
    const sent = (await send(await tick(po))).json<PoSendResult>().po;
    const ack = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/acknowledge`, {
      version: sent.version,
    });
    expect([ack.status, ack.acknowledgedAt === null]).toEqual(['ACKNOWLEDGED', false]);
    const cancelled = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/cancel`, {
      version: ack.version,
    });
    expect(cancelled.status).toBe('CANCELLED');
    const twice = await ctx.api.raw('POST', `/api/purchase-orders/${po.id}/cancel`, {
      version: cancelled.version,
    });
    expect([twice.statusCode, codeOf(twice)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    expect(await written(po, job.id)).toEqual({
      audit: ['po.send', 'po.cancel'],
      diary: [`PO ${po.number} sent to SAMPLE – Prairie Glass Supply`, `PO ${po.number} cancelled`],
    });
  });

  it('PDF (fake renderer) lists the lines and one drawing per glass line; DXF has one CUT outline per glass line', async () => {
    const { po } = await draft([DESIGN_BODY, DESIGN_BODY, null]);
    const pdf = await ctx.api.raw('GET', `/api/purchase-orders/${po.id}/pdf`);
    expect(pdf.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${po.number}.pdf"`,
      'cache-control': 'private, no-store',
    });
    for (const l of po.lines) expect(pdf.body).toContain(l.description.replaceAll('"', '&quot;'));
    expect(pdf.body.match(/<svg/g)).toHaveLength(2);
    expect(pdf.body).toContain('DRAFT');
    const dxf = await ctx.api.raw('GET', `/api/purchase-orders/${po.id}/dxf`);
    expect(dxf.headers).toMatchObject({
      'content-type': 'application/dxf',
      'content-disposition': `attachment; filename="${po.number}.dxf"`,
    });
    expect(dxf.body.match(/LWPOLYLINE\r?\n\s*8\r?\nCUT\r?\n/g)).toHaveLength(2);
    expect(dxf.body).toContain('L2 p1');
  });

  it('overdue: expected yesterday and SENT → overdue true and listed by GET /purchase-orders?overdue=true', async () => {
    const { po } = await draft();
    const sent = (await send(await tick(po))).json<PoSendResult>().po;
    const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const late = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}`, {
      version: sent.version,
      expectedAt: yesterday,
      notes: '',
    });
    expect(late.overdue).toBe(true);
    const list = await ctx.api.get<{ id: string }[]>('/api/purchase-orders?overdue=true');
    expect(list.map((x) => x.id)).toContain(po.id);

    const today = new Date().toISOString().slice(0, 10);
    expect((await overduePurchaseOrders(ctx.db.prisma, today)).map((x) => x.id)).toContain(po.id);
    expect((await overduePurchaseOrders(ctx.db.prisma, yesterday)).map((x) => x.id)).not.toContain(
      po.id,
    );
    await ctx.api.post(`/api/purchase-orders/${po.id}/receive`, {
      version: late.version,
      lines: late.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty })),
    });
    const received = await ctx.api.get<{ id: string }[]>(
      '/api/purchase-orders?overdue=true&status=RECEIVED',
    );
    expect(received.map((x) => x.id)).not.toContain(po.id);
  });
});
