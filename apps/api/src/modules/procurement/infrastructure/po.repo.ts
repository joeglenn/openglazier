import type {
  PoLine,
  PoLineKind,
  PoStatus,
  PurchaseOrder,
  PurchaseOrderSummary,
  SelfCheck,
} from '@openglazier/contracts';
import type { Panel } from '@openglazier/core/design-engine';
import { Money } from '@openglazier/core/units';
import type { Prisma } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError } from '../../../shared/errors.js';
import { isOverdue, stalePo } from '../domain/purchase-order.js';

export const PO_INCLUDE = {
  job: { select: { number: true, site: { select: { address: true } } } },
  supplier: { select: { name: true, emailOrders: true } },
  lines: {
    orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    include: { design: { select: { resultHash: true } } },
  },
} as const satisfies Prisma.PurchaseOrderInclude;

export type PoRow = Prisma.PurchaseOrderGetPayload<{ include: typeof PO_INCLUDE }>;
export type PoLineRow = PoRow['lines'][number];

export async function loadPo(db: Tx, id: string): Promise<PoRow> {
  const po = await db.purchaseOrder.findUnique({ where: { id }, include: PO_INCLUDE });
  if (po === null) throw new NotFoundError('Purchase order', id);
  return po;
}

/** Every PO write: the version guard first, so two tabs cannot both win. */
export async function guard(tx: Tx, id: string, version: number): Promise<void> {
  const { count } = await tx.purchaseOrder.updateMany({
    where: { id, version },
    data: { version: { increment: 1 } },
  });
  if (count === 0) {
    throw (await tx.purchaseOrder.count({ where: { id } })) > 0
      ? stalePo(id)
      : new NotFoundError('Purchase order', id);
  }
}

/** Locks the row until the transaction ends (receive's no-op path writes nothing to lock it). */
export async function lockPo(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id}::uuid FOR UPDATE`;
}

const cents = (c: bigint) => ({ cents: c.toString() });
const iso = (d: Date | null) => d?.toISOString() ?? null;
const ymd = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

// Our own columns, written from Panel and SelfCheck.
export const pinnedPanel = (l: { panel: Prisma.JsonValue }) => l.panel as unknown as Panel | null;

export const lineTotal = (qty: number, unitCents: bigint): Money =>
  Money.cents(unitCents).mulFrac(BigInt(qty), 1n);

function lineDto(l: PoLineRow): PoLine {
  const panel = pinnedPanel(l);
  return {
    id: l.id,
    version: l.version,
    kind: l.kind as PoLineKind,
    description: l.description,
    qty: l.qty,
    unitCost: cents(l.unitCostCents),
    jobItemId: l.jobItemId,
    receivedQty: l.receivedQty,
    actualUnitCost: l.actualUnitCostCents === null ? null : cents(l.actualUnitCostCents),
    sku: l.sku,
    panel: panel && {
      panelId: panel.id,
      widthTicks: panel.cutSize.widthTicks,
      heightTicks: panel.cutSize.heightTicks,
      glassKey: `${panel.glass.type}|${String(panel.glass.thicknessTicks)}`,
    },
    design:
      l.designId !== null && l.designResultHash !== null
        ? { designId: l.designId, resultHash: l.designResultHash }
        : null,
    stale: l.design !== null && l.design.resultHash !== l.designResultHash,
  };
}

export function toSummary(po: PoRow, today: string): PurchaseOrderSummary {
  const status = po.status as PoStatus;
  const expectedAt = ymd(po.expectedAt);
  return {
    id: po.id,
    version: po.version,
    number: po.number,
    jobId: po.jobId,
    jobNumber: po.job?.number ?? null,
    supplierId: po.supplierId,
    supplierName: po.supplier.name,
    supplierEmail: po.supplier.emailOrders,
    status,
    selfCheck: po.selfCheck as SelfCheck | null,
    expectedAt,
    sentAt: iso(po.sentAt),
    acknowledgedAt: iso(po.acknowledgedAt),
    receivedAt: iso(po.receivedAt),
    notes: po.notes,
    overdue: isOverdue({ status, expectedAt }, today),
    total: po.lines
      .reduce((s, l) => s.add(lineTotal(l.qty, l.unitCostCents)), Money.zero())
      .toJSON(),
  };
}

export const toPo = (po: PoRow, today: string): PurchaseOrder => ({
  ...toSummary(po, today),
  lines: po.lines.map(lineDto),
});

/** The overdue filter in SQL: open, and expected before `today` (YYYY-MM-DD). */
export const overdueWhere = (today: string): Prisma.PurchaseOrderWhereInput => ({
  status: { in: ['SENT', 'ACKNOWLEDGED', 'PARTIAL'] },
  expectedAt: { lt: new Date(`${today}T00:00:00Z`) },
});
