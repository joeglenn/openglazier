import { z } from 'zod';
import { BpSchema, MoneySchema, Name, withRow } from './catalog.js';
import { ResultHashSchema } from './design.js';

/**
 * Zod mirror of docs/contracts/procurement.md v1.4: purchase orders, lines, receipts, reworks and
 * job costing. Routes are relative to `/api`.
 */

const Id = z.uuid();
const Version = z.int().nonnegative();
const Timestamp = z.iso.datetime({ offset: true });
const DateOnly = z.iso.date();

export const PO_STATUSES = [
  'DRAFT',
  'SENT',
  'ACKNOWLEDGED',
  'PARTIAL',
  'RECEIVED',
  'CANCELLED',
] as const;
export const PoStatusSchema = z.enum(PO_STATUSES);
export const PO_LINE_KINDS = ['glass', 'hardware', 'other'] as const;
export const PoLineKindSchema = z.enum(PO_LINE_KINDS);
export const REWORK_FAULTS = ['supplier', 'me', 'site_condition'] as const;
export const ReworkFaultSchema = z.enum(REWORK_FAULTS);

/** SYNTHETIC wording (spec O2); every box must be ticked before send. */
export const SelfCheckSchema = z.object({
  drawingsConfirmed: z.boolean(),
  noApproximateMeasures: z.boolean(),
  quantitiesChecked: z.boolean(),
});
export const SelfCheckWriteSchema = SelfCheckSchema.extend({ version: Version });

export const PoLineInputSchema = z.object({
  kind: PoLineKindSchema,
  description: Name.max(500),
  qty: z.int().min(1).max(10_000),
  unitCost: MoneySchema,
  jobItemId: Id.nullable().default(null),
  /** Hardware lines only: a catalogue SKU, so receiving adds to its stock. Omitted = keep the line's SKU. */
  sku: z.string().min(1).max(100).nullable().optional(),
});
/** Line writes carry the PO's `version`. */
export const PoLineWriteSchema = PoLineInputSchema.extend({ version: Version });
export const PoLineSchema = withRow(PoLineInputSchema).extend({
  receivedQty: z.int().nonnegative(),
  actualUnitCost: MoneySchema.nullable(),
  sku: z.string().nullable(),
  /** The panel pinned when the line was added; it never follows later design edits. */
  panel: z
    .object({
      panelId: z.string(),
      widthTicks: z.int().positive(),
      heightTicks: z.int().positive(),
      glassKey: z.string(),
    })
    .nullable(),
  design: z.object({ designId: Id, resultHash: ResultHashSchema }).nullable(),
  /** The design's current `resultHash` differs from the pinned one. */
  stale: z.boolean(),
});

/** `POST /jobs/:id/purchase-orders`; the ad-hoc `POST /purchase-orders` takes `{ supplierId }`. */
export const PurchaseOrderCreateSchema = z.object({
  supplierId: Id,
  from: z.enum(['job', 'empty']).default('job'),
  kinds: z.array(PoLineKindSchema).default(['glass', 'hardware']),
});
export const PurchaseOrderUpdateSchema = z.object({
  version: Version,
  expectedAt: DateOnly.nullable(),
  notes: z.string().max(10_000),
});
export const PurchaseOrderSchema = z.object({
  id: Id,
  version: Version,
  number: z.string(),
  jobId: Id.nullable(),
  jobNumber: z.string().nullable(),
  supplierId: Id,
  supplierName: z.string(),
  supplierEmail: z.string().nullable(),
  status: PoStatusSchema,
  selfCheck: SelfCheckSchema.nullable(),
  expectedAt: DateOnly.nullable(),
  sentAt: Timestamp.nullable(),
  acknowledgedAt: Timestamp.nullable(),
  receivedAt: Timestamp.nullable(),
  notes: z.string(),
  /** Sent, not fully received, and `expectedAt` before today in the company timezone. */
  overdue: z.boolean(),
  lines: z.array(PoLineSchema),
  total: MoneySchema,
});
export const PurchaseOrderSummarySchema = PurchaseOrderSchema.omit({ lines: true });

export const PoSendResultSchema = z.object({
  po: PurchaseOrderSchema,
  mailto: z.string().nullable(),
});
/** Absolute received quantities, so a replay is a no-op. */
export const PoReceiveSchema = z.object({
  version: Version,
  lines: z
    .array(
      z.object({
        lineId: Id,
        receivedQty: z.int().nonnegative(),
        actualUnitCost: MoneySchema.optional(),
      }),
    )
    .min(1)
    .max(500),
});

export const ReworkInputSchema = z.object({
  fault: ReworkFaultSchema,
  reason: Name.max(2000),
  qty: z.int().min(1),
});
export const ReworkSchema = z.object({
  id: Id,
  poLineId: Id,
  fault: ReworkFaultSchema,
  reason: z.string(),
  qty: z.int().min(1),
  replacementPoId: Id.nullable(),
  createdAt: Timestamp,
});
export const ReworkListSchema = z.object({
  reworks: z.array(ReworkSchema),
  byFault: z.record(ReworkFaultSchema, z.int().nonnegative()),
});

export const JobCostingSchema = z.object({
  quoted: z.object({ sell: MoneySchema, cost: MoneySchema }).nullable(),
  ordered: MoneySchema,
  actual: MoneySchema,
  actualMarginBp: BpSchema.nullable(),
  /** Closed time logs, each rounded down to a minute; cost = minutes × labourRatePerHour ÷ 60, half-up. */
  labour: z.object({ minutes: z.int().nonnegative(), cost: MoneySchema }),
});

export const StockUseSchema = z.object({
  hardwareItemId: Id,
  /** Positive takes from stock for this job; negative puts unused items back. */
  qty: z
    .int()
    .min(-10_000)
    .max(10_000)
    .refine((n) => n !== 0, 'Not zero'),
});

export type StockUse = z.infer<typeof StockUseSchema>;
export type PoStatus = z.infer<typeof PoStatusSchema>;
export type PoLineKind = z.infer<typeof PoLineKindSchema>;
export type ReworkFault = z.infer<typeof ReworkFaultSchema>;
export type SelfCheck = z.infer<typeof SelfCheckSchema>;
export type SelfCheckWrite = z.infer<typeof SelfCheckWriteSchema>;
export type PoLineInput = z.infer<typeof PoLineInputSchema>;
export type PoLineWrite = z.infer<typeof PoLineWriteSchema>;
export type PoLine = z.infer<typeof PoLineSchema>;
export type PurchaseOrderCreate = z.infer<typeof PurchaseOrderCreateSchema>;
export type PurchaseOrderUpdate = z.infer<typeof PurchaseOrderUpdateSchema>;
export type PurchaseOrder = z.infer<typeof PurchaseOrderSchema>;
export type PurchaseOrderSummary = z.infer<typeof PurchaseOrderSummarySchema>;
export type PoSendResult = z.infer<typeof PoSendResultSchema>;
export type PoReceive = z.infer<typeof PoReceiveSchema>;
export type ReworkInput = z.infer<typeof ReworkInputSchema>;
export type Rework = z.infer<typeof ReworkSchema>;
export type ReworkList = z.infer<typeof ReworkListSchema>;
export type JobCosting = z.infer<typeof JobCostingSchema>;
