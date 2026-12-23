import { z } from 'zod';
import { UnitsSchema } from './auth-setup.js';
import { BpSchema, MoneySchema, Name, withRow } from './catalog.js';
import { ResultHashSchema } from './design.js';
import { PurchaseOrderSummarySchema } from './procurement.js';

/**
 * Zod mirror of docs/contracts/sales.md v1.1: jobs and their status, custom statuses, tasks, work
 * orders, job items, quotes, quoting settings and the public customer portal. Routes are relative to `/api`.
 */

const Id = z.uuid();
const Version = z.int().nonnegative();
const Timestamp = z.iso.datetime({ offset: true });
const Qty = z.int().positive();
const Days = (max: number) => z.int().min(1).max(max);
const DateOnly = z.iso.date();

// Job status (v1.1): derived from `v_job_progress`, never stored.
/** Most advanced first: `jobStatus` returns the first one whose milestone is set. */
export const JOB_AUTO_STATUSES = [
  'CLOSED',
  'INVOICE_OVERDUE',
  'PAID',
  'INVOICED',
  'AWAITING_INVOICE',
  'AWAITING_INSTALL',
  'AWAITING_DELIVERY',
  'ORDERED',
  'MEASURED',
  'ACCEPTED',
  'QUOTED',
  'NEW',
] as const;
export const JobAutoStatusSchema = z.enum(JOB_AUTO_STATUSES);
export const JobProgressSchema = z.object({
  createdAt: Timestamp,
  closedAt: Timestamp.nullable(),
  quoteSentAt: Timestamp.nullable(),
  acceptedAt: Timestamp.nullable(),
  measuredAt: Timestamp.nullable(),
  orderedAt: Timestamp.nullable(),
  allAcknowledgedAt: Timestamp.nullable(),
  materialsReadyAt: Timestamp.nullable(),
  installedAt: Timestamp.nullable(),
  invoicedAt: Timestamp.nullable(),
  paidAt: Timestamp.nullable(),
  invoiceOverdueSince: Timestamp.nullable(),
});
export type JobAutoStatus = z.infer<typeof JobAutoStatusSchema>;
export type JobProgress = z.infer<typeof JobProgressSchema>;

const MILESTONES = [
  ['closedAt', 'CLOSED'],
  ['invoiceOverdueSince', 'INVOICE_OVERDUE'],
  ['paidAt', 'PAID'],
  ['invoicedAt', 'INVOICED'],
  ['installedAt', 'AWAITING_INVOICE'],
  ['materialsReadyAt', 'AWAITING_INSTALL'],
  ['allAcknowledgedAt', 'AWAITING_DELIVERY'],
  ['orderedAt', 'ORDERED'],
  ['measuredAt', 'MEASURED'],
  ['acceptedAt', 'ACCEPTED'],
  ['quoteSentAt', 'QUOTED'],
] as const satisfies readonly (readonly [Exclude<keyof JobProgress, 'createdAt'>, JobAutoStatus])[];

/** The job's automatic status and the date it was reached; shared by the api and the web mock. */
export function jobStatus(p: JobProgress): { status: JobAutoStatus; since: string } {
  for (const [key, status] of MILESTONES) {
    const since = p[key];
    if (since !== null) return { status, since };
  }
  return { status: 'NEW', since: p.createdAt };
}

