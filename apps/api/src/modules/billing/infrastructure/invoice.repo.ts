import {
  BILLING_DEFAULTS,
  BillingSettingsSchema,
  invoiceStatus,
  PresentationSchema,
  type BillingSettings,
  type DocumentTotals,
  type Invoice,
  type InvoiceKind,
  type InvoiceWarning,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { documentTotals, type BillLine, type TaxCode } from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError } from '../../../shared/errors.js';
import { todayIn } from '../../../shared/today.js';
import { dateOnly, daysBetween } from '../domain/invoice.js';

type Db = Tx | PrismaClient;

export const INVOICE_INCLUDE = {
  job: { select: { number: true, title: true, site: { select: { address: true } } } },
  customer: {
    select: {
      name: true,
      email: true,
      phoneE164: true,
      billingAddress: true,
      termsDays: true,
      creditLimitCents: true,
      province: true,
      stripeCustomerId: true,
    },
  },
  quoteRevision: { select: { quote: { select: { number: true } } } },
  creditedInvoice: { select: { number: true, totalCents: true, issuedAt: true } },
  lines: { orderBy: { sort: 'asc' } },
  taxLines: { orderBy: { code: 'asc' } },
} as const satisfies Prisma.InvoiceInclude;

export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;
export type LineRow = InvoiceRow['lines'][number];
export interface TaxCodeRow extends TaxCode {
  readonly code: string;
  readonly active: boolean;
}

export async function loadInvoice(db: Db, id: string): Promise<InvoiceRow> {
  const row = await db.invoice.findUnique({ where: { id }, include: INVOICE_INCLUDE });
  if (row === null) throw new NotFoundError('Invoice', id);
  return row;
}

export async function taxCodes(db: Db): Promise<Map<string, TaxCodeRow>> {
  const rows = await db.taxCode.findMany();
  return new Map(rows.map((c) => [c.id, { ...c, rateBp: BigInt(c.rateBp) }]));
}

export const codesOf = (
  ids: readonly string[],
  codes: ReadonlyMap<string, TaxCodeRow>,
): TaxCodeRow[] =>
  ids.map((id) => {
    const c = codes.get(id);
    if (c === undefined) throw new Error(`tax code ${id} is gone`);
    return c;
  });

export function billLines(
  lines: readonly Pick<
    LineRow,
    'description' | 'qty' | 'unitPriceCents' | 'taxCodeIds' | 'sourceInvoiceId'
  >[],
  codes: ReadonlyMap<string, TaxCodeRow>,
): BillLine[] {
  return lines.map((l) => ({
    description: l.description,
    qty: l.qty,
    unitPrice: Money.cents(l.unitPriceCents),
    taxCodes: codesOf(l.taxCodeIds, codes),
    sourceInvoiceId: l.sourceInvoiceId,
  }));
}

export async function readBillingSettings(db: Db): Promise<BillingSettings> {
  const row = await db.instanceSettings.findFirst({ select: { billing: true } });
  return BillingSettingsSchema.parse({ ...BILLING_DEFAULTS, ...(row?.billing as object | null) });
}

