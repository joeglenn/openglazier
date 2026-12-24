import {
  PoLineInputSchema,
  PoLineWriteSchema,
  PoReceiveSchema,
  PurchaseOrderCreateSchema,
  PurchaseOrderSchema,
  PurchaseOrderSummarySchema,
  PurchaseOrderUpdateSchema,
  ReworkInputSchema,
  SelfCheckSchema,
  SelfCheckWriteSchema,
  VersionSchema,
  type PoStatus,
  type PurchaseOrder,
  type PurchaseOrderSummary,
  type ReworkFault,
} from '@openglazier/contracts';
import type { DesignResult, Panel } from '@openglazier/core/design-engine';
import { Money } from '@openglazier/core/units';
import { marginBp, poLinesFromDesign, quoteOptionTotals } from '@openglazier/pricing';
import { writeDxf } from '@openglazier/render';
import { http, HttpResponse, type HttpHandler } from 'msw';
import type { z } from 'zod';
import { loadCatalog, saveCatalog, savedCatalog } from './catalog-db.js';
import { problem } from './catalog-handlers.js';
import { created, notFound, now, parseBody, stale, withWork } from './crm-handlers.js';
import { loadDb } from './db.js';
import { designById, toBook } from './design-handlers.js';
import { labourMinutes, type StoredPo, type StoredPoLine, type WorkDb } from './work-db.js';

/**
 * Stateful MSW mock of docs/contracts/procurement.md v1. Lines come from the real
 * `poLinesFromDesign` with the supplier's active book. Mock-only: the PDF answers 503; the DXF is
 * the real `writeDxf` of the pinned panels; overdue uses the company timezone's date.
 */

/** Today as `YYYY-MM-DD` in the company timezone, as the api compares due and expected dates. */
export const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: loadDb().company.timezone }).format(new Date());

const money = (m: Money) => ({ cents: m.cents.toString() });
const sum = (xs: readonly Money[]) => xs.reduce((a, b) => a.add(b), Money.zero());
const times = (m: { cents: string }, qty: number) => Money.fromJSON(m).mulFrac(BigInt(qty), 1n);
const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const illegal = (p: StoredPo, ev: string) =>
  problem(409, 'ILLEGAL_TRANSITION', `A ${p.status.toLowerCase()} purchase order cannot ${ev}.`);
const lockedPo = () =>
  problem(409, 'PO_LOCKED', 'A sent purchase order cannot change its lines or supplier.');

const supplierOf = (id: string) => savedCatalog().suppliers.find((s) => s.id === id);
const lineStale = (l: Pick<StoredPoLine, 'design'>) =>
  l.design !== null && designById(l.design.designId)?.resultHash !== l.design.resultHash;
const OPEN: readonly PoStatus[] = ['SENT', 'ACKNOWLEDGED', 'PARTIAL'];
const overdue = (p: StoredPo) =>
  OPEN.includes(p.status) && p.expectedAt !== null && p.expectedAt < today();

/** Parsed, so the mock-only `cut` drops as the api's response schema would. */
export function poView(db: WorkDb, p: StoredPo): PurchaseOrder {
  const s = supplierOf(p.supplierId);
  return PurchaseOrderSchema.parse({
    ...p,
    jobNumber: db.jobs.find((j) => j.id === p.jobId)?.number ?? null,
    supplierName: s?.name ?? '',
    supplierEmail: s?.emailOrders ?? null,
    overdue: overdue(p),
    lines: p.lines.map((l) => ({ ...l, stale: lineStale(l) })),
    total: money(sum(p.lines.map((l) => times(l.unitCost, l.qty)))),
  });
}
export const poSummary = (db: WorkDb, p: StoredPo): PurchaseOrderSummary =>
  PurchaseOrderSummarySchema.parse(poView(db, p));

