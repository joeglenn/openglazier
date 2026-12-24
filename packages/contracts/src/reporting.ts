import { z } from 'zod';
import { BpSchema, MoneySchema } from './catalog.js';
import { CustomerTypeSchema, LeadSourceSchema } from './crm.js';
import { JobAutoStatusSchema, QuoteStatusSchema } from './sales.js';

/** Zod mirror of docs/contracts/reporting.md v1.1: the dashboard and the reports. Routes are relative to `/api`. */

export const DASHBOARD_CARDS = [
  'quotes-follow-up',
  'install-ready',
  'awaiting-delivery',
  'overdue-pos',
  'ready-to-invoice',
  'overdue-invoices',
  'tasks-due',
  // Appended, so saved orders keep theirs.
  'low-stock',
] as const;
export const DashboardCardIdSchema = z.enum(DASHBOARD_CARDS);

export const DashboardSettingsSchema = z.object({
  /** Duplicates are dropped and missing cards appended, so the result is always a permutation. */
  order: z.array(DashboardCardIdSchema).transform((o) => [...new Set([...o, ...DASHBOARD_CARDS])]),
  hidden: z.array(DashboardCardIdSchema),
});

export const DashboardItemSchema = z.object({
  kind: z.enum(['job', 'quote', 'po', 'task', 'hardware']),
  id: z.uuid(),
  label: z.string(),
  sub: z.string(),
  /** A timestamp, or a `YYYY-MM-DD` date for due and expected dates. */
  since: z.string().nullable(),
  href: z.string(),
});
export const DashboardSchema = z.object({
  cards: z.array(
    z.object({
      id: DashboardCardIdSchema,
      title: z.string(),
      count: z.int().nonnegative(),
      items: z.array(DashboardItemSchema).max(20),
      /** Only on `overdue-pos`: counts by supplier. */
      groups: z.array(z.object({ label: z.string(), count: z.int().nonnegative() })).optional(),
    }),
  ),
});

export type DashboardCardId = z.infer<typeof DashboardCardIdSchema>;
export type DashboardSettings = z.infer<typeof DashboardSettingsSchema>;
export type DashboardItem = z.infer<typeof DashboardItemSchema>;
export type Dashboard = z.infer<typeof DashboardSchema>;

// v1.1 (Phase 10): the six reports. Money is cents, rates are basis points, null when the denominator is 0.
const DateOnly = z.iso.date();
const Minutes = z.int();
const Rate = BpSchema.nullable();
const MAX_DAYS = 1096;
interface Span {
  from: string;
  to: string;
}
const span = (p: Span) => (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000;
// A malformed date (span NaN) is already reported by its own field, so the period checks pass it.
const ordered = (p: Span) => !(span(p) < 0);
const withinMax = (p: Span) => !(span(p) >= MAX_DAYS);
const ORDERED = { path: ['to'], error: 'The end is before the start' };
const WITHIN_MAX = { path: ['to'], error: 'At most three years' };

export const ReportPeriodSchema = z
  .object({ from: DateOnly, to: DateOnly })
  .refine(ordered, ORDERED)
  .refine(withinMax, WITHIN_MAX);
export const JOB_DATE_BY = ['accepted', 'installed', 'invoiced', 'paid'] as const;
export const JobReportQuerySchema = z
  .object({ from: DateOnly, to: DateOnly, dateBy: z.enum(JOB_DATE_BY).default('accepted') })
  .refine(ordered, ORDERED)
  .refine(withinMax, WITHIN_MAX);
export const CashFlowQuerySchema = z.object({
  /** Default: the company's today. */
  asOf: DateOnly.optional(),
  weeks: z.coerce.number().pipe(z.int().min(1).max(26)).default(13),
});
export const SourceKeySchema = z.enum([...LeadSourceSchema.options, 'none']);

export const CostSplitSchema = z.object({
  glass: MoneySchema,
  hardware: MoneySchema,
  labour: MoneySchema,
  other: MoneySchema,
  total: MoneySchema,
});
export const JobPnlSchema = z.object({
  jobId: z.uuid(),
  number: z.string(),
  title: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  jobType: z.string(),
  source: SourceKeySchema,
  status: JobAutoStatusSchema,
  /** The local date of the `dateBy` milestone. */
  on: DateOnly,
  quoted: z.object({ sell: MoneySchema, cost: CostSplitSchema, minutes: Minutes, marginBp: Rate }),
  /** Pre-tax, net of credit notes. */
  invoiced: MoneySchema,
  actual: z.object({ cost: CostSplitSchema, minutes: Minutes, marginBp: Rate }),
});
export const PnlGroupSchema = z.object({
  key: z.string(),
  label: z.string(),
  jobs: z.int(),
  marginJobs: z.int(),
  quotedSell: MoneySchema,
  quotedCost: MoneySchema,
  quotedMarginBp: Rate,
  invoiced: MoneySchema,
  actualCost: MoneySchema,
  actualMarginBp: Rate,
  quotedMinutes: Minutes,
  actualMinutes: Minutes,
});
export const JobReportSchema = z.object({
  jobs: z.array(JobPnlSchema),
  byType: z.array(PnlGroupSchema),
  byCustomer: z.array(PnlGroupSchema),
  bySource: z.array(PnlGroupSchema),
  totals: PnlGroupSchema,
});

export const QuoteReportRowSchema = z.object({
  quoteId: z.uuid(),
  number: z.string(),
  jobId: z.uuid(),
  jobNumber: z.string(),
  customerName: z.string(),
  jobType: z.string(),
  source: SourceKeySchema,
  status: QuoteStatusSchema,
  sentOn: DateOnly,
  acceptedOn: DateOnly.nullable(),
  value: MoneySchema,
  lostReason: z.string().nullable(),
  enquiryToSentDays: z.int().nullable(),
  sentToAcceptedDays: z.int().nullable(),
});
export const QuoteOutcomeSchema = z.object({
  key: z.string(),
  label: z.string(),
  sent: z.int(),
  won: z.int(),
  lost: z.int(),
  expired: z.int(),
  cancelled: z.int(),
  open: z.int(),
  wonValue: MoneySchema,
  lostValue: MoneySchema,
  openValue: MoneySchema,
  winRateBp: Rate,
});
export const QuoteReportSchema = z.object({
  quotes: z.array(QuoteReportRowSchema),
  summary: QuoteOutcomeSchema.extend({
    medianEnquiryToSentDays: z.int().nullable(),
    medianSentToAcceptedDays: z.int().nullable(),
  }),
  byType: z.array(QuoteOutcomeSchema),
  bySource: z.array(QuoteOutcomeSchema),
  months: z.array(
    z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      quotesSent: z.int(),
      quotedValue: MoneySchema,
      won: z.int(),
      wonValue: MoneySchema,
      invoiced: MoneySchema,
      received: MoneySchema,
      surcharges: MoneySchema,
    }),
  ),
  forecast: z.object({
    asOf: DateOnly,
    backlog: MoneySchema,
    openPipeline: MoneySchema,
    winRateBp: Rate,
    weightedPipeline: MoneySchema,
    total: MoneySchema,
  }),
});

