import { z } from 'zod';
import { UnitsSchema } from './auth-setup.js';
import { BpSchema, MoneySchema, Name, withRow } from './catalog.js';
import { Dimensions, PortalQuoteSchema, PresentationSchema, SnapMoney } from './sales.js';

/**
 * Zod mirror of docs/contracts/billing.md v1: invoices, credit notes, payments, refunds, aging,
 * billing settings, the customer's invoice page and the Phase 11 ledger rows. Routes are relative to `/api`.
 */

const Id = z.uuid();
const Version = z.int().nonnegative();
const DateOnly = z.iso.date();
/** Amounts a customer or the owner enters: whole cents above zero. */
const PositiveMoney = z.object({ cents: z.string().regex(/^[1-9]\d*$/, 'More than zero') });

export const INVOICE_KINDS = ['deposit', 'progress', 'final', 'credit'] as const;
/** `ISSUED` is for credit notes only; overdue is a flag beside the status, not a status. */
export const INVOICE_STATUSES = ['DRAFT', 'OPEN', 'PARTIAL', 'PAID', 'CREDITED', 'ISSUED'] as const;
export const PAYMENT_METHODS = ['card', 'cash', 'cheque', 'etransfer', 'other'] as const;
export const CARD_FUNDING = ['credit', 'debit', 'prepaid', 'unknown'] as const;
export const INVOICE_WARNINGS = [
  'CREDIT_LIMIT_EXCEEDED',
  'GST_NUMBER_MISSING',
  'CREDIT_OWING',
] as const;

const TaxCodeIds = z.array(Id).max(4);
export const InvoiceLineInputSchema = z.object({
  description: Name.max(500),
  qty: z.int().positive(),
  /** May be negative ("Less INV-000012 deposit") only on final and credit documents; the service refines it. */
  unitPrice: MoneySchema,
  taxCodeIds: TaxCodeIds,
});
export const InvoiceLineSchema = InvoiceLineInputSchema.extend({
  id: Id,
  amount: MoneySchema,
  /** The deposit/progress invoice a "Less …" line subtracts. */
  sourceInvoiceId: Id.nullable(),
  dimensions: z.array(z.object(Dimensions)),
});
export const DocumentTotalsSchema = z.object({
  subtotal: MoneySchema,
  taxes: z.array(
    z.object({
      taxCodeId: Id,
      code: z.string(),
      name: z.string(),
      rateBp: BpSchema,
      taxable: MoneySchema,
      amount: MoneySchema,
    }),
  ),
  total: MoneySchema,
});
export const InvoiceSchema = withRow(z.object({})).extend({
  jobId: Id,
  jobNumber: z.string(),
  customerId: Id,
  customerName: z.string(),
  kind: z.enum(INVOICE_KINDS),
  number: z.string().nullable(), // null while DRAFT
  status: z.enum(INVOICE_STATUSES),
  overdue: z.boolean(),
  daysOverdue: z.int().nonnegative(), // 0 unless overdue
  issuedOn: DateOnly.nullable(),
  dueOn: DateOnly.nullable(),
  quoteNumber: z.string().nullable(),
  creditedInvoiceId: Id.nullable(), // credit notes
  presentation: PresentationSchema,
  terms: z.string(),
  notes: z.string(),
  lines: z.array(InvoiceLineSchema),
  totals: DocumentTotalsSchema,
  paid: MoneySchema, // Σ payments − Σ refunds (invoice amounts, no surcharge)
  credited: MoneySchema, // Σ |issued credit notes|
  balance: MoneySchema, // total − paid − credited; negative = credit owing
  warnings: z.array(z.enum(INVOICE_WARNINGS)),
});
export const InvoiceListQuerySchema = z.object({
  status: z.enum(INVOICE_STATUSES).optional(),
  customerId: Id.optional(),
  overdue: z.stringbool().optional(),
  kind: z.enum(INVOICE_KINDS).optional(),
});
const Percent = z.int().min(1).max(10_000);
export const InvoiceCreateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('deposit'), percentBp: Percent }),
  z.object({ kind: z.literal('progress'), percentBp: Percent }),
  z.object({ kind: z.literal('final') }), // no accepted quote → an empty draft for manual lines
]);
export const InvoiceUpdateSchema = z.object({
  version: Version,
  dueOn: DateOnly.nullable(), // null = issue date + customer terms
  presentation: PresentationSchema,
  terms: z.string().max(4000),
  notes: z.string().max(4000),
  lines: z
    .array(InvoiceLineInputSchema.extend({ sourceInvoiceId: Id.nullable().default(null) }))
    .max(200),
});
export const IssueSchema = z.object({ version: Version, email: z.boolean().default(false) });
export const IssueResultSchema = z.object({ invoice: InvoiceSchema, portalUrl: z.url() });
export const CreditNoteCreateSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('full') }), // "Void": the invoice's remaining uncredited total
  // Positive inputs, stored negative.
  z.object({ mode: z.literal('lines'), lines: z.array(InvoiceLineInputSchema).min(1).max(50) }),
]);
export const ManualPaymentSchema = z.object({
  method: z.enum(['cash', 'cheque', 'etransfer', 'other']),
  amount: PositiveMoney,
  receivedOn: DateOnly, // ≤ company today (the service checks)
  reference: z.string().max(100).default(''),
});
export const PaymentSchema = z.object({
  id: Id,
  invoiceId: Id,
  method: z.enum(PAYMENT_METHODS),
  provider: z.enum(['stripe', 'manual']),
  amount: MoneySchema,
  surcharge: MoneySchema,
  cardBrand: z.string().nullable(),
  cardLast4: z.string().nullable(),
  cardFunding: z.enum(CARD_FUNDING).nullable(),
  receivedOn: DateOnly,
  reference: z.string(),
  refunded: MoneySchema, // invoice part
  refundedSurcharge: MoneySchema,
});
/** The invoice part; the prorated surcharge share is added. */
export const RefundCreateSchema = z.object({
  amount: PositiveMoney,
  reason: z.string().max(500).default(''),
});
export const AgingQuerySchema = z.object({ asOf: DateOnly.optional() }); // default company today
export const AGING_BUCKETS = ['current', '1-30', '31-60', '61-90', '91+'] as const;
const Buckets = z.record(z.enum(AGING_BUCKETS), MoneySchema);
export const AgingSchema = z.object({
  asOf: DateOnly,
  totals: Buckets,
  customers: z.array(
    z.object({
      customerId: Id,
      name: z.string(),
      creditLimit: MoneySchema.nullable(),
      buckets: Buckets,
      total: MoneySchema,
    }),
  ),
});
export const SurchargeSettingsSchema = z
  .object({
    enabled: z.boolean(),
    rateBp: z.int().min(1).max(240), // 2.40% is the Visa/Mastercard Canada cap (spec §6 item 6)
    noticeGivenOn: DateOnly.nullable(), // written notice to Stripe and the Mastercard webform
    attestNotified: z.boolean(),
    attestNotQuebec: z.boolean(),
  })
  .refine(
    (s) => !s.enabled || (s.noticeGivenOn !== null && s.attestNotified && s.attestNotQuebec),
    { path: ['enabled'], error: 'Needs the notice date and both confirmations' },
  );
