import { Money } from '@openglazier/core/units';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeTax, type TaxCode, type TaxableLine } from './tax.js';

// SYNTHETIC: hand-calculated rates and amounts. TODO(real-data): add fixtures from the owner's invoices.
const GST: TaxCode = { id: 'gst', name: 'GST 5%', rateBp: 500n };
const PST: TaxCode = { id: 'pst-bc', name: 'PST 7%', rateBp: 700n };

const line = (cents: number, ...taxCodes: TaxCode[]): TaxableLine => ({
  amount: Money.cents(cents),
  taxCodes,
});

describe('computeTax', () => {
  it('GST 5% on $123.45 is $6.17 under either policy', () => {
    expect(computeTax([line(12345, GST)], 'per-line').cents).toBe(617n);
    expect(computeTax([line(12345, GST)], 'per-invoice').cents).toBe(617n);
  });

  it('rounds per line or once per tax code on the invoice', () => {
    const lines = [line(10, GST), line(10, GST), line(10, GST)];
    // Each line: 0.5¢ → 0¢ (half-even). Invoice: 30¢ × 5% = 1.5¢ → 2¢.
    expect(computeTax(lines, 'per-line').cents).toBe(0n);
    expect(computeTax(lines, 'per-invoice').cents).toBe(2n);
  });

  it('sums several tax codes and skips exempt lines', () => {
    const lines = [line(10000, GST, PST), line(5000, GST), line(2000)];
    // GST 5% of 150.00 = 7.50; PST 7% of 100.00 = 7.00.
    expect(computeTax(lines, 'per-line').cents).toBe(1450n);
    expect(computeTax(lines, 'per-invoice').cents).toBe(1450n);
  });

  it('handles credits (negative lines)', () => {
    expect(computeTax([line(12345, GST), line(-2345, GST)], 'per-invoice').cents).toBe(500n);
  });

  it('returns zero in the requested currency for no lines', () => {
    const tax = computeTax([], 'per-invoice', 'USD');
    expect(tax.isZero()).toBe(true);
    expect(tax.currency).toBe('USD');
    expect(computeTax([], 'per-line').currency).toBe('CAD');
  });

  it('uses the currency of the lines', () => {
    const usd: TaxableLine = { amount: Money.cents(1000, 'USD'), taxCodes: [GST] };
    expect(computeTax([usd], 'per-line').currency).toBe('USD');
    expect(computeTax([usd], 'per-invoice').currency).toBe('USD');
  });

  it('rejects two tax codes sharing an id with different rates', () => {
    const otherGst: TaxCode = { ...GST, rateBp: 600n };
    expect(() => computeTax([line(100, GST), line(100, otherGst)], 'per-invoice')).toThrow(
      RangeError,
    );
  });

  it('rejects negative rates', () => {
    expect(() => computeTax([line(100, { ...GST, rateBp: -1n })], 'per-line')).toThrow(RangeError);
  });

  it('per-line and per-invoice differ by at most half a cent per line per code', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 10_000_000 }), { maxLength: 30 }), (cents) => {
        const lines = cents.map((c) => line(c, GST));
        const diff = computeTax(lines, 'per-line').sub(computeTax(lines, 'per-invoice')).cents;
        const bound = BigInt(Math.ceil(lines.length / 2)) + 1n;
        expect(diff <= bound && diff >= -bound).toBe(true);
      }),
    );
  });
});
