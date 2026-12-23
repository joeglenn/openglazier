import { Money } from '@openglazier/core/units';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeTax, TaxCodeError, type TaxCode, type TaxableLine } from './tax.js';

// SYNTHETIC: hand-calculated rates and amounts. TODO(real-data): add fixtures from the owner's invoices.
const GST: TaxCode = { id: 'gst', name: 'GST 5%', rateBp: 500n };
const PST: TaxCode = { id: 'pst-bc', name: 'PST 7%', rateBp: 700n };

const line = (cents: number, ...taxCodes: TaxCode[]): TaxableLine => ({
  amount: Money.cents(cents),
  taxCodes,
});

const cents = (m: ReadonlyMap<string, Money>) =>
  Object.fromEntries([...m].map(([id, v]) => [id, v.cents]));

describe('computeTax', () => {
  it.each([
    [10, 1n],
    [50, 3n],
    [12345, 617n],
  ])('GST at 5 percent on %s¢ is %s¢ under either policy (CRA half-up)', (amount, expected) => {
    for (const policy of ['per-line', 'per-invoice'] as const) {
      const tax = computeTax([line(amount, GST)], policy);
      expect(tax.total.cents).toBe(expected);
      expect(cents(tax.byCode)).toEqual({ gst: expected });
    }
  });

  it('rounds per line or once per tax code on the invoice', () => {
    const lines = [line(10, GST), line(10, GST), line(10, GST)];
    // Each line: 0.5¢ → 1¢. Invoice: 30¢ × 5% = 1.5¢ → 2¢.
    expect(computeTax(lines, 'per-line').total.cents).toBe(3n);
    expect(computeTax(lines, 'per-invoice').total.cents).toBe(2n);
  });

  it('breaks the tax down per code (invoice and QBO need each amount) and skips exempt lines', () => {
    const lines = [line(10000, GST, PST), line(5000, GST), line(2000)];
    // GST 5% of 150.00 = 7.50; PST 7% of 100.00 = 7.00.
    for (const policy of ['per-line', 'per-invoice'] as const) {
      const tax = computeTax(lines, policy);
      expect(cents(tax.byCode)).toEqual({ gst: 750n, 'pst-bc': 700n });
      expect([...tax.byCode.keys()]).toEqual(['gst', 'pst-bc']);
      expect(tax.total.cents).toBe(1450n);
    }
  });

  it('handles credits (negative lines) symmetrically', () => {
    expect(computeTax([line(12345, GST), line(-2345, GST)], 'per-invoice').total.cents).toBe(500n);
    expect(computeTax([line(-50, GST)], 'per-line').total.cents).toBe(-3n);
  });

  it('returns an empty breakdown and zero for no lines', () => {
    for (const policy of ['per-line', 'per-invoice'] as const) {
      const tax = computeTax([], policy);
      expect(tax.byCode.size).toBe(0);
      expect(tax.total.isZero()).toBe(true);
    }
  });

  it('rejects two tax codes sharing an id with different rates', () => {
    const otherGst: TaxCode = { ...GST, rateBp: 600n };
    for (const policy of ['per-line', 'per-invoice'] as const) {
      expect(() => computeTax([line(100, GST), line(100, otherGst)], policy)).toThrow(
        expect.objectContaining({ kind: 'RATE_CONFLICT', taxCodeId: 'gst' }),
      );
    }
  });

  it('rejects a code listed twice on one line instead of taxing it twice', () => {
    for (const policy of ['per-line', 'per-invoice'] as const) {
      expect(() => computeTax([line(100, GST, GST)], policy)).toThrow(TaxCodeError);
      expect(() => computeTax([line(100, GST, GST)], policy)).toThrow(
        expect.objectContaining({ kind: 'DUPLICATE_ON_LINE', taxCodeId: 'gst' }),
      );
    }
  });

  it('rejects negative rates', () => {
    expect(() => computeTax([line(100, { ...GST, rateBp: -1n })], 'per-line')).toThrow(
      expect.objectContaining({ kind: 'NEGATIVE_RATE' }),
    );
  });

  it('total is the sum of the breakdown', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), { maxLength: 20 }),
        (cs) => {
          const lines = cs.map((c, i) => (i % 2 === 0 ? line(c, GST, PST) : line(c, GST)));
          for (const policy of ['per-line', 'per-invoice'] as const) {
            const tax = computeTax(lines, policy);
            const sum = [...tax.byCode.values()].reduce((s, m) => s + m.cents, 0n);
            expect(tax.total.cents).toBe(sum);
          }
        },
      ),
    );
  });

  it('per-line and per-invoice differ by at most half a cent per line per code', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 10_000_000 }), { maxLength: 30 }), (cs) => {
        const lines = cs.map((c) => line(c, GST));
        const diff =
          computeTax(lines, 'per-line').total.cents - computeTax(lines, 'per-invoice').total.cents;
        const bound = BigInt(Math.ceil(lines.length / 2)) + 1n;
        expect(diff <= bound && diff >= -bound).toBe(true);
      }),
    );
  });
});