export const CashFlowSchema = z.object({
  asOf: DateOnly,
  overdue: MoneySchema,
  weeks: z.array(
    z.object({ start: DateOnly, invoices: MoneySchema, accepted: MoneySchema, total: MoneySchema }),
  ),
  later: MoneySchema,
  unscheduled: MoneySchema,
  total: MoneySchema,
  items: z.array(
    z.object({
      kind: z.enum(['invoice', 'accepted']),
      id: z.uuid(),
      label: z.string(),
      jobNumber: z.string(),
      customerName: z.string(),
      expectedOn: DateOnly.nullable(),
      amount: MoneySchema,
      overdue: z.boolean(),
    }),
  ),
});

export const CustomerReportSchema = z.object({
  customers: z.array(
    z.object({
      customerId: z.uuid(),
      name: z.string(),
      type: CustomerTypeSchema,
      jobs: z.int(),
      invoicedJobs: z.int(),
      kind: z.enum(['repeat', 'one-off', 'prospect']),
      firstJobOn: DateOnly.nullable(),
      lastJobOn: DateOnly.nullable(),
      lifetimeValue: MoneySchema,
      invoiced: MoneySchema,
      paid: MoneySchema,
      balance: MoneySchema,
      overdue: MoneySchema,
      paidInvoices: z.int(),
      paidOnTime: z.int(),
      onTimeBp: Rate,
      medianDaysToPay: z.int().nullable(),
    }),
  ),
  summary: z.object({ repeat: z.int(), oneOff: z.int(), prospects: z.int() }),
});

export const SupplierReportSchema = z.object({
  suppliers: z.array(
    z.object({
      supplierId: z.uuid(),
      name: z.string(),
      kind: z.enum(['glass', 'hardware', 'both']),
      leadDays: z.int(),
      pos: z.int(),
      received: z.int(),
      open: z.int(),
      overdueOpen: z.int(),
      onTime: z.int(),
      onTimeBp: Rate,
      medianLeadDays: z.int().nullable(),
      ordered: MoneySchema,
      receivedCost: MoneySchema,
      variance: MoneySchema,
      reworks: z.object({ supplier: z.int(), me: z.int(), site_condition: z.int() }),
    }),
  ),
});

export const VisitReportSchema = z.object({
  visits: z.array(
    z.object({
      visitId: z.uuid(),
      jobId: z.uuid(),
      jobNumber: z.string(),
      kind: z.enum(['measure', 'install', 'service']),
      startsOn: DateOnly,
      crew: z.int(),
      bookedMinutes: Minutes,
      loggedMinutes: Minutes,
      varianceMinutes: Minutes,
      reschedules: z.int(),
    }),
  ),
  totals: z.object({
    visits: z.int(),
    bookedMinutes: Minutes,
    loggedMinutes: Minutes,
    varianceMinutes: Minutes,
    reschedules: z.int(),
    rescheduledVisits: z.int(),
  }),
});

export type ReportPeriod = z.infer<typeof ReportPeriodSchema>;
export type JobReportQuery = z.infer<typeof JobReportQuerySchema>;
export type CashFlowQuery = z.infer<typeof CashFlowQuerySchema>;
export type JobReport = z.infer<typeof JobReportSchema>;
export type QuoteReport = z.infer<typeof QuoteReportSchema>;
export type CashFlow = z.infer<typeof CashFlowSchema>;
export type CustomerReport = z.infer<typeof CustomerReportSchema>;
export type SupplierReport = z.infer<typeof SupplierReportSchema>;
export type VisitReport = z.infer<typeof VisitReportSchema>;
