import { Money } from '@openglazier/core/units';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { quoteOptionTotals, type QuoteLineAmounts } from './quote-totals.js';
import { marginBp } from './strategies.js';
import type { TaxCode } from './tax.js';

// SYNTHETIC: hand-calculated amounts. TODO(real-data): add the owner's past quotes as fixtures.
const GST: TaxCode = { id: 'gst', name: 'GST', rateBp: 500n };
const PST: TaxCode = { id: 'pst', name: 'PST', rateBp: 700n };

const line = (unitCents: bigint, qty: number, taxCodes: TaxCode[]): QuoteLineAmounts => ({
  qty,
  unitPrice: Money.cents(unitCents),
  cost: Money.zero(),
  taxCodes,
});

describe('quoteOptionTotals', () => {
  it('GST 5% per invoice, half-up: $1,234.50 + 2 × $100.00 → $1,434.50 + $71.73 = $1,506.23', () => {
    const t = quoteOptionTotals([line(123450n, 1, [GST]), line(10000n, 2, [GST])], 0n);
    expect([t.subtotal.cents, t.taxes.map((x) => x.amount.cents), t.total.cents]).toEqual([
      143450n,
      [7173n],
      150623n,
    ]);
  });

  it('GST + PST on one line, one exempt line', () => {
    const t = quoteOptionTotals(
      [line(123450n, 1, [GST, PST]), line(10000n, 2, [GST]), line(5000n, 1, [])],
      0n,
    );
    // GST 5% of 1434.50 = 71.725 → 71.73; PST 7% of 1234.50 = 86.415 → 86.42.
    expect(t.taxes.map((x) => [x.taxCodeId, x.amount.cents])).toEqual([
      ['gst', 7173n],
      ['pst', 8642n],
    ]);
    expect(t.total.cents).toBe(148450n + 7173n + 8642n);
  });

  it('MARGIN_BELOW_MIN below the threshold', () => {
    const t = quoteOptionTotals(
      [{ ...line(143450n, 1, [GST]), cost: Money.cents(100000n) }],
      3500n,
    );
    expect([t.marginBp, t.warnings]).toEqual([
      marginBp(Money.cents(100000n), Money.cents(143450n)),
      ['MARGIN_BELOW_MIN'],
    ]);
  });

  it('cost is per unit, like the unit price: 3 × $10 cost on 3 × $20 sell is a 50% margin', () => {
    const t = quoteOptionTotals([{ ...line(2000n, 3, []), cost: Money.cents(1000n) }], 5000n);
    expect([t.cost.cents, t.marginBp, t.warnings]).toEqual([3000n, 5000n, []]);
  });

  it('an empty option is all zeros with no warning', () => {
    const t = quoteOptionTotals([], 3500n);
    expect([
      t.subtotal.cents,
      t.taxes,
      t.total.cents,
      t.cost.cents,
      t.marginBp,
      t.warnings,
    ]).toEqual([0n, [], 0n, 0n, 0n, []]);
  });

  it('property: total = subtotal + Σ taxes, and subtotal = Σ qty × unit price', async () => {
    const arbLine = fc.record({
      qty: fc.integer({ min: 1, max: 50 }),
      unitPrice: fc.bigInt({ min: 0n, max: 10n ** 8n }).map((c) => Money.cents(c)),
      cost: fc.bigInt({ min: 0n, max: 10n ** 8n }).map((c) => Money.cents(c)),
      taxCodes: fc.subarray([GST, PST]),
    });
    await fc.assert(
      fc.property(fc.array(arbLine, { maxLength: 8 }), (lines) => {
        const t = quoteOptionTotals(lines, 0n);
        const sum = lines.reduce((s, l) => s + BigInt(l.qty) * l.unitPrice.cents, 0n);
        const taxes = t.taxes.reduce((s, x) => s + x.amount.cents, 0n);
        return t.subtotal.cents === sum && t.total.cents === t.subtotal.cents + taxes;
      }),
    );
  });
});
