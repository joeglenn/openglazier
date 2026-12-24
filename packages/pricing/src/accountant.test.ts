import type { LedgerDocumentRow, LedgerPaymentRow, LedgerTaxRow } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { accountantExport, previousQuarter, type AccountantInput } from './accountant.js';

/** SYNTHETIC: the hand-computed ledger in docs/plans/phase-11-accountant-export-and-stock.md. */
const c = (n: number) => ({ cents: String(n) });
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String((seq += 1)).padStart(12, '0')}`;
const A = { jobNumber: 'J-000001', customerName: 'SYNTHETIC Customer A' };
const B = { jobNumber: 'J-000002', customerName: '=HYPERLINK("http://example.com")' };
const doc = (
  number: string,
  kind: LedgerDocumentRow['kind'],
  issuedOn: string,
  sub: number,
  tax: number,
  who: typeof A,
  creditedNumber: string | null = null,
): LedgerDocumentRow => ({
  id: id(),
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
const taxOf = (d: LedgerDocumentRow): LedgerTaxRow => ({
  documentId: d.id,
  number: d.number,
  issuedOn: d.issuedOn,
  taxCode: 'GST',
  name: 'GST',
  rateBp: '500',
  taxable: d.subtotal,
  tax: d.tax,
});
const pay = (
  kind: LedgerPaymentRow['kind'],
  on: string,
  invoiceNumber: string,
  method: LedgerPaymentRow['method'],
  amount: number,
  surcharge: number,
): LedgerPaymentRow => ({
  id: id(),
  kind,
  on,
  invoiceNumber,
  customerName: A.customerName,
  method,
  amount: c(amount),
  surcharge: c(surcharge),
  providerRef: null,
});

const Q1_DOCS = [
  doc('INV-000002', 'progress', '2027-02-01', 43035, 2152, A),
  doc('INV-000003', 'deposit', '2027-02-10', 71725, 3586, B),
  doc('CN-000001', 'credit', '2027-02-12', -71725, -3586, B, 'INV-000003'),
  doc('INV-000004', 'final', '2027-03-31', 28690, 1435, A),
  doc('CN-000002', 'credit', '2027-03-31', -10000, -500, A, 'INV-000004'),
];
const Q1_PAYMENTS = [
  pay('payment', '2027-01-10', 'INV-000001', 'card', 75311, 1807),
  pay('payment', '2027-03-10', 'INV-000002', 'etransfer', 45187, 0),
  pay('refund', '2027-03-25', 'INV-000001', 'card', -30000, -720),
];
const bal = (number: string, issuedOn: string, cents: number) => ({
  invoiceId: id(),
  number,
  customerName: A.customerName,
  issuedOn,
  dueOn: issuedOn,
  balance: Money.cents(BigInt(cents)),
});
const Q1: AccountantInput = {
  from: '2027-01-01',
  to: '2027-03-31',
  timezone: 'America/Regina',
  generatedAt: '2027-04-02T15:00:00.000Z',
  documents: Q1_DOCS,
  taxLines: Q1_DOCS.map(taxOf),
  payments: Q1_PAYMENTS,
  openingAr: Money.cents(75311n),
  closing: [
    bal('INV-000001', '2026-12-15', 30000),
    bal('INV-000002', '2027-02-01', 0),
    bal('INV-000003', '2027-02-10', 0),
    bal('INV-000004', '2027-03-31', 19625),
  ],
};

describe('accountantExport (SYNTHETIC Q1 2027)', () => {
  const e = accountantExport(Q1);

  it('invoices and credit notes: each document once, with hand-computed totals (Review Focus 1)', () => {
    expect(e.invoices.rows.map((d) => d.number)).toEqual([
      'INV-000002',
      'INV-000003',
      'INV-000004',
    ]);
    expect(e.invoices.totals).toEqual({ subtotal: c(143450), tax: c(7173), total: c(150623) });
    expect(e.creditNotes.rows.map((d) => [d.number, d.creditedNumber])).toEqual([
      ['CN-000001', 'INV-000003'],
      ['CN-000002', 'INV-000004'],
    ]);
    expect(e.creditNotes.totals).toEqual({ subtotal: c(-81725), tax: c(-4086), total: c(-85811) });
  });

  it('GST by code and the suggested return lines; surcharges are exempt and outside every tax row (Review Focus 3)', () => {
    expect(e.gst.codes).toEqual([
      {
        code: 'GST',
        name: 'GST',
        rateBp: '500',
        invoices: { taxable: c(143450), tax: c(7173) },
        creditNotes: { taxable: c(-81725), tax: c(-4086) },
        net: { taxable: c(61725), tax: c(3087) },
      },
    ]);
    expect(e.gst).toMatchObject({
      line101: c(62812),
      line103: c(7173),
      line107: c(4086),
      netTax: c(3087),
      quickMethodBase: c(64812),
      surcharges: c(1087),
    });
  });

  it('payments and refunds, net, by method', () => {
    expect(e.payments.totals).toEqual({ amount: c(90498), surcharge: c(1087), charged: c(91585) });
    expect(e.payments.byMethod).toEqual([
      { method: 'card', amount: c(45311), surcharge: c(1087) },
      { method: 'etransfer', amount: c(45187), surcharge: c(0) },
    ]);
  });

  it('aging on the last day: zero balances left out; every tie holds (Review Focus 4)', () => {
    expect(e.aging.rows.map((r) => [r.number, r.bucket, r.balance.cents])).toEqual([
      ['INV-000001', '91+', '30000'],
      ['INV-000004', 'current', '19625'],
    ]);
    expect(e.aging.totals).toEqual({
      current: c(19625),
      '1-30': c(0),
      '31-60': c(0),
      '61-90': c(0),
      '91+': c(30000),
    });
    expect(e.ties).toEqual({
      openingAr: c(75311),
      documents: c(64812),
      payments: c(90498),
      closingAr: c(49625),
      rollForward: true,
      documentTotals: true,
      taxLines: true,
      aging: true,
    });
  });

  it('a closing balance 1¢ off fails the roll-forward but not the aging sum', () => {
    const off = accountantExport({
      ...Q1,
      closing: [...Q1.closing, bal('INV-000009', '2027-03-01', 1)],
    });
    expect([off.ties.rollForward, off.ties.aging]).toEqual([false, true]);
  });

  it('a tax row that disagrees with its document fails the tax-line tie', () => {
    const t = Q1.taxLines.map((x, n) => (n === 0 ? { ...x, tax: c(2151) } : x));
    expect(accountantExport({ ...Q1, taxLines: t }).ties.taxLines).toBe(false);
  });

  it('an overpaid invoice is a credit-owing row, outside the buckets, inside the tie', () => {
    const owing = accountantExport({
      ...Q1,
      openingAr: Money.cents(74811n),
      closing: [...Q1.closing, bal('INV-000005', '2027-03-01', -500)],
    });
    expect(owing.aging.rows.at(-1)).toMatchObject({
      number: 'INV-000005',
      bucket: 'credit',
      balance: c(-500),
    });
    expect([owing.aging.creditOwing, owing.ties.aging, owing.ties.rollForward]).toEqual([
      c(-500),
      true,
      true,
    ]);
  });

  it('two rates of one code (a rate change) are two rows', () => {
    const t = Q1.taxLines.map((x, n) => (n === 0 ? { ...x, rateBp: '600' } : x));
    expect(accountantExport({ ...Q1, taxLines: t }).gst.codes.map((g) => g.rateBp)).toEqual([
      '500',
      '600',
    ]);
  });

  it('an empty period: zeros, and the ties still hold', () => {
    const none = accountantExport({
      ...Q1,
      documents: [],
      taxLines: [],
      payments: [],
      openingAr: Money.cents(49625n),
    });
    expect([
      none.gst.codes,
      none.gst.netTax,
      none.payments.byMethod,
      none.ties.rollForward,
    ]).toEqual([[], c(0), [], true]);
  });
});

describe('previousQuarter', () => {
  it.each([
    ['2027-04-01', '2027-01-01', '2027-03-31'],
    ['2027-03-31', '2026-10-01', '2026-12-31'],
    ['2027-01-01', '2026-10-01', '2026-12-31'],
    ['2027-12-31', '2027-07-01', '2027-09-30'],
    ['2028-05-15', '2028-01-01', '2028-03-31'],
  ])('%s → %s … %s', (today, from, to) => {
    expect(previousQuarter(today)).toEqual({ from, to });
  });
});
