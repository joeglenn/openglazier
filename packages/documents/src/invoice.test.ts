import { InvoiceSnapshotSchema, type InvoiceSnapshot } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { BRANDING, SYNTHETIC_INVOICE } from './fixtures.test-support.js';
import { invoiceHtml } from './invoice.js';

const PLAIN = { portalUrl: null, draft: false, balance: null } as const;

const withInvoice = (f: (s: InvoiceSnapshot) => void): InvoiceSnapshot => {
  const s = JSON.parse(JSON.stringify(SYNTHETIC_INVOICE)) as InvoiceSnapshot;
  f(s);
  return s;
};

const CREDIT = withInvoice((s) => {
  s.number = 'CN-000003';
  s.kind = 'credit';
  s.creditedNumber = 'INV-000012';
  s.dueOn = null;
  s.totalInvoicedOnJob = null;
  s.lines = [
    {
      description: 'Credit: chipped panel',
      qty: 1,
      unitPrice: { cents: '-10000' },
      amount: { cents: '-10000' },
      dimensions: [],
    },
  ];
  s.subtotal = { cents: '-10000' };
  s.taxes = [{ code: 'GST', name: 'GST 5%', rateBp: '500', amount: { cents: '-500' } }];
  s.total = { cents: '-10500' };
});

describe('invoiceHtml', () => {
  it('prints the CRA fields: GST number, date, number, customer, terms, per-code GST, total', () => {
    const html = invoiceHtml(SYNTHETIC_INVOICE, BRANDING, PLAIN);
    for (const s of [
      'Example Glass Co.',
      '100 Sample Rd, Calgary AB',
      'GST/HST no. 123456789 RT0001',
      'Invoice INV-000013',
      'Date March 1, 2027',
      'Smith &amp; Sons &lt;Ltd&gt;',
      'Net 30 — due March 31, 2027',
      'Frameless shower, 3/8&quot; clear',
      'GST 5%</td><td class="num">$35.86',
      'Total</td><td class="num">$753.11',
    ]) {
      expect(html).toContain(s);
    }
  });

  it('terms of 0 days print "Due on receipt"', () => {
    const html = invoiceHtml(
      withInvoice((s) => {
        s.termsDays = 0;
        s.dueOn = s.issuedOn;
      }),
      BRANDING,
      PLAIN,
    );
    expect(html).toContain('Due on receipt');
  });

  it('a final invoice prints the Less-deposit line and "Total invoiced on this job $1,506.22"', () => {
    const html = invoiceHtml(SYNTHETIC_INVOICE, BRANDING, PLAIN);
    expect(html).toContain('Less INV-000012 deposit');
    expect(html).toContain('-$717.25');
    expect(html).toContain('Total invoiced on this job <strong>$1,506.22</strong>');
  });

  it('a credit note prints "Credit note CN-000003 for INV-000012" and −$105.00, with no due date', () => {
    const html = invoiceHtml(CREDIT, BRANDING, PLAIN);
    expect(html).toContain('<h1>Credit note CN-000003 for INV-000012</h1>');
    expect(html).toContain('Total</td><td class="num">-$105.00');
    expect(html).not.toMatch(/Net 30|Due on receipt|Total invoiced on this job/);
  });

  it('summary mode prints one row per document kind label', () => {
    const html = invoiceHtml(
      withInvoice((s) => {
        s.presentation.mode = 'summary';
      }),
      BRANDING,
      PLAIN,
    );
    expect(html).toContain('<tr><td>Final invoice</td><td class="num">$717.25</td></tr>');
    expect(html).not.toContain('Less INV-000012');
  });

  it('escapes "Smith & Sons <Ltd>" and "O\'Brien 🪟" (as the quote test does)', () => {
    const html = invoiceHtml(
      withInvoice((s) => {
        s.notes = "O'Brien 🪟";
      }),
      BRANDING,
      { ...PLAIN, portalUrl: 'https://glass.example.com/i/a"b<c>' },
    );
    expect(html).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(html).toContain('O&#39;Brien 🪟');
    expect(html).not.toMatch(/<Ltd>|a"b<c>/);
  });

  it('has no script or external URL; a QR only with a portal link; a draft watermark', () => {
    const plain = invoiceHtml(SYNTHETIC_INVOICE, BRANDING, PLAIN);
    const linked = invoiceHtml(SYNTHETIC_INVOICE, BRANDING, {
      portalUrl: 'https://glass.example.com/i/abc',
      draft: true,
      balance: { cents: '75311' },
    });
    for (const html of [plain, linked]) {
      expect(html).not.toMatch(/<script|src="http|url\(|@import/i);
    }
    expect([plain.includes('<svg'), linked.includes('<svg')]).toEqual([false, true]);
    expect(linked).toContain('View and pay online');
    expect(linked).toContain('DRAFT — not issued');
    expect(linked).toContain('Balance due $753.11');
    expect(
      invoiceHtml(CREDIT, BRANDING, { ...PLAIN, portalUrl: 'https://glass.example.com/i/x' }),
    ).toContain('View online');
  });

  it('an overpaid invoice prints "Credit owing" instead of a negative balance', () => {
    const html = invoiceHtml(SYNTHETIC_INVOICE, BRANDING, {
      ...PLAIN,
      balance: { cents: '-75311' },
    });
    expect(html).toContain('Credit owing $753.11');
  });

  it('no cost or margin key can reach the snapshot (strict schema)', () => {
    expect(InvoiceSnapshotSchema.safeParse(SYNTHETIC_INVOICE).success).toBe(true);
    expect(
      InvoiceSnapshotSchema.safeParse({ ...SYNTHETIC_INVOICE, cost: { cents: '1' } }).success,
    ).toBe(false);
    const line = withInvoice((s) => {
      Object.assign(s.lines[0] ?? {}, { marginBp: 2500 });
    });
    expect(InvoiceSnapshotSchema.safeParse(line).success).toBe(false);
  });
});
