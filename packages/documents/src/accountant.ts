import {
  toCsv,
  type AccountantExport,
  type AccountantFile,
  type CsvColumn,
  type InvoiceKind,
  type PaymentMethod,
} from '@openglazier/contracts';

type Doc = AccountantExport['invoices']['rows'][number];
type Pay = AccountantExport['payments']['rows'][number];
type Gst = AccountantExport['gst']['codes'][number];
type Aging = AccountantExport['aging']['rows'][number];

const KIND: Readonly<Record<InvoiceKind, string>> = {
  deposit: 'Deposit',
  progress: 'Progress',
  final: 'Final',
  credit: 'Credit note',
};
const METHOD: Readonly<Record<PaymentMethod, string>> = {
  card: 'Card',
  cash: 'Cash',
  cheque: 'Cheque',
  etransfer: 'Interac e-Transfer',
  other: 'Other',
};
/** Basis points as a percentage: '500' → '5.00'. */
const pct = (bp: string): string => {
  const n = Number(bp);
  return `${String(Math.trunc(n / 100))}.${String(n % 100).padStart(2, '0')}`;
};
const plus = (a: { cents: string }, b: { cents: string }) => ({
  cents: (BigInt(a.cents) + BigInt(b.cents)).toString(),
});

const GST: readonly CsvColumn<Gst>[] = [
  { header: 'Code', value: (g) => g.code },
  { header: 'Name', value: (g) => g.name },
  { header: 'Rate %', value: (g) => pct(g.rateBp) },
  { header: 'Invoices taxable', value: (g) => g.invoices.taxable },
  { header: 'Invoices tax', value: (g) => g.invoices.tax },
  { header: 'Credit notes taxable', value: (g) => g.creditNotes.taxable },
  { header: 'Credit notes tax', value: (g) => g.creditNotes.tax },
  { header: 'Net taxable', value: (g) => g.net.taxable },
  { header: 'Net tax', value: (g) => g.net.tax },
];
const AMOUNTS: readonly CsvColumn<Doc>[] = [
  { header: 'Subtotal', value: (d) => d.subtotal },
  { header: 'Tax', value: (d) => d.tax },
  { header: 'Total', value: (d) => d.total },
];
const INVOICES: readonly CsvColumn<Doc>[] = [
  { header: 'Number', value: (d) => d.number },
  { header: 'Kind', value: (d) => KIND[d.kind] },
  { header: 'Issued', value: (d) => d.issuedOn },
  { header: 'Due', value: (d) => d.dueOn },
  { header: 'Job', value: (d) => d.jobNumber },
  { header: 'Customer', value: (d) => d.customerName },
  ...AMOUNTS,
];
const CREDIT_NOTES: readonly CsvColumn<Doc>[] = [
  { header: 'Number', value: (d) => d.number },
  { header: 'Issued', value: (d) => d.issuedOn },
  { header: 'Credits invoice', value: (d) => d.creditedNumber },
  { header: 'Job', value: (d) => d.jobNumber },
  { header: 'Customer', value: (d) => d.customerName },
  ...AMOUNTS,
];
const PAYMENTS: readonly CsvColumn<Pay>[] = [
  { header: 'Date', value: (p) => p.on },
  { header: 'Type', value: (p) => (p.kind === 'payment' ? 'Payment' : 'Refund') },
  { header: 'Invoice', value: (p) => p.invoiceNumber },
  { header: 'Customer', value: (p) => p.customerName },
  { header: 'Method', value: (p) => METHOD[p.method] },
  { header: 'Amount', value: (p) => p.amount },
  { header: 'Card surcharge', value: (p) => p.surcharge },
  { header: 'Total charged', value: (p) => plus(p.amount, p.surcharge) },
  { header: 'Processor reference', value: (p) => p.providerRef },
];
const aging = (asOf: string): readonly CsvColumn<Aging>[] => [
  { header: 'Invoice', value: (r) => r.number },
  { header: 'Customer', value: (r) => r.customerName },
  { header: 'Issued', value: (r) => r.issuedOn },
  { header: 'Due', value: (r) => r.dueOn },
  {
    header: `Bucket on ${asOf}`,
    value: (r) => (r.bucket === 'credit' ? 'Credit owing' : r.bucket),
  },
  { header: 'Balance', value: (r) => r.balance },
];

/** One CSV file of the export: data rows only (the PDF has the totals and the ties). */
export function accountantCsv(e: AccountantExport, file: AccountantFile): string {
  switch (file) {
    case 'gst-summary.csv':
      return toCsv(GST, e.gst.codes);
    case 'invoices.csv':
      return toCsv(INVOICES, e.invoices.rows);
    case 'credit-notes.csv':
      return toCsv(CREDIT_NOTES, e.creditNotes.rows);
    case 'payments.csv':
      return toCsv(PAYMENTS, e.payments.rows);
    case 'aging.csv':
      return toCsv(aging(e.aging.asOf), e.aging.rows);
  }
}
