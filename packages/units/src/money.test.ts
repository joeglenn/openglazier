import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CurrencyMismatchError, Money } from './money.js';

const cad = (c: bigint | number) => Money.cents(c);

describe('Money construction', () => {
  it('stores integer cents as bigint', () => {
    expect(cad(12345).cents).toBe(12345n);
    expect(cad(12345n).currency).toBe('CAD');
    expect(Money.cents(1, 'USD').currency).toBe('USD');
    expect(Money.zero('USD').isZero()).toBe(true);
  });

  it('rejects fractional cents', () => {
    expect(() => cad(1.5)).toThrow(RangeError);
  });
});

describe('Money arithmetic', () => {
  const centsArb = fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n });

  it('add, sub and neg', () => {
    expect(cad(150).add(cad(25)).cents).toBe(175n);
    expect(cad(150).sub(cad(175)).cents).toBe(-25n);
    expect(cad(150).neg().cents).toBe(-150n);
  });

  it('add and sub are inverse', async () => {
    await fc.assert(
      fc.property(centsArb, centsArb, (a, b) => {
        expect(cad(a).add(cad(b)).sub(cad(b)).equals(cad(a))).toBe(true);
      }),
    );
  });

  it('guards currency', () => {
    const usd = Money.cents(1, 'USD');
    expect(() => cad(1).add(usd)).toThrow(CurrencyMismatchError);
    expect(() => cad(1).sub(usd)).toThrow(CurrencyMismatchError);
    expect(() => cad(1).compare(usd)).toThrow(CurrencyMismatchError);
    expect(() => cad(1).add(usd)).toThrow('Currency mismatch CAD vs USD');
    expect(cad(1).equals(usd)).toBe(false);
  });

  it('compares and classifies sign', () => {
    expect(cad(1).compare(cad(2))).toBe(-1);
    expect(cad(2).compare(cad(2))).toBe(0);
    expect(cad(3).compare(cad(2))).toBe(1);
    expect(cad(-1).isNegative()).toBe(true);
    expect(cad(0).isNegative()).toBe(false);
    expect(cad(1).isNegative()).toBe(false);
    expect(cad(0).isZero()).toBe(true);
    expect(cad(1).isZero()).toBe(false);
  });
});

describe('Money.mulBp half-even rounding', () => {
  const cases: [cents: bigint, bp: bigint, expected: bigint][] = [
    [12345n, 500n, 617n],
    [1n, 5000n, 0n],
    [3n, 5000n, 2n],
    [5n, 5000n, 2n],
    [7n, 5000n, 4n],
    [-1n, 5000n, 0n],
    [-3n, 5000n, -2n],
    [-5n, 5000n, -2n],
    [1n, 2500n, 0n],
    [3n, 2500n, 1n],
    [1n, 7500n, 1n],
    [-1n, 7500n, -1n],
    [10000n, 10000n, 10000n],
    [9999n, 1n, 1n],
    [5000n, 1n, 0n],
    [15000n, 1n, 2n],
    [0n, 500n, 0n],
  ];

  it.each(cases)('%s cents × %s bp = %s', (cents, bp, expected) => {
    expect(cad(cents).mulBp(bp).cents).toBe(expected);
  });

  it('is never more than half a cent from the exact product', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 100_000n }),
        (c, bp) => {
          const exact4 = c * bp;
          const diff = cad(c).mulBp(bp).cents * 10_000n - exact4;
          expect(diff <= 5_000n && diff >= -5_000n).toBe(true);
        },
      ),
    );
  });

  it('keeps the currency', () => {
    expect(Money.cents(100, 'USD').mulBp(500n).currency).toBe('USD');
  });
});

describe('Money.allocate', () => {
  it('splits evenly with remainder cents to the first shares', () => {
    expect(
      cad(100)
        .allocate([1n, 1n, 1n])
        .map((m) => m.cents),
    ).toEqual([34n, 33n, 33n]);
    expect(
      cad(101)
        .allocate([1, 1, 1])
        .map((m) => m.cents),
    ).toEqual([34n, 34n, 33n]);
  });

  it('gives remainder cents to the largest fractional parts', () => {
    expect(
      cad(10001)
        .allocate([30n, 70n])
        .map((m) => m.cents),
    ).toEqual([3000n, 7001n]);
    expect(
      cad(5)
        .allocate([1n, 3n])
        .map((m) => m.cents),
    ).toEqual([1n, 4n]);
  });

  it('handles zero ratios and negative amounts', () => {
    expect(
      cad(100)
        .allocate([0n, 1n])
        .map((m) => m.cents),
    ).toEqual([0n, 100n]);
    expect(
      cad(-100)
        .allocate([1n, 1n, 1n])
        .map((m) => m.cents),
    ).toEqual([-34n, -33n, -33n]);
  });

  it('rejects invalid ratios', () => {
    expect(() => cad(100).allocate([])).toThrow(RangeError);
    expect(() => cad(100).allocate([0n, 0n])).toThrow(RangeError);
    expect(() => cad(100).allocate([-1n, 2n])).toThrow(RangeError);
    expect(() => cad(100).allocate([0.5, 1])).toThrow(RangeError);
  });

  it('always sums exactly, is deterministic and keeps shares within a cent of exact', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
        fc
          .array(fc.bigInt({ min: 0n, max: 10_000n }), { minLength: 1, maxLength: 12 })
          .filter((r) => r.some((x) => x > 0n)),
        (cents, ratios) => {
          const parts = cad(cents).allocate(ratios);
          expect(parts).toHaveLength(ratios.length);
          expect(parts.reduce((s, m) => s + m.cents, 0n)).toBe(cents);
          expect(
            cad(cents)
              .allocate(ratios)
              .map((m) => m.cents),
          ).toEqual(parts.map((m) => m.cents));
          const sum = ratios.reduce((s, r) => s + r, 0n);
          parts.forEach((m, i) => {
            const exactTimesSum = cents * (ratios[i] ?? 0n);
            const diff = m.cents * sum - exactTimesSum;
            expect(diff < sum && diff > -sum).toBe(true);
          });
        },
      ),
    );
  });
});

describe('Money display and JSON', () => {
  it('formats for a locale', () => {
    expect(cad(123456).format('en-CA')).toBe('$1,234.56');
    expect(cad(-5).format('en-CA')).toBe('-$0.05');
    expect(Money.cents(123456, 'USD').format('en-US')).toBe('$1,234.56');
    expect(cad(100).format()).toBe('$1.00');
  });

  it('formats amounts beyond Number precision exactly', () => {
    expect(cad(900719925474099312n).format('en-CA')).toBe('$9,007,199,254,740,993.12');
  });

  it('round-trips through JSON', () => {
    const json = JSON.stringify(cad(-123456789012345678n));
    expect(json).toBe('{"cents":"-123456789012345678","currency":"CAD"}');
    expect(Money.fromJSON(JSON.parse(json)).equals(cad(-123456789012345678n))).toBe(true);
  });

  it('rejects malformed JSON', () => {
    expect(() => Money.fromJSON(null)).toThrow(RangeError);
    expect(() => Money.fromJSON({ cents: '1.5', currency: 'CAD' })).toThrow(RangeError);
    expect(() => Money.fromJSON({ cents: '1', currency: 'EUR' })).toThrow(RangeError);
    expect(() => Money.fromJSON({ cents: 1, currency: 'CAD' })).toThrow(RangeError);
  });
});