/** Σ payments − refunds and Σ |issued credit notes| per document, from `v_invoice_balance`. */
export async function balances(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, { paid: bigint; credited: bigint }>> {
  const rows = await db.$queryRaw<{ invoice_id: string; paid: bigint; credited: bigint }[]>`
    SELECT invoice_id, paid_cents::bigint AS paid, credited_cents::bigint AS credited
    FROM v_invoice_balance WHERE invoice_id = ANY(${[...ids]}::uuid[])`;
  return new Map(rows.map((r) => [r.invoice_id, { paid: r.paid, credited: r.credited }]));
}

/** Each customer's open balance: issued invoices (not credit notes), total − paid − credited. */
async function customerOpen(db: Db, customerIds: readonly string[]): Promise<Map<string, bigint>> {
  const rows = await db.$queryRaw<{ customer_id: string; open: bigint }[]>`
    SELECT customer_id, sum(total_cents - paid_cents - credited_cents)::bigint AS open
    FROM v_invoice_balance
    WHERE customer_id = ANY(${[...customerIds]}::uuid[]) AND kind <> 'credit' AND issued_at IS NOT NULL
    GROUP BY customer_id`;
  return new Map(rows.map((r) => [r.customer_id, r.open]));
}

const money = (c: bigint) => ({ cents: c.toString() });

function totalsOf(row: InvoiceRow, codes: ReadonlyMap<string, TaxCodeRow>): DocumentTotals {
  if (row.issuedAt !== null) {
    return {
      subtotal: money(row.subtotalCents),
      taxes: row.taxLines.map((t) => ({
        taxCodeId: t.taxCodeId,
        code: t.code,
        name: t.name,
        rateBp: String(t.rateBp),
        taxable: money(t.taxableCents),
        amount: money(t.taxCents),
      })),
      total: money(row.totalCents),
    };
  }
  const t = documentTotals(billLines(row.lines, codes));
  return {
    subtotal: t.subtotal.toJSON(),
    taxes: t.taxes.map((x) => {
      const c = codes.get(x.code.id);
      return {
        taxCodeId: x.code.id,
        code: c?.code ?? '',
        name: x.code.name,
        rateBp: String(x.code.rateBp),
        taxable: x.taxable.toJSON(),
        amount: x.amount.toJSON(),
      };
    }),
    total: t.total.toJSON(),
  };
}

/** The api's Invoice for each row: totals, balances, status, overdue and warnings. */
export async function toInvoices(
  db: Db,
  rows: readonly InvoiceRow[],
  now: Date,
): Promise<Invoice[]> {
  if (rows.length === 0) return [];
  const codes = await taxCodes(db);
  const paid = await balances(
    db,
    rows.map((r) => r.id),
  );
  const open = await customerOpen(db, [...new Set(rows.map((r) => r.customerId))]);
  const profile = await db.companyProfile.findFirst({
    select: { timezone: true, gstNumber: true },
  });
  const today = todayIn(profile?.timezone ?? 'America/Edmonton', now);
  return rows.map((row) => {
    const totals = totalsOf(row, codes);
    const total = BigInt(totals.total.cents);
    const b = paid.get(row.id) ?? { paid: 0n, credited: 0n };
    const balance = total - b.paid - b.credited;
    const issued = row.issuedAt !== null;
    const kind = row.kind as InvoiceKind;
    const overdue = row.overdueAt !== null && row.overdueAt <= now && balance > 0n;
    const dueOn = row.dueOn && dateOnly(row.dueOn);
    const customerOwes =
      (open.get(row.customerId) ?? 0n) + (!issued && kind !== 'credit' ? total : 0n);
    const limit = row.customer.creditLimitCents;
    const warnings: InvoiceWarning[] = [
      ...(kind !== 'credit' && limit !== null && customerOwes > limit
        ? (['CREDIT_LIMIT_EXCEEDED'] as const)
        : []),
      ...(totals.taxes.some((t) => BigInt(t.amount.cents) !== 0n) && !profile?.gstNumber
        ? (['GST_NUMBER_MISSING'] as const)
        : []),
      ...(issued && kind !== 'credit' && balance < 0n ? (['CREDIT_OWING'] as const) : []),
    ];
    return {
      id: row.id,
      version: row.version,
      jobId: row.jobId,
      jobNumber: row.job.number,
      customerId: row.customerId,
      customerName: row.customer.name,
      kind,
      number: row.number,
      status: invoiceStatus({ issued, kind, total, paid: b.paid, credited: b.credited }),
      overdue,
      daysOverdue: overdue && dueOn ? daysBetween(dueOn, today) : 0,
      issuedOn: row.issuedOn && dateOnly(row.issuedOn),
      dueOn,
      quoteNumber: row.quoteRevision?.quote.number ?? null,
      creditedInvoiceId: row.creditedInvoiceId,
      presentation: PresentationSchema.parse(row.presentation),
      terms: row.terms,
      notes: row.notes,
      lines: row.lines.map((l) => ({
        id: l.id,
        description: l.description,
        qty: l.qty,
        unitPrice: money(l.unitPriceCents),
        taxCodeIds: l.taxCodeIds,
        amount: money(l.amountCents),
        sourceInvoiceId: l.sourceInvoiceId,
        // Our own column: `{ widthTicks, heightTicks }[]`.
        dimensions: l.dimensions as { widthTicks: number; heightTicks: number }[],
      })),
      totals,
      paid: money(b.paid),
      credited: money(b.credited),
      balance: money(balance),
      warnings,
    };
  });
}
