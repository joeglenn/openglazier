import {
  ACCOUNTANT_FILES,
  AccountantQuerySchema,
  addDays,
  type LedgerDocumentRow,
  type LedgerPaymentRow,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { accountantCsv } from '@openglazier/documents';
import { accountantExport } from '@openglazier/pricing';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { guard, problem } from './catalog-handlers.js';
import { loadDb } from './db.js';
import { parseQuery } from './schedule-handlers.js';

/**
 * Mock of docs/contracts/accountant.md v1 over the plan's SYNTHETIC ledger (Phase 11, mock-only),
 * through the real `accountantExport` and `accountantCsv`. The query goes through the contract's
 * schema, so a bad period is the api's 400. The PDF answers 503, as every mock PDF does.
 * shortcut: no query answers the ledger's quarter (2027 Q1), not the previous quarter of today,
 * so the page has rows to show; the real api decides the default.
 */

const c = (n: number) => ({ cents: String(n) });
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { jobNumber: 'J-000001', customerName: 'SYNTHETIC Customer A' };
const B = { jobNumber: 'J-000002', customerName: '=HYPERLINK("http://example.com")' };
const doc = (
  n: number,
  number: string,
  kind: LedgerDocumentRow['kind'],
  issuedOn: string,
  sub: number,
  tax: number,
  who: typeof A,
  creditedNumber: string | null = null,
): LedgerDocumentRow => ({
  id: uid(n),
  number,
  kind,
  issuedOn,
  dueOn: kind === 'credit' ? null : issuedOn,
  ...who,
  creditedNumber,
  subtotal: c(sub),
  tax: c(tax),
  total: c(sub + tax),
});
const pay = (
  n: number,
  kind: LedgerPaymentRow['kind'],
  on: string,
  invoiceNumber: string,
  method: LedgerPaymentRow['method'],
  amount: number,
  surcharge: number,
): LedgerPaymentRow => ({
  id: uid(n),
  kind,
  on,
  invoiceNumber,
  customerName: A.customerName,
  method,
  amount: c(amount),
  surcharge: c(surcharge),
  providerRef: null,
});

/** SYNTHETIC: rows 1–10 of the plan's ledger (all customers have terms 0, due on issue). */
const DOCS = [
  doc(1, 'INV-000001', 'deposit', '2026-12-15', 71725, 3586, A),
  doc(2, 'INV-000002', 'progress', '2027-02-01', 43035, 2152, A),
  doc(3, 'INV-000003', 'deposit', '2027-02-10', 71725, 3586, B),
  doc(4, 'CN-000001', 'credit', '2027-02-12', -71725, -3586, B, 'INV-000003'),
  doc(5, 'INV-000004', 'final', '2027-03-31', 28690, 1435, A),
  doc(6, 'CN-000002', 'credit', '2027-03-31', -10000, -500, A, 'INV-000004'),
];
const PAYMENTS = [
  pay(7, 'payment', '2027-01-10', 'INV-000001', 'card', 75311, 1807),
  pay(8, 'payment', '2027-03-10', 'INV-000002', 'etransfer', 45187, 0),
  pay(9, 'refund', '2027-03-25', 'INV-000001', 'card', -30000, -720),
  pay(10, 'payment', '2027-04-01', 'INV-000004', 'card', 19625, 0),
];
const DEFAULT = { from: '2027-01-01', to: '2027-03-31' };

const m = (x: { cents: string }) => Money.fromJSON(x);
const sum = (xs: readonly { cents: string }[]) => xs.reduce((s, x) => s.add(m(x)), Money.zero());
/** Every invoice issued by `asOf`, with its balance on that day, as the api's `openBalances`. */
const balances = (asOf: string) =>
  DOCS.filter((d) => d.kind !== 'credit' && d.issuedOn <= asOf).map((d) => ({
    invoiceId: d.id,
    number: d.number,
    customerName: d.customerName,
    issuedOn: d.issuedOn,
    dueOn: d.dueOn ?? d.issuedOn,
    balance: m(d.total)
      .add(
        sum(
          DOCS.filter((x) => x.creditedNumber === d.number && x.issuedOn <= asOf).map(
            (x) => x.total,
          ),
        ),
      )
      .sub(
        sum(
          PAYMENTS.filter((p) => p.invoiceNumber === d.number && p.on <= asOf).map((p) => p.amount),
        ),
      ),
  }));

function exportOf(from: string, to: string) {
  const documents = DOCS.filter((d) => d.issuedOn >= from && d.issuedOn <= to);
  return accountantExport({
    from,
    to,
    timezone: loadDb().company.timezone,
    generatedAt: new Date().toISOString(),
    documents,
    taxLines: documents.map((d) => ({
      documentId: d.id,
      number: d.number,
      issuedOn: d.issuedOn,
      taxCode: 'GST',
      name: 'GST',
      rateBp: '500',
      taxable: d.subtotal,
      tax: d.tax,
    })),
    payments: PAYMENTS.filter((p) => p.on >= from && p.on <= to),
    openingAr: balances(addDays(from, -1)).reduce((s, b) => s.add(b.balance), Money.zero()),
    closing: balances(to),
  });
}

/** Guarded, the query parsed as the api does; `undefined` dates fall back to the ledger's quarter. */
function period(request: Request): Response | { from: string; to: string } {
  const refused = guard(request);
  if (refused) return refused;
  const q = parseQuery(request, AccountantQuerySchema);
  if (!q.ok) return q.res;
  return q.data.from !== undefined && q.data.to !== undefined
    ? { from: q.data.from, to: q.data.to }
    : DEFAULT;
}

export const accountantHandlers: HttpHandler[] = [
  http.get('/api/accountant-export', ({ request }) => {
    const p = period(request);
    return p instanceof Response ? p : HttpResponse.json(exportOf(p.from, p.to));
  }),
  http.get('/api/accountant-export.pdf', ({ request }) => {
    const p = period(request);
    return p instanceof Response
      ? p
      : problem(503, 'EXTERNAL_SERVICE_ERROR', 'The mock api renders no PDF; run the real api.');
  }),
  http.get('/api/accountant-export/:file', ({ request, params }) => {
    const refused = guard(request);
    if (refused) return refused;
    // As Fastify: the path param is checked before the query.
    const file = ACCOUNTANT_FILES.find((f) => f === params['file']);
    if (!file)
      return problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
        { path: 'file', message: 'Not an export file', code: 'custom' },
      ]);
    const p = period(request);
    if (p instanceof Response) return p;
    return new HttpResponse(accountantCsv(exportOf(p.from, p.to), file), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="accountant-${p.from}-${p.to}-${file}"`,
      },
    });
  }),
];
