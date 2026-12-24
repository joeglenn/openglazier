import { z } from 'zod';
import {
  AGING_BUCKETS,
  LedgerDocumentRowSchema,
  LedgerPaymentRowSchema,
  PAYMENT_METHODS,
} from './billing.js';
import { BpSchema, MoneySchema } from './catalog.js';

/** Zod mirror of docs/contracts/accountant.md v1: the accountant export (I13). Routes are relative to `/api`. */

const DateOnly = z.iso.date();

/** The CSV files, as their route names. */
export const ACCOUNTANT_FILES = [
  'gst-summary.csv',
  'invoices.csv',
  'credit-notes.csv',
  'payments.csv',
  'aging.csv',
] as const;
export const AccountantFileParamsSchema = z.object({ file: z.enum(ACCOUNTANT_FILES) });

/** Both dates or neither (then the api answers the previous calendar quarter in company time). */
export const AccountantQuerySchema = z
  .object({ from: DateOnly.optional(), to: DateOnly.optional() })
  .refine((q) => (q.from === undefined) === (q.to === undefined), {
    path: ['to'],
    error: 'Send both from and to, or neither',
  })
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, {
    path: ['to'],
    error: 'On or after the start date',
  });

const Totals = z.object({ subtotal: MoneySchema, tax: MoneySchema, total: MoneySchema });
const TaxPair = z.object({ taxable: MoneySchema, tax: MoneySchema });
export const AGING_ROW_BUCKETS = [...AGING_BUCKETS, 'credit'] as const;

export const GstCodeRowSchema = z.object({
  code: z.string(),
  name: z.string(),
  rateBp: BpSchema,
  invoices: TaxPair,
  creditNotes: TaxPair,
  net: TaxPair,
});

export const AgingRowSchema = z.object({
  invoiceId: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  issuedOn: DateOnly,
  dueOn: DateOnly,
  bucket: z.enum(AGING_ROW_BUCKETS),
  balance: MoneySchema,
});

export const AccountantExportSchema = z.object({
  from: DateOnly,
  to: DateOnly,
  timezone: z.string(),
  generatedAt: z.iso.datetime(),
  gst: z.object({
    codes: z.array(GstCodeRowSchema),
    /** Suggestions for a regular-method return; the accountant decides (accountant.md). */
    line101: MoneySchema,
    line103: MoneySchema,
    line107: MoneySchema,
    netTax: MoneySchema,
    /** Σ GST-included document totals, for a Quick Method filer. */
    quickMethodBase: MoneySchema,
    /** Net card surcharges (payments − refunds): exempt, never taxed (CRA GI-200). */
    surcharges: MoneySchema,
  }),
  invoices: z.object({ rows: z.array(LedgerDocumentRowSchema), totals: Totals }),
  creditNotes: z.object({ rows: z.array(LedgerDocumentRowSchema), totals: Totals }),
  payments: z.object({
    rows: z.array(LedgerPaymentRowSchema),
    totals: z.object({ amount: MoneySchema, surcharge: MoneySchema, charged: MoneySchema }),
    byMethod: z.array(
      z.object({ method: z.enum(PAYMENT_METHODS), amount: MoneySchema, surcharge: MoneySchema }),
    ),
  }),
  aging: z.object({
    asOf: DateOnly,
    rows: z.array(AgingRowSchema),
    totals: z.record(z.enum(AGING_BUCKETS), MoneySchema),
    creditOwing: MoneySchema,
  }),
  ties: z.object({
    openingAr: MoneySchema,
    documents: MoneySchema,
    payments: MoneySchema,
    closingAr: MoneySchema,
    rollForward: z.boolean(),
    documentTotals: z.boolean(),
    taxLines: z.boolean(),
    aging: z.boolean(),
  }),
});

export type AccountantFile = (typeof ACCOUNTANT_FILES)[number];
export type AccountantQuery = z.infer<typeof AccountantQuerySchema>;
export type AccountantExport = z.infer<typeof AccountantExportSchema>;
export type AgingRowBucket = (typeof AGING_ROW_BUCKETS)[number];
