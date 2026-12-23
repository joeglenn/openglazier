import type {
  PoLineWrite,
  PoStatus,
  PurchaseOrder,
  PurchaseOrderCreate,
  PurchaseOrderSummary,
  PurchaseOrderUpdate,
  SelfCheckWrite,
} from '@openglazier/contracts';
import type { UnitSystem } from '@openglazier/core/units';
import { poLinesFromDesign, type PriceBook } from '@openglazier/pricing';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError, fieldError } from '../../../shared/errors.js';
import { next } from '../../account/numbering.js';
import type { DesignService } from '../../design/index.js';
import { acceptedOption } from '../../sales/application/accepted.js';
import { lineStale, PoLockedError, todayIn } from '../domain/purchase-order.js';
import {
  guard,
  loadPo,
  overdueWhere,
  PO_INCLUDE,
  pinnedPanel,
  toPo,
  toSummary,
} from '../infrastructure/po.repo.js';

export interface PurchaseOrderDeps {
  readonly prisma: PrismaClient;
  readonly designs: Pick<DesignService, 'get'>;
  readonly activeBooks: () => Promise<readonly PriceBook[]>;
  readonly units: () => Promise<UnitSystem>;
  readonly clock: () => Date;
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
}

type LineData = Omit<Prisma.PoLineUncheckedCreateInput, 'poId'>;

const json = (v: unknown) => v as Prisma.InputJsonValue;
const noBook = (supplierId: string): PriceBook => ({ id: '', supplierId, version: 0, lines: [] });

/** Today in the company timezone, for `overdue`. */
export async function companyToday(db: Tx, now: Date): Promise<string> {
  const p = await db.companyProfile.findFirst({ select: { timezone: true } });
  return todayIn(p?.timezone ?? 'America/Edmonton', now);
}

/** shortcut: one query per call and every line loaded for totals; page when lists get long. */
export async function listPurchaseOrders(
  db: Tx,
  { status, supplierId, jobId, overdue }: PoListFilter,
  today: string,
): Promise<PurchaseOrderSummary[]> {
  const rows = await db.purchaseOrder.findMany({
    where: {
      ...(overdue ? overdueWhere(today) : {}),
      ...(status ? { status } : {}),
      ...(supplierId ? { supplierId } : {}),
      ...(jobId ? { jobId } : {}),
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

  const typed = ({ kind, description, qty, unitCost, jobItemId }: PoLineWrite) => ({
    kind,
    description,
    qty,
    unitCostCents: BigInt(unitCost.cents),
    jobItemId,
  });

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
        const sort = await tx.poLine.count({ where: { poId } });
        await tx.poLine.create({ data: { ...typed(body), poId, sort } });
      });
    },

    async updateLine(lineId, body) {
      const l = await lineOf(lineId);
      await checkJobItem(l.po.jobId, body.jobItemId);
      return write(l.poId, body.version, (tx) =>
        tx.poLine.update({ where: { id: lineId }, data: typed(body) }),
      );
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
      const d = drafts.find((x) => (pinned ? x.panel?.id === pinned.id : x.sku === l.sku));
      if (d === undefined) {
        throw lineStale('The design no longer has this panel or part. Remove the line instead.');
      }
      return write(l.poId, version, (tx) =>
        tx.poLine.update({
          where: { id: lineId },
          data: {
            description: d.description,
            unitCostCents: d.unitCost.cents,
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
  };
}
