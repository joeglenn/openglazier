import {
  AGING_BUCKETS,
  toCsv,
  type AccountantExport,
  type AccountantFile,
  type AgingRowBucket,
  type CsvColumn,
  type InvoiceKind,
  type PaymentMethod,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { esc } from './escape.js';
import { calendarDate, layout, type Branding } from './layout.js';
import { money } from './quote.js';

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

/** A plain table; `num` marks right-aligned money columns; an empty list prints a sentence instead. */
function table(
  head: readonly string[],
  num: readonly boolean[],
  rows: readonly (readonly string[])[],
  foot: readonly string[] | null = null,
): string {
  if (rows.length === 0) return '<p class="muted">None in this period.</p>';
  const tr = (cells: readonly string[], tag: 'th' | 'td', cls = '') =>
    `<tr${cls}>${cells.map((x, n) => `<${tag}${num[n] === true ? ' class="num"' : ''}>${x}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${tr(head.map(esc), 'th')}</thead><tbody>${rows.map((r) => tr(r, 'td')).join('')}</tbody>${
    foot === null ? '' : `<tfoot>${tr(foot, 'td', ' class="total"')}</tfoot>`
  }</table>`;
}

const BUCKET: Readonly<Record<AgingRowBucket, string>> = {
  current: 'Current',
  '1-30': '1–30 days',
  '31-60': '31–60 days',
  '61-90': '61–90 days',
  '91+': '91+ days',
  credit: 'Credit owing',
};

/** The whole export as one document for the PdfRenderer: summary, ties, then the four lists. */
export function accountantHtml(branding: Branding, e: AccountantExport): string {
  const t = e.ties;
  const ok = (b: boolean) => (b ? '✓' : '✗');
  const tied = t.rollForward && t.documentTotals && t.taxLines && t.aging;
  const generated = esc(
    new Intl.DateTimeFormat('en-CA', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: e.timezone,
    }).format(new Date(e.generatedAt)),
  );
  const docRow = (d: Doc, credit: boolean) => [
    esc(d.number),
    credit ? esc(d.creditedNumber ?? '') : esc(KIND[d.kind]),
    calendarDate(d.issuedOn),
    esc(d.jobNumber),
    esc(d.customerName),
    money(d.subtotal),
    money(d.tax),
    money(d.total),
  ];
  const docs = (section: AccountantExport['invoices'], credit: boolean) =>
    table(
      [
        'Number',
        credit ? 'Credits invoice' : 'Kind',
        'Issued',
        'Job',
        'Customer',
        'Subtotal',
        'Tax',
        'Total',
      ],
      [false, false, false, false, false, true, true, true],
      section.rows.map((d) => docRow(d, credit)),
      [
        'Total',
        '',
        '',
        '',
        '',
        money(section.totals.subtotal),
        money(section.totals.tax),
        money(section.totals.total),
      ],
    );
  const g = e.gst;
  const line = (label: string, amount: { cents: string }) =>
    `<tr><td>${esc(label)}</td><td class="num">${money(amount)}</td></tr>`;
  const p = e.payments;

  const body = `<h1>Accountant export</h1>
<p>${calendarDate(e.from)} to ${calendarDate(e.to)} · amounts in CAD · dates in ${esc(e.timezone)}</p>
<p class="muted">Generated ${generated}</p>
${tied ? '' : '<p><strong>DOES NOT TIE: do not file from this export. Report it as a bug.</strong></p>'}
<h2>GST/HST summary</h2>
${table(
  [
    'Code',
    'Rate',
    'Invoices taxable',
    'Invoices tax',
    'Credit notes taxable',
    'Credit notes tax',
    'Net taxable',
    'Net tax',
  ],
  [false, true, true, true, true, true, true, true],
  g.codes.map((c) => [
    esc(`${c.code} (${c.name})`),
    `${pct(c.rateBp)}%`,
    money(c.invoices.taxable),
    money(c.invoices.tax),
    money(c.creditNotes.taxable),
    money(c.creditNotes.tax),
    money(c.net.taxable),
    money(c.net.tax),
  ]),
)}
<h2>Suggested return lines (regular method)</h2>
<table><tbody>
${line(`Suggested line 101: sales and other revenue (incl. exempt card surcharges ${Money.fromJSON(g.surcharges).format()})`, g.line101)}
${line('Suggested line 103: GST/HST collected or collectible', g.line103)}
${line('Suggested line 107: GST/HST on credit notes issued', g.line107)}
${line('Suggested net tax', g.netTax)}
${line('Quick Method base (GST included, surcharges excluded)', g.quickMethodBase)}
</tbody></table>
<p class="muted">Suggestions only, not tax advice: have your accountant confirm every line before you file. GST counts on the date each invoice or credit note was issued. Card surcharges are exempt (CRA GI-200) and never carry GST. A refund changes GST only when a credit note is issued with it.</p>
<h2>Ties to the ledger</h2>
<table><tbody>
<tr><td>${ok(t.rollForward)}</td><td>Opening receivables ${money(t.openingAr)} + documents ${money(t.documents)} − payments ${money(t.payments)} ${t.rollForward ? '=' : '≠'} closing receivables ${money(t.closingAr)}</td></tr>
<tr><td>${ok(t.documentTotals)}</td><td>Subtotals + tax = totals</td></tr>
<tr><td>${ok(t.taxLines)}</td><td>Tax rows = document tax</td></tr>
<tr><td>${ok(t.aging)}</td><td>Aging = closing receivables</td></tr>
</tbody></table>
<h2>Invoices</h2>
${docs(e.invoices, false)}
<h2>Credit notes</h2>
${docs(e.creditNotes, true)}
<h2>Payments and refunds</h2>
${table(
  ['Date', 'Type', 'Invoice', 'Customer', 'Method', 'Amount', 'Card surcharge', 'Total charged'],
  [false, false, false, false, false, true, true, true],
  p.rows.map((r) => [
    calendarDate(r.on),
    r.kind === 'payment' ? 'Payment' : 'Refund',
    esc(r.invoiceNumber),
    esc(r.customerName),
    esc(METHOD[r.method]),
    money(r.amount),
    money(r.surcharge),
    money(plus(r.amount, r.surcharge)),
  ]),
  [
    'Total',
    '',
    '',
    '',
    '',
    money(p.totals.amount),
    money(p.totals.surcharge),
    money(p.totals.charged),
  ],
)}
${
  p.byMethod.length === 0
    ? ''
    : table(
        ['Method', 'Amount', 'Card surcharge'],
        [false, true, true],
        p.byMethod.map((b) => [esc(METHOD[b.method]), money(b.amount), money(b.surcharge)]),
      )
}
<h2>Receivables aging on ${calendarDate(e.aging.asOf)}</h2>
${table(
  ['Invoice', 'Customer', 'Issued', 'Due', 'Bucket', 'Balance'],
  [false, false, false, false, false, true],
  e.aging.rows.map((r) => [
    esc(r.number),
    esc(r.customerName),
    calendarDate(r.issuedOn),
    calendarDate(r.dueOn),
    BUCKET[r.bucket],
    money(r.balance),
  ]),
  // The rows' own sum, so a failed aging tie shows as a footer that differs from the ties line.
  [
    'Total',
    '',
    '',
    '',
    '',
    money(e.aging.rows.reduce((s, r) => s.add(Money.fromJSON(r.balance)), Money.zero()).toJSON()),
  ],
)}
<table><tbody>
${AGING_BUCKETS.map((b) => line(BUCKET[b], e.aging.totals[b])).join('\n')}
${line(BUCKET.credit, e.aging.creditOwing)}
</tbody></table>`;
  return layout(branding, `Accountant export ${e.from} to ${e.to}`, body);
}