/** One line per glass panel and hardware SKU of each item's design; a plain item is one `other` line. */
function linesFor(
  db: WorkDb,
  jobId: string,
  supplierId: string,
  kinds: readonly ('glass' | 'hardware' | 'other')[],
): StoredPoLine[] {
  const accepted = db.quotes.find((q) => q.jobId === jobId && q.status === 'ACCEPTED');
  const option = accepted?.revisions
    .flatMap((r) => r.options)
    .find((o) => o.id === accepted.acceptance?.optionId);
  const wanted = option
    ? option.lines.flatMap((l) => (l.jobItemId === null ? [] : [{ id: l.jobItemId, qty: l.qty }]))
    : db.items.filter((i) => i.jobId === jobId).map((i) => ({ id: i.id, qty: i.qty }));
  const dto = savedCatalog().books.find(
    (b) => b.supplierId === supplierId && b.status === 'active',
  );
  const book = dto ? toBook(dto) : { id: supplierId, supplierId, version: 1, lines: [] };
  const base = { version: 0, receivedQty: 0, actualUnitCost: null };
  return wanted.flatMap(({ id, qty }): StoredPoLine[] => {
    const item = db.items.find((i) => i.id === id);
    if (!item) return [];
    const design = item.designId === null ? undefined : designById(item.designId);
    if (!design)
      return [
        {
          ...base,
          id: crypto.randomUUID(),
          kind: 'other' as const,
          description: item.description,
          qty,
          unitCost: { cents: '0' },
          jobItemId: item.id,
          sku: null,
          lengthTicks: null,
          panel: null,
          design: null,
          cut: null,
        },
      ];
    const glassOrHardware = kinds.filter((k) => k !== 'other');
    return poLinesFromDesign(design.result as unknown as DesignResult, book, {
      kinds: glassOrHardware,
      itemQty: qty,
      units: loadDb().company.units,
    }).map((d) => ({
      ...base,
      id: crypto.randomUUID(),
      kind: d.kind,
      description: d.description,
      qty: d.qty,
      unitCost: money(d.unitCost),
      jobItemId: item.id,
      sku: d.sku,
      lengthTicks: d.lengthTicks,
      panel: d.panel && pinOf(d.panel),
      design: { designId: design.id, resultHash: design.resultHash },
      cut: d.panel,
    }));
  });
}
const pinOf = (p: Panel) => ({
  panelId: p.id,
  widthTicks: p.cutSize.widthTicks,
  heightTicks: p.cutSize.heightTicks,
  glassKey: `${p.glass.type}|${String(p.glass.thicknessTicks)}`,
});

function newPo(db: WorkDb, supplierId: string, jobId: string | null): StoredPo {
  db.seq.po += 1;
  const p: StoredPo = {
    id: crypto.randomUUID(),
    version: 0,
    number: `PO-${String(db.seq.po).padStart(6, '0')}`,
    jobId,
    supplierId,
    status: 'DRAFT',
    selfCheck: null,
    expectedAt: null,
    sentAt: null,
    acknowledgedAt: null,
    receivedAt: null,
    notes: '',
    lines: [],
  };
  db.pos.push(p);
  return p;
}

export function diary(db: WorkDb, jobId: string | null, body: string) {
  if (jobId === null) return;
  db.diary.push({
    id: crypto.randomUUID(),
    jobId,
    kind: 'system',
    body,
    pinned: false,
    tags: [],
    createdAt: now(),
    attachments: [],
  });
}

interface Found {
  p: StoredPo;
  line?: StoredPoLine;
}
const byPo = (db: WorkDb, id: string): Found | undefined => {
  const p = db.pos.find((x) => x.id === id);
  return p && { p };
};
const byLine = (db: WorkDb, id: string): Found | undefined => {
  for (const p of db.pos) {
    const line = p.lines.find((l) => l.id === id);
    if (line) return { p, line };
  }
  return undefined;
};

/**
 * PO writes, in the api's order: body (400), 404, version (409 CONFLICT), then draft-only (409
 * PO_LOCKED). A write that answers nothing bumps the version and, unless `keepCheck`, clears the
 * self-check (Review Focus 1).
 */
