import type { PoStatus, SelfCheck } from '@openglazier/contracts';
import type { Transitions } from '../../../shared/domain/state-machine.js';
import { ConflictError, DomainError, ValidationError } from '../../../shared/errors.js';

export { PO_STATUSES, type PoStatus } from '@openglazier/contracts';

export const PO_EVENTS = ['send', 'acknowledge', 'receive-part', 'receive-all', 'cancel'] as const;
export type PoEvent = (typeof PO_EVENTS)[number];

/** docs/contracts/procurement.md: SENT may skip acknowledgement; receiving sets it. */
export const PO_FLOW: Transitions<PoStatus, PoEvent> = {
  DRAFT: { send: 'SENT', cancel: 'CANCELLED' },
  SENT: {
    acknowledge: 'ACKNOWLEDGED',
    'receive-part': 'PARTIAL',
    'receive-all': 'RECEIVED',
    cancel: 'CANCELLED',
  },
  ACKNOWLEDGED: {
    acknowledge: 'ACKNOWLEDGED',
    'receive-part': 'PARTIAL',
    'receive-all': 'RECEIVED',
    cancel: 'CANCELLED',
  },
  PARTIAL: { 'receive-part': 'PARTIAL', 'receive-all': 'RECEIVED' },
  RECEIVED: {},
  CANCELLED: {},
};

/** Sent to the supplier and not yet closed: what overdue and receiving look at. */
export const OPEN_STATUSES: readonly PoStatus[] = ['SENT', 'ACKNOWLEDGED', 'PARTIAL'];
/** Every status that counts as ordered (costing, reworks). */
export const ORDERED_STATUSES: readonly PoStatus[] = [...OPEN_STATUSES, 'RECEIVED'];

export class PoLockedError extends ConflictError {
  constructor() {
    super(
      'This purchase order was sent; its lines, supplier and job can no longer change.',
      undefined,
      'PO_LOCKED',
    );
  }
}

export const stalePo = (id: string): ConflictError =>
  new ConflictError('This purchase order was changed on another device. Reload it.', {
    entity: 'PurchaseOrder',
    id,
  });

export const poEmpty = (): DomainError =>
  new DomainError('PO_EMPTY', 'Add a line before sending the purchase order.');
export const selfCheckIncomplete = (): DomainError =>
  new DomainError('PO_SELF_CHECK_INCOMPLETE', 'Tick every self-check box before sending.');
export const lineStale = (
  message = 'A design changed after its line was added. Refresh the line.',
) => new DomainError('PO_LINE_STALE', message);
export const designHasErrors = (): DomainError =>
  new DomainError('DESIGN_HAS_ERRORS', 'A design on this purchase order has errors. Fix it first.');
export const overReceived = (): DomainError =>
  new DomainError('OVER_RECEIVED', 'A received quantity is more than was ordered.');

/** A 422 with one `errors[]` entry per line whose design has an approximate measure. */
export class ApproximateMeasureError extends ValidationError {
  override readonly status = 422;

  constructor(lineIdxs: readonly number[]) {
    super(
      lineIdxs.map((i) => ({
        code: 'custom',
        path: ['lines', i],
        message: 'Re-measure before ordering: this design has an approximate measure',
        input: undefined,
      })),
      'A design on this purchase order has an approximate measure. Re-measure before ordering.',
      'PO_APPROXIMATE_MEASURE',
    );
  }
}

export const selfCheckComplete = (c: SelfCheck | null): boolean =>
  c !== null && c.drawingsConfirmed && c.noApproximateMeasures && c.quantitiesChecked;

/** `expectedAt` and `today` are `YYYY-MM-DD`, so string order is date order. */
export const isOverdue = (
  po: { readonly status: PoStatus; readonly expectedAt: string | null },
  today: string,
): boolean => OPEN_STATUSES.includes(po.status) && po.expectedAt !== null && po.expectedAt < today;

export interface StockLine {
  readonly id: string;
  readonly kind: string;
  readonly sku: string | null;
  readonly lengthTicks: number | null;
  readonly receivedQty: number;
}
/**
 * Stock moves by the change in received quantity of hardware lines with a SKU and no cut length.
 * A replay (same quantities) moves nothing. Sorted by SKU so two receives lock rows in one order.
 */
export function stockMoves(
  lines: readonly StockLine[],
  next: ReadonlyMap<string, number>,
): { sku: string; delta: number }[] {
  return lines
    .flatMap((l) => {
      const delta = (next.get(l.id) ?? l.receivedQty) - l.receivedQty;
      return l.kind === 'hardware' && l.sku !== null && l.lengthTicks === null && delta !== 0
        ? [{ sku: l.sku, delta }]
        : [];
    })
    .sort((a, b) => a.sku.localeCompare(b.sku));
}
