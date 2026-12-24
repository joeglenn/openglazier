import type {
  PoLineWrite,
  PoReceive,
  PoSendResult,
  PoStatus,
  PurchaseOrder,
  PurchaseOrderCreate,
  PurchaseOrderSummary,
  PurchaseOrderUpdate,
  SelfCheck,
  SelfCheckWrite,
} from '@openglazier/contracts';
import type { CutoutDef } from '@openglazier/core/geometry';
import type { UnitSystem } from '@openglazier/core/units';
import { purchaseOrderHtml } from '@openglazier/documents';
import { poLinesFromDesign, type PriceBook } from '@openglazier/pricing';
import { Prisma, type PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../../shared/audit.js';
import type { CpuPool } from '../../../shared/cpu/cpu-pool.js';
import type { Tx } from '../../../shared/db/prisma.js';
import { transition } from '../../../shared/domain/state-machine.js';
import { NotFoundError, fieldError } from '../../../shared/errors.js';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { companyToday } from '../../../shared/today.js';
import { next } from '../../account/numbering.js';
import type { DesignService } from '../../design/index.js';
import { addEntry } from '../../diary/index.js';
import { acceptedOption } from '../../sales/application/accepted.js';
import { companyBranding } from '../../sales/application/links.js';
import {
  ApproximateMeasureError,
  designHasErrors,
  lineStale,
  ORDERED_STATUSES,
  overReceived,
  PO_FLOW,
  poEmpty,
  PoLockedError,
  selfCheckComplete,
  selfCheckIncomplete,
  stalePo,
  stockMoves,
} from '../domain/purchase-order.js';
import {
  guard,
  loadPo,
  lockPo,
  overdueWhere,
  PO_INCLUDE,
  pinnedPanel,
  toPo,
  toSummary,
  type PoRow,
} from '../infrastructure/po.repo.js';
import { addToStock } from './stock.js';

export interface PurchaseOrderDeps {
  readonly prisma: PrismaClient;
  readonly designs: Pick<DesignService, 'get'>;
  readonly activeBooks: () => Promise<readonly PriceBook[]>;
  /**
   * The cutout outlines PO drawings cut: the generic ones plus the owner's hardware profile's.
   * shortcut: today's profile, not each design's pinned one; same ids keep the same outline.
   */
  readonly cutouts: () => Promise<ReadonlyMap<string, CutoutDef>>;
  readonly units: () => Promise<UnitSystem>;
  readonly clock: () => Date;
  readonly cpu: CpuPool;
  readonly storage: ObjectStorage;
  readonly pdf: PdfRenderer;
}

export interface PoListFilter {
  readonly status?: PoStatus | undefined;
  readonly supplierId?: string | undefined;
  readonly jobId?: string | undefined;
  readonly overdue?: boolean | undefined;
}

export interface PurchaseOrderService {
  createFromJob(jobId: string, body: PurchaseOrderCreate, actorId: string): Promise<PurchaseOrder>;
  createEmpty(supplierId: string, actorId: string): Promise<PurchaseOrder>;
  get(id: string): Promise<PurchaseOrder>;
  list(f: PoListFilter): Promise<PurchaseOrderSummary[]>;
  update(id: string, body: PurchaseOrderUpdate): Promise<PurchaseOrder>;
  addLine(poId: string, body: PoLineWrite): Promise<PurchaseOrder>;
  updateLine(lineId: string, body: PoLineWrite): Promise<PurchaseOrder>;
  removeLine(lineId: string, version: number): Promise<PurchaseOrder>;
  refreshLine(lineId: string, version: number): Promise<PurchaseOrder>;
  setSelfCheck(id: string, body: SelfCheckWrite): Promise<PurchaseOrder>;
  send(id: string, version: number, actor: Actor): Promise<PoSendResult>;
  acknowledge(id: string, version: number): Promise<PurchaseOrder>;
  receive(id: string, body: PoReceive, actor: Actor): Promise<PurchaseOrder>;
  cancel(id: string, version: number, actor: Actor): Promise<PurchaseOrder>;
  pdf(id: string): Promise<{ bytes: Uint8Array; filename: string }>;
  dxf(id: string): Promise<{ text: string; filename: string }>;
}

type LineData = Omit<Prisma.PoLineUncheckedCreateInput, 'poId'>;

const json = (v: unknown) => v as Prisma.InputJsonValue;

const mailtoOf = (po: PurchaseOrder): string | null =>
  po.supplierEmail === null
    ? null
    : `mailto:${po.supplierEmail}?subject=${encodeURIComponent(po.number)}&body=${encodeURIComponent(
        `Please supply purchase order ${po.number}. The PDF and the DXF are attached.`,
      )}`;
const noBook = (supplierId: string): PriceBook => ({ id: '', supplierId, version: 0, lines: [] });

/** shortcut: one query per call and every line loaded for totals; page when lists get long. */
export async function listPurchaseOrders(
  db: Tx,
  { status, supplierId, jobId, overdue }: PoListFilter,
  today: string,
): Promise<PurchaseOrderSummary[]> {
  const rows = await db.purchaseOrder.findMany({
    where: {
      AND: [
        overdue ? overdueWhere(today) : {},
        {
          ...(status ? { status } : {}),
          ...(supplierId ? { supplierId } : {}),
          ...(jobId ? { jobId } : {}),
        },
      ],
    },
    include: PO_INCLUDE,
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => toSummary(r, today));
}

export function createPurchaseOrderService(deps: PurchaseOrderDeps): PurchaseOrderService {
  const { prisma, clock } = deps;

  const view = async (id: string, db: Tx = prisma) =>
    toPo(await loadPo(db, id), await companyToday(db, clock()));

  async function bookOf(supplierId: string): Promise<PriceBook> {
    return (
      (await deps.activeBooks()).find((b) => b.supplierId === supplierId) ?? noBook(supplierId)
    );
  }

  async function assertSupplier(supplierId: string): Promise<void> {
    if ((await prisma.supplier.count({ where: { id: supplierId } })) === 0) {
      throw new NotFoundError('Supplier', supplierId);
    }
  }

  /** The job's items as lines: from the accepted option, else every item (an ad-hoc job). */
  async function jobLines(
    jobId: string,
    supplierId: string,
    kinds: PurchaseOrderCreate['kinds'],
  ): Promise<LineData[]> {
    const items = await prisma.jobItem.findMany({ where: { jobId }, orderBy: { sort: 'asc' } });
    const accepted = await acceptedOption(prisma, jobId);
    const wanted =
      accepted?.items.flatMap((a) => {
        const item = items.find((i) => i.id === a.jobItemId);
        return item ? [{ item, qty: a.qty }] : [];
      }) ?? items.map((item) => ({ item, qty: item.qty }));
    const book = await bookOf(supplierId);
    const units = await deps.units();
    const designKinds = kinds.filter((k) => k !== 'other');
    const out: LineData[] = [];
    for (const { item, qty } of wanted) {
      if (item.designId === null) {
        out.push({
          kind: 'other',
          description: item.description,
          qty,
          unitCostCents: 0n,
          jobItemId: item.id,
        });
        continue;
      }
      const design = await deps.designs.get(item.designId);
      for (const d of poLinesFromDesign(design.result, book, {
        kinds: designKinds,
        itemQty: qty,
        units,
      })) {
        out.push({
          kind: d.kind,
          description: d.description,
          qty: d.qty,
          unitCostCents: d.unitCost.cents,
          jobItemId: item.id,
          sku: d.sku,
          lengthTicks: d.lengthTicks,
          panel: d.panel === null ? Prisma.DbNull : json(d.panel),
          designId: design.id,
          designResultHash: design.resultHash,
        });
      }
    }
    return out;
  }

  async function create(
    data: { jobId: string | null; supplierId: string },
    lines: readonly LineData[],
    actorId: string,
  ): Promise<PurchaseOrder> {
    return prisma.$transaction(async (tx) => {
      const { id } = await tx.purchaseOrder.create({
        data: {
          ...data,
          number: await next(tx, 'PO'),
          createdBy: actorId,
          lines: { create: lines.map((l, sort) => ({ ...l, sort, createdBy: actorId })) },
        },
      });
      return view(id, tx);
    });
  }

  /** A draft-only write: version guard, the sent lock, then any edit clears the self-check. */
  async function write(
    poId: string,
    version: number,
    run: (tx: Tx) => Promise<unknown>,
    { keepSelfCheck = false } = {},
  ): Promise<PurchaseOrder> {
    return prisma.$transaction(async (tx) => {
      await guard(tx, poId, version);
      const { status } = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId } });
      if (status !== 'DRAFT') throw new PoLockedError();
      await run(tx);
      if (!keepSelfCheck) {
        await tx.purchaseOrder.update({ where: { id: poId }, data: { selfCheck: Prisma.DbNull } });
      }
      return view(poId, tx);
    });
  }

  /** The server's own check of every design line; the self-check box is never trusted alone. */
  async function checkDesigns(lines: PoRow['lines']): Promise<void> {
    const ids = [...new Set(lines.flatMap((l) => (l.designId === null ? [] : [l.designId])))];
    const designs = new Map(
      await Promise.all(ids.map(async (id) => [id, await deps.designs.get(id)] as const)),
    );
    const pinned = lines.flatMap((l, i) => {
      const d = l.designId === null ? undefined : designs.get(l.designId);
      return d === undefined ? [] : [{ l, i, d }];
    });
    if (pinned.some(({ l, d }) => d.resultHash !== l.designResultHash)) throw lineStale();
    const having = (pred: (c: { severity: string; code: string }) => boolean) =>
      pinned.filter(({ d }) => d.result.diagnostics.some(pred));
    if (having((c) => c.severity === 'error').length > 0) throw designHasErrors();
    const approximate = having((c) => c.code === 'MEASURE_APPROXIMATE').map(({ i }) => i);
    if (approximate.length > 0) throw new ApproximateMeasureError(approximate);
  }

  /** Status moves that stand alone: version guard, the transition, the row, diary and audit. */
  async function move(
    id: string,
    version: number,
    run: (tx: Tx, po: PoRow) => Promise<unknown>,
  ): Promise<PurchaseOrder> {
    return prisma.$transaction(async (tx) => {
      await guard(tx, id, version);
      await run(tx, await loadPo(tx, id));
      return view(id, tx);
    });
  }

  async function lineOf(lineId: string) {
    const l = await prisma.poLine.findUnique({
      where: { id: lineId },
      include: { po: { select: { jobId: true } } },
    });
    if (l === null) throw new NotFoundError('PO line', lineId);
    return l;
  }

  async function checkJobItem(jobId: string | null, jobItemId: string | null): Promise<void> {
    if (jobItemId === null) return;
    const ok =
      jobId !== null && (await prisma.jobItem.count({ where: { id: jobItemId, jobId } })) > 0;
    if (!ok) throw fieldError('jobItemId', 'Choose an item of this purchase order’s job');
  }

  const typed = ({ kind, description, qty, unitCost, jobItemId, sku }: PoLineWrite) => ({
    kind,
    description,
    qty,
    unitCostCents: BigInt(unitCost.cents),
    jobItemId,
    ...(sku === undefined ? {} : { sku }),
  });

  async function checkSku(tx: Tx, { kind, sku }: PoLineWrite): Promise<void> {
    if (sku === undefined || sku === null) return;
    if (kind !== 'hardware' || (await tx.hardwareItem.count({ where: { sku } })) === 0) {
      throw fieldError('sku', 'Choose a hardware SKU from the catalogue');
    }
  }

  return {
    async createFromJob(jobId, { supplierId, from, kinds }, actorId) {
      if ((await prisma.job.count({ where: { id: jobId } })) === 0) {
        throw new NotFoundError('Job', jobId);
      }
      await assertSupplier(supplierId);
      const lines = from === 'job' ? await jobLines(jobId, supplierId, kinds) : [];
      return create({ jobId, supplierId }, lines, actorId);
    },

    async createEmpty(supplierId, actorId) {
      await assertSupplier(supplierId);
      return create({ jobId: null, supplierId }, [], actorId);
    },

    get: (id) => view(id),

    async list(f) {
      return listPurchaseOrders(prisma, f, await companyToday(prisma, clock()));
    },

    // Header fields still move after sending; on a draft the edit clears the self-check.
    async update(id, { version, expectedAt, notes }) {
      return prisma.$transaction(async (tx) => {
        await guard(tx, id, version);
        const { status } = await tx.purchaseOrder.findUniqueOrThrow({ where: { id } });
        await tx.purchaseOrder.update({
          where: { id },
          data: {
            expectedAt: expectedAt === null ? null : new Date(`${expectedAt}T00:00:00Z`),
            notes,
            ...(status === 'DRAFT' ? { selfCheck: Prisma.DbNull } : {}),
          },
        });
        return view(id, tx);
      });
    },

    async addLine(poId, body) {
      const po = await prisma.purchaseOrder.findUnique({ where: { id: poId } });
      if (po === null) throw new NotFoundError('Purchase order', poId);
      await checkJobItem(po.jobId, body.jobItemId);
      return write(poId, body.version, async (tx) => {
        await checkSku(tx, body);
        const sort = await tx.poLine.count({ where: { poId } });
        await tx.poLine.create({ data: { ...typed(body), poId, sort } });
      });
    },

    async updateLine(lineId, body) {
      const l = await lineOf(lineId);
      await checkJobItem(l.po.jobId, body.jobItemId);
      return write(l.poId, body.version, async (tx) => {
        await checkSku(tx, body);
        await tx.poLine.update({ where: { id: lineId }, data: typed(body) });
      });
    },

    async removeLine(lineId, version) {
      const l = await lineOf(lineId);
      return write(l.poId, version, (tx) => tx.poLine.delete({ where: { id: lineId } }));
    },

    async refreshLine(lineId, version) {
      const l = await lineOf(lineId);
      if (l.designId === null || (l.kind !== 'glass' && l.kind !== 'hardware')) {
        throw lineStale('This line has no design to refresh from.');
      }
      const design = await deps.designs.get(l.designId);
      const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: l.poId } });
      const drafts = poLinesFromDesign(design.result, await bookOf(po.supplierId), {
        kinds: [l.kind],
        itemQty: l.qty,
        units: await deps.units(),
      });
      const pinned = pinnedPanel(l);
      const sameSku = drafts.filter((x) => x.sku === l.sku);
      // Same SKU and cut length; a SKU the design has in one length follows that length's edits.
      const d = pinned
        ? drafts.find((x) => x.panel?.id === pinned.id)
        : (sameSku.find((x) => x.lengthTicks === l.lengthTicks) ??
          (sameSku.length === 1 ? sameSku[0] : undefined));
      if (d === undefined) {
        throw lineStale('The design no longer has this panel or part. Remove the line instead.');
      }
      return write(l.poId, version, (tx) =>
        tx.poLine.update({
          where: { id: lineId },
          data: {
            description: d.description,
            unitCostCents: d.unitCost.cents,
            lengthTicks: d.lengthTicks,
            panel: d.panel === null ? Prisma.DbNull : json(d.panel),
            designResultHash: design.resultHash,
          },
        }),
      );
    },

    async setSelfCheck(id, { version, ...check }) {
      return write(
        id,
        version,
        (tx) => tx.purchaseOrder.update({ where: { id }, data: { selfCheck: check } }),
        { keepSelfCheck: true },
      );
    },

    async send(id, version, actor) {
      return prisma.$transaction(async (tx) => {
        await guard(tx, id, version);
        const po = await loadPo(tx, id);
        const status = transition(PO_FLOW, po.status as PoStatus, 'send');
        if (po.lines.length === 0) throw poEmpty();
        // Our own column, written from SelfCheck.
        if (!selfCheckComplete(po.selfCheck as SelfCheck | null)) throw selfCheckIncomplete();
        await checkDesigns(po.lines);
        await tx.purchaseOrder.update({ where: { id }, data: { status, sentAt: clock() } });
        const sent = await view(id, tx);
        if (po.jobId !== null) {
          await addEntry(tx, {
            jobId: po.jobId,
            kind: 'system',
            body: `PO ${po.number} sent to ${po.supplier.name}`,
          });
        }
        await audit(tx, {
          action: 'po.send',
          entity: 'PurchaseOrder',
          entityId: id,
          diff: { total: sent.total.cents },
          ...actor,
        });
        return { po: sent, mailto: mailtoOf(sent) };
      });
    },

    acknowledge: (id, version) =>
      move(id, version, (tx, po) =>
        tx.purchaseOrder.update({
          where: { id },
          data: {
            status: transition(PO_FLOW, po.status as PoStatus, 'acknowledge'),
            acknowledgedAt: po.acknowledgedAt ?? clock(),
          },
        }),
      ),

    // Absolute quantities: a replay (double click, second tab) finds nothing to change and is a
    // no-op whatever its version; only a receive that changes something needs the current one.
    async receive(id, { version, lines }, actor) {
      return prisma.$transaction(async (tx) => {
        await lockPo(tx, id);
        const po = await loadPo(tx, id);
        const status = po.status as PoStatus;
        const changed = lines.flatMap((r, i) => {
          const l = po.lines.find((x) => x.id === r.lineId);
          if (l === undefined)
            throw fieldError(`lines.${String(i)}.lineId`, 'Choose a line of this purchase order');
          if (r.receivedQty > l.qty) throw overReceived();
          const cost =
            r.actualUnitCost === undefined ? l.actualUnitCostCents : BigInt(r.actualUnitCost.cents);
          return r.receivedQty === l.receivedQty && cost === l.actualUnitCostCents
            ? []
            : [{ id: l.id, receivedQty: r.receivedQty, actualUnitCostCents: cost }];
        });
        if (changed.length === 0 && ORDERED_STATUSES.includes(status)) return view(id, tx);
        if (po.version !== version) throw stalePo(id);
        const qty = new Map(po.lines.map((l) => [l.id, l.receivedQty]));
        for (const c of changed) qty.set(c.id, c.receivedQty);
        const all = po.lines.every((l) => qty.get(l.id) === l.qty);
        // A RECEIVED PO still takes actual-cost corrections.
        const to =
          status === 'RECEIVED' && all
            ? status
            : transition(PO_FLOW, status, all ? 'receive-all' : 'receive-part');
        for (const { id: lineId, ...data } of changed) {
          await tx.poLine.update({ where: { id: lineId }, data });
        }
        await addToStock(tx, stockMoves(po.lines, qty));
        const now = clock();
        await tx.purchaseOrder.update({
          where: { id },
          data: {
            status: to,
            version: { increment: 1 },
            acknowledgedAt: po.acknowledgedAt ?? now,
            receivedAt: to === 'RECEIVED' ? (po.receivedAt ?? now) : null,
          },
        });
        if (to === 'RECEIVED' && status !== 'RECEIVED' && po.jobId !== null) {
          await addEntry(tx, {
            jobId: po.jobId,
            kind: 'system',
            body: `PO ${po.number}: all lines received`,
          });
        }
        await audit(tx, {
          action: 'po.receive',
          entity: 'PurchaseOrder',
          entityId: id,
          diff: { lines: changed.map((c) => ({ lineId: c.id, receivedQty: c.receivedQty })) },
          ...actor,
        });
        return view(id, tx);
      });
    },

    cancel: (id, version, actor) =>
      move(id, version, async (tx, po) => {
        const status = transition(PO_FLOW, po.status as PoStatus, 'cancel');
        await tx.purchaseOrder.update({ where: { id }, data: { status } });
        if (po.jobId !== null) {
          await addEntry(tx, {
            jobId: po.jobId,
            kind: 'system',
            body: `PO ${po.number} cancelled`,
          });
        }
        await audit(tx, { action: 'po.cancel', entity: 'PurchaseOrder', entityId: id, ...actor });
      }),

    async pdf(id) {
      const row = await loadPo(prisma, id);
      const po = toPo(row, await companyToday(prisma, clock()));
      const opts = { units: await deps.units(), showCutouts: true, cutouts: await deps.cutouts() };
      const drawings = new Map<string, string>();
      for (const l of row.lines) {
        const panel = pinnedPanel(l);
        if (l.kind === 'glass' && panel !== null) {
          drawings.set(l.id, await deps.cpu.run('svg.draw', { panel, opts }));
        }
      }
      const html = purchaseOrderHtml(po, await companyBranding(prisma, deps.storage), {
        site: row.job?.site?.address ?? null,
        drawings,
      });
      return { bytes: await deps.pdf.render(html), filename: `${po.number}.pdf` };
    },

    async dxf(id) {
      const row = await loadPo(prisma, id);
      // Labelled by PO line number, so two designs' "p1" stay apart on the sheet.
      const panels = row.lines.flatMap((l, i) => {
        const p = pinnedPanel(l);
        return l.kind === 'glass' && p !== null ? [{ ...p, id: `L${String(i + 1)} ${p.id}` }] : [];
      });
      const text = await deps.cpu.run('dxf.write', {
        panels,
        opts: { includeCutouts: true, cutouts: await deps.cutouts() },
      });
      return { text, filename: `${row.number}.dxf` };
    },
  };
}