function poWrite<S extends z.ZodObject<{ version: z.ZodInt }>>(
  schema: S,
  find: (db: WorkDb, id: string) => Found | undefined,
  fn: (db: WorkDb, f: Found, body: z.output<S>, request: Request) => Response | undefined,
  { draftOnly = true, keepCheck = false } = {},
) {
  return withWork(async ({ db, request, id }) => {
    const raw: unknown =
      request.method === 'DELETE'
        ? { version: Number(new URL(request.url).searchParams.get('version') ?? 'missing') }
        : await request.json().catch(() => undefined);
    const b = schema.safeParse(raw);
    if (!b.success) {
      const [i] = b.error.issues;
      return invalid(i?.path.map(String).join('.') ?? '', i?.message ?? 'Invalid');
    }
    const f = find(db, id);
    if (!f) return notFound('Purchase order');
    if (f.p.version !== b.data.version) return stale('purchase order');
    if (draftOnly && f.p.status !== 'DRAFT') return lockedPo();
    const res = fn(db, f, b.data, request);
    if (res) return res;
    f.p.version += 1;
    if (!keepCheck && f.p.status === 'DRAFT') f.p.selfCheck = null;
    return HttpResponse.json(poView(db, f.p), { status: request.method === 'POST' ? 201 : 200 });
  });
}
const ok = (db: WorkDb, p: StoredPo) => HttpResponse.json(poView(db, p));

/** `next[status]`: PO_FLOW for the events the mock moves by hand. */
const CAN: Record<'acknowledge' | 'receive' | 'cancel', readonly PoStatus[]> = {
  acknowledge: ['SENT', 'ACKNOWLEDGED'],
  receive: OPEN,
  cancel: ['DRAFT', 'SENT', 'ACKNOWLEDGED'],
};

function jobItemCheck(db: WorkDb, p: StoredPo, jobItemId: string | null) {
  if (jobItemId === null) return undefined;
  const ofJob = db.items.some((i) => i.id === jobItemId && i.jobId === p.jobId);
  return ofJob ? undefined : invalid('jobItemId', 'Not an item of this purchase order’s job');
}

/** As the api: a line's `sku` must be a catalogue hardware SKU, on a hardware line. */
function skuCheck({ kind, sku }: { kind: string; sku?: string | null | undefined }) {
  if (sku === undefined || sku === null) return undefined;
  return kind === 'hardware' && savedCatalog().hardware.some((h) => h.sku === sku)
    ? undefined
    : invalid('sku', 'Choose a hardware SKU from the catalogue');
}

/** As the api's `stockMoves` + `addToStock`: the change in received qty of each-counted hardware lines. */
function addToStock(lines: readonly StoredPoLine[], next: ReadonlyMap<string, number>) {
  const catalog = loadCatalog();
  for (const l of lines) {
    const delta = (next.get(l.id) ?? l.receivedQty) - l.receivedQty;
    const item = catalog.hardware.find((h) => h.sku === l.sku);
    if (l.kind !== 'hardware' || l.lengthTicks !== null || delta === 0 || !item) continue;
    item.onHand += delta;
    item.version += 1;
  }
  saveCatalog(catalog);
}

function sendChecks(p: StoredPo): Response | undefined {
  if (p.status !== 'DRAFT') return illegal(p, 'send');
  if (p.lines.length === 0) return problem(422, 'PO_EMPTY', 'Add a line before sending.');
  const c = p.selfCheck;
  if (!c?.drawingsConfirmed || !c.noApproximateMeasures || !c.quantitiesChecked)
    return problem(422, 'PO_SELF_CHECK_INCOMPLETE', 'Tick every self-check box before sending.');
  if (p.lines.some(lineStale))
    return problem(422, 'PO_LINE_STALE', 'A design changed since its line was added. Refresh it.');
  const diagnostics = (l: StoredPoLine) =>
    l.design === null ? [] : (designById(l.design.designId)?.result.diagnostics ?? []);
  if (p.lines.some((l) => diagnostics(l).some((d) => d.severity === 'error')))
    return problem(422, 'DESIGN_HAS_ERRORS', 'A design on this purchase order has errors.');
  const approximate = p.lines.flatMap((l, i) =>
    diagnostics(l).some((d) => d.code === 'MEASURE_APPROXIMATE')
      ? [{ path: `lines.${String(i)}`, message: 'Re-measure before ordering', code: 'custom' }]
      : [],
  );
  if (approximate.length > 0)
    return problem(
      422,
      'PO_APPROXIMATE_MEASURE',
      'A line comes from an approximate measure. Re-measure before ordering.',
      approximate,
    );
  return undefined;
}