export const CustomStatusInputSchema = z.object({
  name: Name.max(40),
  color: z.string().regex(/^#[0-9a-f]{6}$/, 'A colour such as #1c7ed6'),
  sort: z.int().nonnegative().default(0),
});
export const CustomStatusSchema = withRow(CustomStatusInputSchema);
export const JobStatusViewSchema = z.object({
  auto: JobAutoStatusSchema,
  since: Timestamp,
  custom: z.object({ id: Id, name: z.string(), color: z.string() }).nullable(),
});

// Jobs and job items
export const JobInputSchema = z.object({
  customerId: Id,
  siteId: Id.nullable().default(null),
  title: Name,
  location: z.string().nullable().default(null),
  // TODO(Task 5): `.default(null)` once the jobs service writes it.
  customStatusId: Id.nullable().optional(),
});
export const JobSchema = z.object({
  id: Id,
  version: Version,
  number: z.string(),
  customerId: Id,
  customerName: z.string(),
  siteId: Id.nullable(),
  siteAddress: z.string().nullable(),
  title: z.string(),
  location: z.string().nullable(),
  createdAt: Timestamp,
  closedAt: Timestamp.nullable(),
  // TODO(Task 5): required once the jobs service returns them.
  status: JobStatusViewSchema.optional(),
  customStatusId: Id.nullable().optional(),
});

export const JobItemInputSchema = z.object({
  description: Name,
  qty: Qty.default(1),
  designId: Id.nullable().default(null),
  categoryId: Id.nullable().default(null),
  /** Values for the category's fields, by field key; a `length` field is ticks. */
  fields: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
});
export const JobItemSchema = withRow(JobItemInputSchema).extend({
  jobId: Id,
  designHash: ResultHashSchema.nullable(),
});

// Quoting settings (SYNTHETIC defaults until the owner sets them)
export const QuotingSettingsSchema = z.object({
  markupBp: BpSchema,
  minMarginBp: BpSchema,
  labourRatePerHour: MoneySchema,
  validDays: Days(365),
  followUpDays: Days(60),
  overdueForSendingDays: Days(60),
  /** Tax `code`s (e.g. `GST`) a new line gets. */
  defaultTaxCodes: z.array(z.string()),
});

// Quotes
/** The api's quote state machine (sales/domain/quote-status.ts) is keyed by these. */
export const QUOTE_STATUSES = [
  'DRAFT',
  'SENT',
  'VIEWED',
  'ACCEPTED',
  'LOST',
  'EXPIRED',
  'CANCELLED',
] as const;
export const QuoteStatusSchema = z.enum(QUOTE_STATUSES);
export const QuoteFlagSchema = z.enum(['overdue-for-sending', 'follow-up-due']);

export const PresentationSchema = z.object({
  mode: z.enum(['itemised', 'summary']).default('itemised'),
  showDimensions: z.boolean().default(true),
  showTerms: z.boolean().default(true),
});

const TaxCodeIds = z.array(Id);
export const LineInputSchema = z.discriminatedUnion('kind', [
  /** Price, description and cost come from the job item (its design is priced); `qty` and `unitPrice` override. */
  z.object({
    kind: z.literal('item'),
    jobItemId: Id,
    qty: Qty.optional(),
    unitPrice: MoneySchema.optional(),
    taxCodeIds: TaxCodeIds.optional(),
  }),
  z.object({
    kind: z.literal('manual'),
    description: Name,
    qty: Qty,
    unitPrice: MoneySchema,
    cost: MoneySchema.default({ cents: '0' }),
    taxCodeIds: TaxCodeIds.optional(),
  }),
]);

const Dimensions = { widthTicks: z.int().nonnegative(), heightTicks: z.int().nonnegative() };
export const LineSchema = z.object({
  id: Id,
  kind: z.enum(['item', 'manual']),
  description: z.string(),
  qty: Qty,
  unitPrice: MoneySchema,
  amount: MoneySchema,
  cost: MoneySchema,
  taxCodeIds: TaxCodeIds,
  jobItemId: Id.nullable(),
  /** Pinned when the line was added; it never follows later design or price-book changes. */
  design: z
    .object({
      designId: Id,
      resultHash: ResultHashSchema,
      priceBookId: Id,
      priceBookVersion: z.int().positive(),
      panels: z.array(z.object({ ...Dimensions, glassKey: z.string() })),
    })
    .nullable(),
  warnings: z.array(z.string()),
  stale: z.enum(['design-changed', 'price-book-changed']).nullable(),
});

export const OptionTotalsSchema = z.object({
  subtotal: MoneySchema,
  taxes: z.array(
    z.object({
      taxCodeId: Id,
      code: z.string(),
      name: z.string(),
      rateBp: BpSchema,
      amount: MoneySchema,
    }),
  ),
  total: MoneySchema,
  cost: MoneySchema,
  marginBp: BpSchema,
  warnings: z.array(z.literal('MARGIN_BELOW_MIN')),
});
export const OptionSchema = z.object({
  id: Id,
  label: z.string(),
  lines: z.array(LineSchema),
  totals: OptionTotalsSchema,
});
export const RevisionSchema = z.object({
  id: Id,
  revNo: z.int().positive(),
  sentAt: Timestamp.nullable(),
  coverNote: z.string(),
  terms: z.string(),
  presentation: PresentationSchema,
  validDays: Days(365),
  options: z.array(OptionSchema),
});
export const AcceptanceSchema = z.object({
  optionId: Id,
  name: z.string(),
  acceptedAt: Timestamp,
  ip: z.string(),
  userAgent: z.string(),
  notes: z.string(),
});
export const QuoteSchema = z.object({
  id: Id,
  version: Version,
  number: z.string(),
  jobId: Id,
  jobNumber: z.string(),
  customerName: z.string(),
  status: QuoteStatusSchema,
  flags: z.array(QuoteFlagSchema),
  sentAt: Timestamp.nullable(),
  viewedAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  lostReason: z.string().nullable(),
  acceptance: AcceptanceSchema.nullable(),
  /** The current revision: the highest `revNo`. */
  revision: RevisionSchema,
  revisions: z.array(z.object({ revNo: z.int().positive(), sentAt: Timestamp.nullable() })),
});
export const QuoteSummarySchema = z.object({
  id: Id,
  number: z.string(),
  jobId: Id,
  jobTitle: z.string(),
  customerName: z.string(),
  status: QuoteStatusSchema,
  flags: z.array(QuoteFlagSchema),
  /** The first option's total; null while the draft has no lines. */
  total: MoneySchema.nullable(),
  updatedAt: Timestamp,
});
// Tasks and work orders (v1.1)
export const TASK_STATUSES = ['OPEN', 'DONE'] as const;
export const TaskStatusSchema = z.enum(TASK_STATUSES);
export const TaskInputSchema = z.object({
  title: Name.max(200),
  notes: z.string().max(5000).default(''),
  dueOn: DateOnly.nullable().default(null),
  jobItemId: Id.nullable().default(null),
  /** Tasks of the same job that must be done first. */
  dependsOn: z.array(Id).max(20).default([]),
});
export const TaskSchema = withRow(TaskInputSchema).extend({
  jobId: Id,
  status: TaskStatusSchema,
  completedAt: Timestamp.nullable(),
  /** A task it depends on is still open. */
  blocked: z.boolean(),
});

export const WO_KINDS = ['measure', 'install', 'service'] as const;
export const WorkOrderKindSchema = z.enum(WO_KINDS);
export const WO_STATUSES = ['DRAFT', 'ISSUED', 'COMPLETED', 'CANCELLED'] as const;
export const WorkOrderStatusSchema = z.enum(WO_STATUSES);
export const WorkOrderInputSchema = z.object({
  kind: WorkOrderKindSchema,
  /** Empty means every item of the job. */
  jobItemIds: z.array(Id).default([]),
  scheduledFor: DateOnly.nullable().default(null),
  notes: z.string().max(10_000).default(''),
});
export const WorkOrderSchema = withRow(WorkOrderInputSchema).extend({
  jobId: Id,
  number: z.string(),
  status: WorkOrderStatusSchema,
  issuedAt: Timestamp.nullable(),
  completedAt: Timestamp.nullable(),
});

export const JobDetailSchema = JobSchema.extend({
  items: z.array(JobItemSchema),
  quotes: z.array(QuoteSummarySchema),
  // TODO(Task 5): required once the jobs service returns them.
  tasks: z.array(TaskSchema).optional(),
  workOrders: z.array(WorkOrderSchema).optional(),
  purchaseOrders: z.array(PurchaseOrderSummarySchema).optional(),
  progress: JobProgressSchema.optional(),
});

// Quote write bodies: every one carries the quote's `version`.
export const VersionSchema = z.object({ version: Version });
export const QuoteHeaderUpdateSchema = z.object({
  version: Version,
  coverNote: z.string().max(10_000),
  terms: z.string().max(20_000),
  presentation: PresentationSchema,
  validDays: Days(365),
});
export const OptionWriteSchema = z.object({ version: Version, label: Name.max(200) });
export const LineCreateSchema = z.object({ version: Version, line: LineInputSchema });
export const LineUpdateSchema = z.object({
  version: Version,
  qty: Qty,
  description: Name.optional(),
  unitPrice: MoneySchema.optional(),
  taxCodeIds: TaxCodeIds.optional(),
});
export const QuoteLoseSchema = z.object({ version: Version, reason: Name.max(2000) });

export const PortalLinkSchema = z.object({ url: z.url(), expiresAt: Timestamp });

/**
 * What the customer sees: frozen at send, the only source for the portal and the PDF.
 * Strict at every level, so a `cost` or margin key anywhere fails to parse.
 */
const SnapMoney = MoneySchema.strict();
export const QuoteSnapshotSchema = z.strictObject({
  number: z.string(),
  revNo: z.int().positive(),
  issuedAt: Timestamp,
  expiresAt: Timestamp,
  units: UnitsSchema,
  customer: z.strictObject({
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    billingAddress: z.string(),
  }),
  site: z.strictObject({ address: z.string() }).nullable(),
  jobTitle: z.string(),
  coverNote: z.string(),
  terms: z.string(),
  presentation: PresentationSchema.strict(),
  options: z.array(
    z.strictObject({
      id: Id,
      label: z.string(),
      lines: z.array(
        z.strictObject({
          description: z.string(),
          qty: Qty,
          unitPrice: SnapMoney,
          amount: SnapMoney,
          dimensions: z.array(z.strictObject(Dimensions)),
        }),
      ),
      subtotal: SnapMoney,
      taxes: z.array(
        z.strictObject({ code: z.string(), name: z.string(), rateBp: BpSchema, amount: SnapMoney }),
      ),
      total: SnapMoney,
    }),
  ),
});
export const SendResultSchema = z.object({ quote: QuoteSchema, portalUrl: z.url() });

// Portal (public, keyed by the link's token)
export const PortalQuoteSchema = z.object({
  company: z.object({
    name: z.string().nullable(),
    logoUrl: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    gstNumber: z.string().nullable(),
  }),
  quote: QuoteSnapshotSchema,
  status: QuoteStatusSchema,
  canAccept: z.boolean(),
  acceptedOptionId: Id.nullable(),
  acceptedName: z.string().nullable(),
});
export const PortalAcceptSchema = z.object({
  optionId: Id,
  name: z.string().trim().min(2, 'Type your full name').max(200),
  notes: z.string().max(2000).default(''),
});
export const PortalDeclineSchema = z.object({ reason: z.string().max(2000).default('') });
export const PortalQuestionSchema = z.object({
  message: z.string().trim().min(1, 'Required').max(2000),
  name: z.string().trim().max(200).default(''),
});

export type CustomStatusInput = z.infer<typeof CustomStatusInputSchema>;
export type CustomStatus = z.infer<typeof CustomStatusSchema>;
export type JobStatusView = z.infer<typeof JobStatusViewSchema>;
export type TaskStatus = z.infer<typeof TaskStatusSchema>;
export type TaskInput = z.infer<typeof TaskInputSchema>;
export type Task = z.infer<typeof TaskSchema>;
export type WorkOrderKind = z.infer<typeof WorkOrderKindSchema>;
export type WorkOrderStatus = z.infer<typeof WorkOrderStatusSchema>;
export type WorkOrderInput = z.infer<typeof WorkOrderInputSchema>;
export type WorkOrder = z.infer<typeof WorkOrderSchema>;
export type JobInput = z.infer<typeof JobInputSchema>;
export type Job = z.infer<typeof JobSchema>;
export type JobItemInput = z.infer<typeof JobItemInputSchema>;
export type JobItem = z.infer<typeof JobItemSchema>;
export type JobDetail = z.infer<typeof JobDetailSchema>;
export type QuotingSettings = z.infer<typeof QuotingSettingsSchema>;
export type QuoteStatus = z.infer<typeof QuoteStatusSchema>;
export type QuoteFlag = z.infer<typeof QuoteFlagSchema>;
export type Presentation = z.infer<typeof PresentationSchema>;
export type LineInput = z.infer<typeof LineInputSchema>;
export type Line = z.infer<typeof LineSchema>;
export type OptionTotals = z.infer<typeof OptionTotalsSchema>;
export type Option = z.infer<typeof OptionSchema>;
export type Revision = z.infer<typeof RevisionSchema>;
export type Acceptance = z.infer<typeof AcceptanceSchema>;
export type Quote = z.infer<typeof QuoteSchema>;
export type QuoteSummary = z.infer<typeof QuoteSummarySchema>;
export type QuoteHeaderUpdate = z.infer<typeof QuoteHeaderUpdateSchema>;
export type OptionWrite = z.infer<typeof OptionWriteSchema>;
export type LineCreate = z.infer<typeof LineCreateSchema>;
export type LineUpdate = z.infer<typeof LineUpdateSchema>;
export type QuoteLose = z.infer<typeof QuoteLoseSchema>;
export type SendResult = z.infer<typeof SendResultSchema>;
export type PortalLink = z.infer<typeof PortalLinkSchema>;
export type QuoteSnapshot = z.infer<typeof QuoteSnapshotSchema>;
export type PortalQuote = z.infer<typeof PortalQuoteSchema>;
export type PortalAccept = z.infer<typeof PortalAcceptSchema>;
export type PortalDecline = z.infer<typeof PortalDeclineSchema>;
export type PortalQuestion = z.infer<typeof PortalQuestionSchema>;
