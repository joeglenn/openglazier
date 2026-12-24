import type {
  InvoiceKind,
  LedgerDocumentRow,
  LedgerPaymentRow,
  LedgerTaxRow,
  PaymentMethod,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { dateOnly } from '../domain/invoice.js';

type Db = Tx | PrismaClient;
const money = (c: bigint) => ({ cents: c.toString() });

/** Issued invoices and credit notes with `issued_on` in [from, to] (`v_billing_documents`). */
export async function ledgerDocuments(
  db: Db,
  from: string,
  to: string,
): Promise<LedgerDocumentRow[]> {
  const rows = await db.$queryRaw<
    {
      id: string;
      number: string;
      kind: InvoiceKind;
      issued_on: Date;
      due_on: Date | null;
      job_number: string;
      customer_name: string;
      credited_number: string | null;
      subtotal_cents: bigint;
      tax_cents: bigint;
      total_cents: bigint;
    }[]
  >`SELECT * FROM v_billing_documents WHERE issued_on BETWEEN ${from}::date AND ${to}::date ORDER BY issued_on, number`;
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    kind: r.kind,
    issuedOn: dateOnly(r.issued_on),
    dueOn: r.due_on && dateOnly(r.due_on),
    jobNumber: r.job_number,
    customerName: r.customer_name,
    creditedNumber: r.credited_number,
    subtotal: money(r.subtotal_cents),
    tax: money(r.tax_cents),
    total: money(r.total_cents),
  }));
}

/** Per-code tax rows of those documents (`v_billing_tax_lines`). */
export async function ledgerTaxLines(db: Db, from: string, to: string): Promise<LedgerTaxRow[]> {
  const rows = await db.$queryRaw<
    {
      document_id: string;
      number: string;
      issued_on: Date;
      tax_code: string;
      name: string;
      rate_bp: number;
      taxable_cents: bigint;
      tax_cents: bigint;
    }[]
  >`SELECT * FROM v_billing_tax_lines WHERE issued_on BETWEEN ${from}::date AND ${to}::date ORDER BY issued_on, number, tax_code`;
  return rows.map((r) => ({
    documentId: r.document_id,
    number: r.number,
    issuedOn: dateOnly(r.issued_on),
    taxCode: r.tax_code,
    name: r.name,
    rateBp: String(r.rate_bp),
    taxable: money(r.taxable_cents),
    tax: money(r.tax_cents),
  }));
}

/** Payments (received_on) and refunds (refunded_on, negative) in [from, to] (`v_billing_payments`). */
export async function ledgerPayments(
  db: Db,
  from: string,
  to: string,
): Promise<LedgerPaymentRow[]> {
  const rows = await db.$queryRaw<
    {
      id: string;
      kind: 'payment' | 'refund';
      on: Date;
      invoice_number: string;
      customer_name: string;
      method: PaymentMethod;
      amount_cents: bigint;
      surcharge_cents: bigint;
      provider_ref: string | null;
    }[]
  >`SELECT * FROM v_billing_payments WHERE "on" BETWEEN ${from}::date AND ${to}::date ORDER BY "on", invoice_number, kind`;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    on: dateOnly(r.on),
    invoiceNumber: r.invoice_number,
    customerName: r.customer_name,
    method: r.method,
    amount: money(r.amount_cents),
    surcharge: money(r.surcharge_cents),
    providerRef: r.provider_ref,
  }));
}

/** Balance per issued non-credit invoice as of a local date: documents issued, and payments, refunds and credit notes dated, on or before it. */
export async function openBalances(
  db: Db,
  asOf: string,
): Promise<{ invoiceId: string; customerId: string; dueOn: string; balance: Money }[]> {
  const rows = await db.$queryRaw<
    { id: string; customer_id: string; due_on: Date; balance: bigint }[]
  >`SELECT i.id, i.customer_id, i.due_on, (i.total_cents
      - COALESCE((SELECT sum(p.amount_cents) FROM payments p
                  WHERE p.invoice_id = i.id AND p.received_on <= ${asOf}::date), 0)
      + COALESCE((SELECT sum(r.amount_cents) FROM refunds r JOIN payments p ON p.id = r.payment_id
                  WHERE p.invoice_id = i.id AND r.refunded_on <= ${asOf}::date), 0)
      + COALESCE((SELECT sum(c.total_cents) FROM invoices c
                  WHERE c.credited_invoice_id = i.id AND c.issued_at IS NOT NULL
                    AND c.issued_on <= ${asOf}::date), 0))::bigint AS balance
    FROM invoices i
    WHERE i.kind <> 'credit' AND i.issued_at IS NOT NULL AND i.issued_on <= ${asOf}::date
    ORDER BY i.due_on, i.number`;
  return rows.map((r) => ({
    invoiceId: r.id,
    customerId: r.customer_id,
    dueOn: dateOnly(r.due_on),
    balance: Money.cents(r.balance),
  }));
}