export const procurementHandlers: HttpHandler[] = [
  http.get(
    '/api/purchase-orders',
    withWork(({ db, request }) => {
      const q = new URL(request.url).searchParams;
      const rows = db.pos
        .filter((p) => !q.get('status') || p.status === q.get('status'))
        .filter((p) => !q.get('supplierId') || p.supplierId === q.get('supplierId'))
        .filter((p) => !q.get('jobId') || p.jobId === q.get('jobId'))
        .filter((p) => q.get('overdue') !== 'true' || overdue(p))
        .map((p) => poSummary(db, p));
      return HttpResponse.json(rows.toReversed());
    }),
  ),
  http.post(
    '/api/jobs/:id/purchase-orders',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, PurchaseOrderCreateSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      if (!supplierOf(b.data.supplierId)) return notFound('Supplier');
      const p = newPo(db, b.data.supplierId, id);
      if (b.data.from === 'job') p.lines = linesFor(db, id, b.data.supplierId, b.data.kinds);
      return created(poView(db, p));
    }),
  ),
  http.post(
    '/api/purchase-orders',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, PurchaseOrderCreateSchema.pick({ supplierId: true }));
      if (!b.ok) return b.res;
      if (!supplierOf(b.data.supplierId)) return notFound('Supplier');
      return created(poView(db, newPo(db, b.data.supplierId, null)));
    }),
  ),
  http.get(
    '/api/purchase-orders/:id',
    withWork(({ db, id }) => {
      const p = db.pos.find((x) => x.id === id);
      return p ? ok(db, p) : notFound('Purchase order');
    }),
  ),
  http.put(
    '/api/purchase-orders/:id',
    poWrite(
      PurchaseOrderUpdateSchema,
      byPo,
      (_db, { p }, b) => {
        p.expectedAt = b.expectedAt;
        p.notes = b.notes;
        return undefined;
      },
      { draftOnly: false },
    ),
  ),
  http.post(
    '/api/purchase-orders/:id/lines',
    poWrite(PoLineWriteSchema, byPo, (db, { p }, b) => {
      const bad = jobItemCheck(db, p, b.jobItemId) ?? skuCheck(b);
      if (bad) return bad;
      p.lines.push({
        ...PoLineInputSchema.parse(b),
        id: crypto.randomUUID(),
        version: 0,
        receivedQty: 0,
        actualUnitCost: null,
        sku: b.sku ?? null,
        lengthTicks: null,
        panel: null,
        design: null,
        cut: null,
      });
      return undefined;
    }),
  ),
  http.put(
    '/api/po-lines/:id',
    poWrite(PoLineWriteSchema, byLine, (db, { p, line }, b) => {
      const bad = jobItemCheck(db, p, b.jobItemId) ?? skuCheck(b);
      if (bad) return bad;
      // An omitted `sku` keeps the line's (a design line's pinned SKU survives an edit).
      if (line) Object.assign(line, PoLineInputSchema.parse(b), { version: line.version + 1 });
      return undefined;
    }),
  ),
  http.delete(
    '/api/po-lines/:id',
    poWrite(VersionSchema, byLine, (_db, { p, line }) => {
      p.lines = p.lines.filter((l) => l !== line);
      return undefined;
    }),
  ),
  http.post(
    '/api/po-lines/:id/refresh',
    poWrite(VersionSchema, byLine, (db, { p, line }) => {
      if (!line?.design || p.jobId === null) return undefined;
      const ofDesign = linesFor(db, p.jobId, p.supplierId, [line.kind]).filter(
        (l) => l.design?.designId === line.design?.designId,
      );
      const sameSku = ofDesign.filter((l) => !line.panel && l.sku === line.sku);
      // As the api: same SKU and cut length, or the SKU's only length.
      const fresh = line.panel
        ? ofDesign.find((l) => l.panel?.panelId === line.panel?.panelId)
        : (sameSku.find((l) => l.lengthTicks === line.lengthTicks) ??
          (sameSku.length === 1 ? sameSku[0] : undefined));
      if (fresh) {
        const { description, unitCost, sku, lengthTicks, panel, design, cut } = fresh;
        Object.assign(line, { description, unitCost, sku, lengthTicks, panel, design, cut });
        line.version += 1;
      } else {
        const d = designById(line.design.designId);
        if (d) line.design = { designId: d.id, resultHash: d.resultHash };
      }
      return undefined;
    }),
  ),
  http.put(
    '/api/purchase-orders/:id/self-check',
    poWrite(
      SelfCheckWriteSchema,
      byPo,
      (_db, { p }, b) => {
        p.selfCheck = SelfCheckSchema.parse(b);
        return undefined;
      },
      { keepCheck: true },
    ),
  ),
  http.post(
    '/api/purchase-orders/:id/send',
    poWrite(
      VersionSchema,
      byPo,
      (db, { p }) => {
        const refused = sendChecks(p);
        if (refused) return refused;
        p.status = 'SENT';
        p.sentAt = now();
        p.version += 1;
        const s = supplierOf(p.supplierId);
        diary(db, p.jobId, `PO ${p.number} sent to ${s?.name ?? 'the supplier'}`);
        const body = `Please find purchase order ${p.number} attached.`;
        const mailto = s?.emailOrders
          ? `mailto:${s.emailOrders}?subject=${encodeURIComponent(p.number)}&body=${encodeURIComponent(body)}`
          : null;
        return HttpResponse.json({ po: poView(db, p), mailto });
      },
      { draftOnly: false },
    ),
  ),
  http.post(
    '/api/purchase-orders/:id/acknowledge',
    poWrite(
      VersionSchema,
      byPo,
      (_db, { p }) => {
        if (!CAN.acknowledge.includes(p.status)) return illegal(p, 'acknowledge');
        p.status = 'ACKNOWLEDGED';
        p.acknowledgedAt ??= now();
        return undefined;
      },
      { draftOnly: false },
    ),
  ),
  http.post(
    '/api/purchase-orders/:id/receive',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, PoReceiveSchema);
      if (!b.ok) return b.res;
      const p = db.pos.find((x) => x.id === id);
      if (!p) return notFound('Purchase order');
      const rows = b.data.lines.map((r) => ({ r, line: p.lines.find((l) => l.id === r.lineId) }));
      const foreign = rows.findIndex((x) => !x.line);
      if (foreign >= 0) return invalid(`lines.${String(foreign)}.lineId`, 'Not a line of this PO');
      // Absolute quantities: the same receive again (a double-click, a second tab) changes nothing.
      const same = rows.every(
        ({ r, line }) =>
          line?.receivedQty === r.receivedQty &&
          (r.actualUnitCost === undefined || line.actualUnitCost?.cents === r.actualUnitCost.cents),
      );
      if (same && p.status !== 'DRAFT' && p.status !== 'CANCELLED') return ok(db, p);
      if (p.version !== b.data.version) return stale('purchase order');
      if (!CAN.receive.includes(p.status)) return illegal(p, 'receive');
      const over = rows.findIndex(({ r, line }) => r.receivedQty > (line?.qty ?? 0));
      if (over >= 0)
        return problem(422, 'OVER_RECEIVED', 'More received than ordered.', [
          {
            path: `lines.${String(over)}.receivedQty`,
            message: 'Above the ordered qty',
            code: 'custom',
          },
        ]);
      addToStock(p.lines, new Map(rows.map(({ r }) => [r.lineId, r.receivedQty])));
      for (const { r, line } of rows) {
        if (!line) continue;
        line.receivedQty = r.receivedQty;
        if (r.actualUnitCost) line.actualUnitCost = r.actualUnitCost;
      }
      p.acknowledgedAt ??= now();
      p.version += 1;
      if (p.lines.every((l) => l.receivedQty === l.qty)) {
        p.status = 'RECEIVED';
        p.receivedAt = now();
        diary(db, p.jobId, `PO ${p.number}: all lines received`);
      } else p.status = 'PARTIAL';
      return ok(db, p);
    }),
  ),
  http.post(
    '/api/purchase-orders/:id/cancel',
    poWrite(
      VersionSchema,
      byPo,
      (db, { p }) => {
        if (!CAN.cancel.includes(p.status)) return illegal(p, 'cancel');
        p.status = 'CANCELLED';
        diary(db, p.jobId, `PO ${p.number} cancelled`);
        return undefined;
      },
      { draftOnly: false },
    ),
  ),
  http.get(
    '/api/purchase-orders/:id/pdf',
    withWork(() =>
      problem(503, 'EXTERNAL_SERVICE_ERROR', 'The mock api renders no PDF; run the real api.'),
    ),
  ),
  http.get(
    '/api/purchase-orders/:id/dxf',
    withWork(({ db, id }) => {
      const p = db.pos.find((x) => x.id === id);
      if (!p) return notFound('Purchase order');
      const panels = p.lines.flatMap((l) => (l.kind === 'glass' && l.cut ? [l.cut as Panel] : []));
      return new HttpResponse(writeDxf(panels, { includeCutouts: true }), {
        headers: {
          'content-type': 'application/dxf',
          'content-disposition': `attachment; filename="${p.number}.dxf"`,
        },
      });
    }),
  ),
  http.post(
    '/api/po-lines/:id/rework',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, ReworkInputSchema);
      if (!b.ok) return b.res;
      const f = byLine(db, id);
      if (!f?.line) return notFound('Purchase order line');
      if (f.p.status === 'DRAFT' || f.p.status === 'CANCELLED') return illegal(f.p, 'rework');
      const replacement = newPo(db, f.p.supplierId, f.p.jobId);
      replacement.lines = [
        {
          ...f.line,
          id: crypto.randomUUID(),
          version: 0,
          qty: b.data.qty,
          description: `REWORK: ${f.line.description}`,
          receivedQty: 0,
          actualUnitCost: null,
        },
      ];
      const rework = {
        id: crypto.randomUUID(),
        poLineId: f.line.id,
        ...b.data,
        replacementPoId: replacement.id,
        createdAt: now(),
      };
      db.reworks.push(rework);
      diary(
        db,
        f.p.jobId,
        `Rework of ${f.line.description} (fault: ${b.data.fault}): ${b.data.reason}`,
      );
      return created(rework);
    }),
  ),
  http.get(
    '/api/reworks',
    withWork(({ db, request }) => {
      const fault = new URL(request.url).searchParams.get('fault');
      const byFault: Record<ReworkFault, number> = { supplier: 0, me: 0, site_condition: 0 };
      for (const r of db.reworks) byFault[r.fault] += 1;
      return HttpResponse.json({
        reworks: db.reworks.filter((r) => fault === null || r.fault === fault),
        byFault,
      });
    }),
  ),
  http.get(
    '/api/jobs/:id/costing',
    withWork(({ db, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const accepted = db.quotes.find((q) => q.jobId === id && q.status === 'ACCEPTED');
      const option = accepted?.revisions
        .flatMap((r) => r.options)
        .find((o) => o.id === accepted.acceptance?.optionId);
      const t =
        option &&
        quoteOptionTotals(
          option.lines.map((l) => ({
            qty: l.qty,
            unitPrice: Money.fromJSON(l.unitPrice),
            cost: Money.fromJSON(l.cost),
            taxCodes: [],
          })),
          0n,
        );
      const lines = db.pos
        .filter((p) => p.jobId === id && p.status !== 'DRAFT' && p.status !== 'CANCELLED')
        .flatMap((p) => p.lines);
      const ordered = sum(lines.map((l) => times(l.unitCost, l.qty)));
      const actual = sum(lines.map((l) => times(l.actualUnitCost ?? l.unitCost, l.receivedQty)));
      const minutes = labourMinutes(db, id);
      const labour = Money.fromJSON(db.settings.labourRatePerHour).mulFrac(BigInt(minutes), 60n);
      return HttpResponse.json({
        quoted: t ? { sell: money(t.subtotal), cost: money(t.cost) } : null,
        ordered: money(ordered),
        actual: money(actual),
        actualMarginBp:
          t && (lines.some((l) => l.receivedQty > 0) || minutes > 0)
            ? marginBp(actual.add(labour), t.subtotal).toString()
            : null,
        labour: { minutes, cost: money(labour) },
      });
    }),
  ),
];
