import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { accountantCsv, accountantHtml } from './accountant.js';
import { Q1_EXPORT } from './accountant.fixture.test-support.js';

const lines = (s: string) =>
  s
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter((l) => l !== '');

describe('accountantCsv (SYNTHETIC Q1 2027)', () => {
  it('invoices: header, one row per invoice, dollars with two decimals', () => {
    const [head, inv2] = lines(accountantCsv(Q1_EXPORT, 'invoices.csv'));
    expect(head).toBe('Number,Kind,Issued,Due,Job,Customer,Subtotal,Tax,Total');
    expect(inv2).toBe(
      'INV-000002,Progress,2027-02-01,2027-02-01,J-000001,SYNTHETIC Customer A,430.35,21.52,451.87',
    );
  });

  it('a formula-looking customer name is defused; a negative amount stays a number (Review Focus 5)', () => {
    for (const file of ['invoices.csv', 'credit-notes.csv'] as const) {
      const csv = accountantCsv(Q1_EXPORT, file);
      expect(csv).toContain("'=HYPERLINK");
      expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    }
    expect(accountantCsv(Q1_EXPORT, 'credit-notes.csv')).toContain(',-717.25,-35.86,-753.11');
  });

  it('credit notes name the invoice they credit', () => {
    expect(lines(accountantCsv(Q1_EXPORT, 'credit-notes.csv'))).toEqual([
      'Number,Issued,Credits invoice,Job,Customer,Subtotal,Tax,Total',
      `CN-000001,2027-02-12,INV-000003,J-000002,"'=HYPERLINK(""http://example.com"")",-717.25,-35.86,-753.11`,
      'CN-000002,2027-03-31,INV-000004,J-000001,SYNTHETIC Customer A,-100.00,-5.00,-105.00',
    ]);
  });

  it('payments: refunds negative with their surcharge share; total charged = amount + surcharge', () => {
    const rows = lines(accountantCsv(Q1_EXPORT, 'payments.csv')).slice(1);
    expect(rows).toEqual([
      '2027-01-10,Payment,INV-000001,SYNTHETIC Customer A,Card,753.11,18.07,771.18,',
      '2027-03-10,Payment,INV-000002,SYNTHETIC Customer A,Interac e-Transfer,451.87,0.00,451.87,',
      '2027-03-25,Refund,INV-000001,SYNTHETIC Customer A,Card,-300.00,-7.20,-307.20,',
    ]);
  });

  it('gst summary and aging', () => {
    expect(lines(accountantCsv(Q1_EXPORT, 'gst-summary.csv'))[1]).toBe(
      'GST,GST,5.00,1434.50,71.73,-817.25,-40.86,617.25,30.87',
    );
    expect(lines(accountantCsv(Q1_EXPORT, 'aging.csv'))).toEqual([
      'Invoice,Customer,Issued,Due,Bucket on 2027-03-31,Balance',
      'INV-000001,SYNTHETIC Customer A,2026-12-15,2026-12-15,91+,300.00',
      'INV-000004,SYNTHETIC Customer A,2027-03-31,2027-03-31,current,196.25',
    ]);
  });

  it('an overpaid invoice prints as Credit owing', () => {
    const owing = {
      ...Q1_EXPORT,
      aging: {
        ...Q1_EXPORT.aging,
        rows: Q1_EXPORT.aging.rows
          .slice(0, 1)
          .map((r) => ({ ...r, bucket: 'credit' as const, balance: { cents: '-500' } })),
      },
    };
    expect(lines(accountantCsv(owing, 'aging.csv'))[1]).toBe(
      'INV-000001,SYNTHETIC Customer A,2026-12-15,2026-12-15,Credit owing,-5.00',
    );
  });
});

const BRAND = {
  name: 'SYNTHETIC Glass Co',
  address: null,
  phone: null,
  email: null,
  gstNumber: '123456789RT0001',
  logoDataUrl: null,
  timezone: 'America/Regina',
};

describe('accountantHtml', () => {
  it('prints every section, the suggested lines and the ties', () => {
    const html = accountantHtml(BRAND, Q1_EXPORT);
    for (const h of [
      'GST/HST summary',
      'Ties to the ledger',
      'Invoices',
      'Credit notes',
      'Payments and refunds',
      'Receivables aging on',
      'Suggested line 101',
      'have your accountant confirm',
    ])
      expect(html).toContain(h);
    for (const n of [150623n, -85811n, 62812n, 7173n, 4086n, 3087n, 49625n])
      expect(html).toContain(Money.cents(n).format());
    expect(html).toContain(
      'Opening receivables $753.11 + documents $648.12 − payments $904.98 = closing receivables $496.25',
    );
    expect(html).not.toContain('DOES NOT TIE');
    expect(html).toContain('=HYPERLINK(&quot;http://example.com&quot;)');
    expect(html).not.toContain('<script');
  });

  it('says so when a tie fails, and shows the roll-forward as unequal', () => {
    const bad = { ...Q1_EXPORT, ties: { ...Q1_EXPORT.ties, rollForward: false } };
    const html = accountantHtml(BRAND, bad);
    expect(html).toContain('DOES NOT TIE: do not file from this export');
    expect(html).toContain('≠ closing receivables');
  });

  it('an empty list says so', () => {
    const none = { ...Q1_EXPORT, creditNotes: { ...Q1_EXPORT.creditNotes, rows: [] } };
    expect(accountantHtml(BRAND, none)).toContain('None in this period.');
  });
});