export const BillingSettingsSchema = z.object({
  depositBp: z.int().min(0).max(10_000),
  invoiceTerms: z.string().max(4000),
  presentation: PresentationSchema,
  surcharge: SurchargeSettingsSchema,
});
export type BillingSettings = z.infer<typeof BillingSettingsSchema>;
// SYNTHETIC: deposit and terms wording. TODO(real-data): the owner's deposit and payment terms.
export const BILLING_DEFAULTS: BillingSettings = {
  depositBp: 5000,
  invoiceTerms: 'Payment is due by the due date shown. Thank you for your business.',
  presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
  surcharge: {
    enabled: false,
    rateBp: 240,
    noticeGivenOn: null,
    attestNotified: false,
    attestNotQuebec: false,
  },
};

/** Customer-facing, frozen at issue; strict at every level like QuoteSnapshotSchema (no cost or margin key can parse). */
export const InvoiceSnapshotSchema = z.strictObject({
  number: z.string(),
  kind: z.enum(INVOICE_KINDS),
  issuedOn: DateOnly,
  dueOn: DateOnly.nullable(), // null on credit notes
  termsDays: z.int().min(0),
  units: UnitsSchema,
  customer: z.strictObject({
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    billingAddress: z.string(),
  }),
  site: z.strictObject({ address: z.string() }).nullable(),
  jobTitle: z.string(),
  quoteNumber: z.string().nullable(),
  creditedNumber: z.string().nullable(),
  presentation: PresentationSchema.strict(),
  terms: z.string(),
  notes: z.string(),
  lines: z.array(
    z.strictObject({
      description: z.string(),
      qty: z.int().positive(),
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
  totalInvoicedOnJob: SnapMoney.nullable(), // finals only (plan Review Focus 5)
});

export const PHOTO_TAGS = ['before', 'after', 'other'] as const;
export const PortalInvoiceSchema = z.object({
  company: PortalQuoteSchema.shape.company,
  invoice: InvoiceSnapshotSchema,
  status: z.enum(INVOICE_STATUSES),
  balance: MoneySchema,
  payments: z.array(
    z.object({
      id: Id,
      receivedOn: DateOnly,
      amount: MoneySchema,
      surcharge: MoneySchema,
      method: z.enum(PAYMENT_METHODS),
      cardLast4: z.string().nullable(),
    }),
  ),
  photos: z.array(z.object({ url: z.string(), tag: z.enum(PHOTO_TAGS) })), // show_customer only
  /** null: Stripe not configured, a credit note, or nothing owing. */
  pay: z
    .object({
      publishableKey: z.string(),
      minAmount: MoneySchema,
      customerSessionClientSecret: z.string().nullable(),
      /** null when off or before the 30-day notice period ends. */
      surcharge: z.object({ rateBp: z.int(), notice: z.string() }).nullable(),
    })
    .nullable(),
});
export const PaymentPreviewInputSchema = z.object({
  confirmationTokenId: z.string().regex(/^ctoken_[A-Za-z0-9]+$/),
  amount: PositiveMoney,
});
export const SURCHARGE_REASONS = [
  'APPLIED',
  'DISABLED',
  'NOT_CREDIT',
  'QUEBEC',
  'NO_ADDRESS',
  'NOTICE_PERIOD',
] as const;
export const PaymentPreviewSchema = z.object({
  amount: MoneySchema,
  surcharge: MoneySchema,
  total: MoneySchema,
  funding: z.enum(CARD_FUNDING),
  reason: z.enum(SURCHARGE_REASONS),
  brand: z.string().nullable(),
  last4: z.string().nullable(),
});
/** `surcharge`: the amount the page showed; the server recomputes it (`409 SURCHARGE_CHANGED`). */
export const PayInputSchema = PaymentPreviewInputSchema.extend({ surcharge: MoneySchema });
export const PayResultSchema = z.object({
  status: z.enum(['succeeded', 'processing', 'requires_action']),
  clientSecret: z.string().nullable(),
});

// Phase 11's ledger rows (plan Task 12): signed amounts, company-local dates.
export const LedgerDocumentRowSchema = z.object({
  id: Id,
  number: z.string(),
  kind: z.enum(INVOICE_KINDS),
  issuedOn: DateOnly,
  dueOn: DateOnly.nullable(),
  jobNumber: z.string(),
  customerName: z.string(),
  creditedNumber: z.string().nullable(),
  subtotal: MoneySchema,
  tax: MoneySchema,
  total: MoneySchema,
});
export const LedgerTaxRowSchema = z.object({
  documentId: Id,
  number: z.string(),
  issuedOn: DateOnly,
  taxCode: z.string(),
  name: z.string(),
  rateBp: BpSchema,
  taxable: MoneySchema,
  tax: MoneySchema,
});
export const LedgerPaymentRowSchema = z.object({
  id: Id,
  kind: z.enum(['payment', 'refund']),
  on: DateOnly,
  invoiceNumber: z.string(),
  customerName: z.string(),
  method: z.enum(PAYMENT_METHODS),
  amount: MoneySchema, // refunds negative
  surcharge: MoneySchema,
  providerRef: z.string().nullable(),
});

export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type CardFunding = (typeof CARD_FUNDING)[number];
export type InvoiceWarning = (typeof INVOICE_WARNINGS)[number];
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export type SurchargeReason = (typeof SURCHARGE_REASONS)[number];

export interface InvoiceStatusInput {
  readonly issued: boolean;
  readonly kind: InvoiceKind;
  /** Signed cents: total of the document, Σ payments − Σ refunds, Σ |issued credit notes|. */
  readonly total: bigint;
  readonly paid: bigint;
  readonly credited: bigint;
}
/** Shared by the api and the MSW mock, like `jobStatus`. */
export function invoiceStatus(i: InvoiceStatusInput): InvoiceStatus {
  if (!i.issued) return 'DRAFT';
  if (i.kind === 'credit') return 'ISSUED';
  if (i.total - i.paid - i.credited > 0n) return i.paid > 0n ? 'PARTIAL' : 'OPEN';
  return i.paid > 0n ? 'PAID' : 'CREDITED';
}

export type InvoiceLineInput = z.infer<typeof InvoiceLineInputSchema>;
export type InvoiceLine = z.infer<typeof InvoiceLineSchema>;
export type DocumentTotals = z.infer<typeof DocumentTotalsSchema>;
export type Invoice = z.infer<typeof InvoiceSchema>;
export type InvoiceListQuery = z.infer<typeof InvoiceListQuerySchema>;
export type InvoiceCreate = z.infer<typeof InvoiceCreateSchema>;
export type InvoiceUpdate = z.infer<typeof InvoiceUpdateSchema>;
export type Issue = z.infer<typeof IssueSchema>;
export type IssueResult = z.infer<typeof IssueResultSchema>;
export type CreditNoteCreate = z.infer<typeof CreditNoteCreateSchema>;
export type ManualPayment = z.infer<typeof ManualPaymentSchema>;
export type Payment = z.infer<typeof PaymentSchema>;
export type RefundCreate = z.infer<typeof RefundCreateSchema>;
export type AgingQuery = z.infer<typeof AgingQuerySchema>;
export type Aging = z.infer<typeof AgingSchema>;
export type SurchargeSettings = z.infer<typeof SurchargeSettingsSchema>;
export type InvoiceSnapshot = z.infer<typeof InvoiceSnapshotSchema>;
export type PortalInvoice = z.infer<typeof PortalInvoiceSchema>;
export type PaymentPreviewInput = z.infer<typeof PaymentPreviewInputSchema>;
export type PaymentPreview = z.infer<typeof PaymentPreviewSchema>;
export type PayInput = z.infer<typeof PayInputSchema>;
export type PayResult = z.infer<typeof PayResultSchema>;
export type LedgerDocumentRow = z.infer<typeof LedgerDocumentRowSchema>;
export type LedgerTaxRow = z.infer<typeof LedgerTaxRowSchema>;
export type LedgerPaymentRow = z.infer<typeof LedgerPaymentRowSchema>;
