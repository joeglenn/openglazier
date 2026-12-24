import {
  AGING_BUCKETS,
  PAYMENT_METHODS,
  addDays,
  type AccountantExport,
  type AgingBucket,
  type LedgerDocumentRow,
  type LedgerPaymentRow,
  type LedgerTaxRow,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { agingBucket } from './billing.js';

/** An issued invoice's balance on the export's last day, with what the aging list prints. */
export interface ClosingBalance {
  readonly invoiceId: string;
  readonly number: string;
  readonly customerName: string;
  readonly issuedOn: string;
  readonly dueOn: string;
  readonly balance: Money;
}

export interface AccountantInput {
  readonly from: string;
  readonly to: string;
  readonly timezone: string;
  readonly generatedAt: string;
  /** Issued invoices and credit notes with `issued_on` in [from, to], in ledger order. */
  readonly documents: readonly LedgerDocumentRow[];
  readonly taxLines: readonly LedgerTaxRow[];
  /** Payments and refunds (negative) dated in [from, to]. */
  readonly payments: readonly LedgerPaymentRow[];
  /** Σ balances of the issued invoices on the day before `from`. */
  readonly openingAr: Money;
  /** Every issued invoice's balance on `to` (zero and negative included). */
  readonly closing: readonly ClosingBalance[];
}

const m = (x: { readonly cents: string }): Money => Money.cents(BigInt(x.cents));
const sum = <T>(xs: readonly T[], f: (x: T) => Money): Money =>
  xs.reduce((s, x) => s.add(f(x)), Money.zero());

/** The calendar quarter before the one `today` (company-local YYYY-MM-DD) falls in. */
export function previousQuarter(today: string): { from: string; to: string } {
  const year = Number(today.slice(0, 4));
  const start = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  const [y, mo] = start === 1 ? [year - 1, 10] : [year, start - 3];
  return {
    from: `${String(y)}-${pad(mo)}-01`,
    to: addDays(`${String(year)}-${pad(start)}-01`, -1),
  };
}

/** The period's export and its four ties. Sums stored cents only: nothing is re-rounded. */
export function accountantExport(i: AccountantInput): AccountantExport {
  const invoices = i.documents.filter((d) => d.kind !== 'credit');
  const credits = i.documents.filter((d) => d.kind === 'credit');
  const creditIds = new Set(credits.map((d) => d.id));
  const isCredit = (t: LedgerTaxRow) => creditIds.has(t.documentId);
  const totals = (ds: readonly LedgerDocumentRow[]) => ({
    subtotal: sum(ds, (d) => m(d.subtotal)).toJSON(),
    tax: sum(ds, (d) => m(d.tax)).toJSON(),
    total: sum(ds, (d) => m(d.total)).toJSON(),
  });
  const pair = (ts: readonly LedgerTaxRow[]) => ({
    taxable: sum(ts, (t) => m(t.taxable)).toJSON(),
    tax: sum(ts, (t) => m(t.tax)).toJSON(),
  });

  // One row per code, rate and name as printed on the documents: a rate change is two rows.
  const groups = new Map<
    string,
    { code: string; name: string; rateBp: string; rows: LedgerTaxRow[] }
  >();
  for (const t of i.taxLines) {
    const k = [t.taxCode, t.rateBp, t.name].join('\u0000');
    const g = groups.get(k) ?? { code: t.taxCode, name: t.name, rateBp: t.rateBp, rows: [] };
    g.rows.push(t);
    groups.set(k, g);
  }
  const codes = [...groups.values()]
    .sort((a, b) => a.code.localeCompare(b.code) || Number(a.rateBp) - Number(b.rateBp))
    .map(({ rows, ...g }) => ({
      ...g,
      invoices: pair(rows.filter((t) => !isCredit(t))),
      creditNotes: pair(rows.filter(isCredit)),
      net: pair(rows),
    }));

  const invoiceTax = sum(
    i.taxLines.filter((t) => !isCredit(t)),
    (t) => m(t.tax),
  );
  const creditTax = sum(i.taxLines.filter(isCredit), (t) => m(t.tax)); // ≤ 0
  const documentTax = sum(i.documents, (d) => m(d.tax));
  const subtotal = sum(i.documents, (d) => m(d.subtotal));
  const documents = sum(i.documents, (d) => m(d.total));
  const paid = sum(i.payments, (p) => m(p.amount));
  const surcharges = sum(i.payments, (p) => m(p.surcharge));

  const buckets = Object.fromEntries(AGING_BUCKETS.map((b) => [b, Money.zero()])) as Record<
    AgingBucket,
    Money
  >;
  const open = i.closing.filter((c) => !c.balance.isZero());
  const rows = open.map(({ balance, ...rest }) => {
    const bucket = balance.isNegative() ? ('credit' as const) : agingBucket(rest.dueOn, i.to);
    if (bucket !== 'credit') buckets[bucket] = buckets[bucket].add(balance);
    return { ...rest, bucket, balance: balance.toJSON() };
  });
  const creditOwing = sum(
    open.filter((c) => c.balance.isNegative()),
    (c) => c.balance,
  );
  const closingAr = sum(i.closing, (c) => c.balance);

  return {
    from: i.from,
    to: i.to,
    timezone: i.timezone,
    generatedAt: i.generatedAt,
    gst: {
      codes,
      line101: subtotal.add(surcharges).toJSON(),
      line103: invoiceTax.toJSON(),
      line107: creditTax.neg().toJSON(),
      netTax: invoiceTax.add(creditTax).toJSON(),
      quickMethodBase: documents.toJSON(),
      surcharges: surcharges.toJSON(),
    },
    invoices: { rows: invoices, totals: totals(invoices) },
    creditNotes: { rows: credits, totals: totals(credits) },
    payments: {
      rows: [...i.payments],
      totals: {
        amount: paid.toJSON(),
        surcharge: surcharges.toJSON(),
        charged: paid.add(surcharges).toJSON(),
      },
      byMethod: PAYMENT_METHODS.flatMap((method) => {
        const ps = i.payments.filter((p) => p.method === method);
        return ps.length === 0
          ? []
          : [
              {
                method,
                amount: sum(ps, (p) => m(p.amount)).toJSON(),
                surcharge: sum(ps, (p) => m(p.surcharge)).toJSON(),
              },
            ];
      }),
    },
    aging: {
      asOf: i.to,
      rows,
      totals: Object.fromEntries(
        AGING_BUCKETS.map((b) => [b, buckets[b].toJSON()]),
      ) as AccountantExport['aging']['totals'],
      creditOwing: creditOwing.toJSON(),
    },
    ties: {
      openingAr: i.openingAr.toJSON(),
      documents: documents.toJSON(),
      payments: paid.toJSON(),
      closingAr: closingAr.toJSON(),
      rollForward: i.openingAr.add(documents).sub(paid).equals(closingAr),
      documentTotals: subtotal.add(documentTax).equals(documents),
      taxLines: invoiceTax.add(creditTax).equals(documentTax),
      aging: AGING_BUCKETS.reduce((s, b) => s.add(buckets[b]), creditOwing).equals(closingAr),
    },
  };
}
