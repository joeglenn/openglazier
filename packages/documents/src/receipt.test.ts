import { describe, expect, it } from 'vitest';
import { BRANDING } from './fixtures.test-support.js';
import { receiptHtml } from './receipt.js';

// SYNTHETIC: the deposit payment from plan Phase 9 Review Focus 3 ($753.11 + 2.40% surcharge $18.07).
const CARD = {
  invoiceNumber: 'INV-000012',
  receivedOn: '2027-03-31',
  method: 'card',
  card: { brand: 'visa', last4: '4242' },
  amount: { cents: '75311' },
  surcharge: { cents: '1807' },
  balanceAfter: { cents: '0' },
  customerName: 'Smith & Sons <Ltd>',
} as const;

describe('receiptHtml', () => {
  it('the receipt shows the surcharge as a separate line and the charged total $771.18', () => {
    const html = receiptHtml(CARD, BRANDING);
    for (const s of [
      'Receipt for INV-000012',
      'March 31, 2027',
      'Visa ending 4242',
      'Payment on INV-000012</td><td class="num">$753.11',
      'Credit card surcharge (not subject to GST)</td><td class="num">$18.07',
      'Total charged</td><td class="num">$771.18',
      'Balance remaining $0.00',
      'Smith &amp; Sons &lt;Ltd&gt;',
      'GST/HST no. 123456789 RT0001',
    ]) {
      expect(html).toContain(s);
    }
  });

  it('a cheque with no surcharge has no surcharge line and shows the balance left', () => {
    const html = receiptHtml(
      {
        ...CARD,
        method: 'cheque',
        card: null,
        amount: { cents: '50000' },
        surcharge: { cents: '0' },
        balanceAfter: { cents: '25311' },
      },
      BRANDING,
    );
    expect(html).not.toContain('surcharge');
    expect(html).toContain('Cheque');
    expect(html).toContain('Total charged</td><td class="num">$500.00');
    expect(html).toContain('Balance remaining $253.11');
  });
});
