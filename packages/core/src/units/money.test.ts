import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Money } from './money.js';

const cad = (c: bigint | number) => Money.cents(c);

describe('Money construction', () => {
  it('stores integer cents as bigint', () => {
    expect(cad(12345).cents).toBe(12345n);
    expect(cad(12345n).cents).toBe(12345n);
    expect(Money.zero().isZero()).toBe(true);
  });

  it('rejects fractional and unsafe-integer cents', () => {
    expect(() => cad(1.5)).toThrow(RangeError);
    expect(() => cad(2 ** 53)).toThrow(RangeError);
    expect(cad(2n ** 60n).cents).toBe(2n ** 60n);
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

describe('Money.mulBp rounds half-up on the magnitude (CRA RC4022)', () => {
  const cases: [cents: bigint, bp: bigint, expected: bigint][] = [
    [12345n, 500n, 617n],
    [10n, 500n, 1n],
    [50n, 500n, 3n],
    [-10n, 500n, -1n],
    [-50n, 500n, -3n],
    [1n, 5000n, 1n],
    [3n, 5000n, 2n],
    [5n, 5000n, 3n],
    [7n, 5000n, 4n],
    [-1n, 5000n, -1n],
    [-3n, 5000n, -2n],
    [-5n, 5000n, -3n],
    [1n, 2500n, 0n],
    [3n, 2500n, 1n],
    [1n, 7500n, 1n],
    [-1n, 7500n, -1n],
    [10000n, 10000n, 10000n],
    [9999n, 1n, 1n],
    [5000n, 1n, 1n],
    [4999n, 1n, 0n],
    [15000n, 1n, 2n],
    [0n, 500n, 0n],
  ];

  it.each(cases)('%s cents × %s bp = %s', (cents, bp, expected) => {
    expect(cad(cents).mulBp(bp).cents).toBe(expected);
  });

  it('is symmetric for credits', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 100_000n }),
        (c, bp) => {
          expect(cad(-c).mulBp(bp).cents).toBe(-cad(c).mulBp(bp).cents);
        },
      ),
    );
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
    expect(cad(123456).format('fr-CA')).toMatch(/^1\s234,56\s\$$/);
    expect(cad(100).format()).toBe('$1.00');
  });

  it('formats amounts beyond Number precision exactly', () => {
    expect(cad(900719925474099312n).format('en-CA')).toBe('$9,007,199,254,740,993.12');
  });

  it('round-trips through JSON', () => {
    const json = JSON.stringify(cad(-123456789012345678n));
    expect(json).toBe('{"cents":"-123456789012345678"}');
    expect(Money.fromJSON(JSON.parse(json)).equals(cad(-123456789012345678n))).toBe(true);
  });

  it('rejects malformed JSON', () => {
    expect(() => Money.fromJSON(null)).toThrow(RangeError);
    expect(() => Money.fromJSON({ cents: '1.5' })).toThrow(RangeError);
    expect(() => Money.fromJSON({ cents: 1 })).toThrow(RangeError);
    expect(() => Money.fromJSON({})).toThrow(RangeError);
  });
});

describe('Money.mulFrac rounds half away from zero', () => {
  it.each([
    [19_800n, 9_290_304n, 100_000_000n, 1_839n], // Bow River $198.00/m² → $18.39/sq ft
    [795n, 3_048n, 10_000n, 242n], // FAB-POL $7.95/m → $2.42/lin ft
    [1n, 1n, 2n, 1n], // 0.5¢ → 1¢ (half-up)
    [-1n, 1n, 2n, -1n], // −0.5¢ → −1¢ (away from zero)
    [10_000n, 10_000n, 7_000n, 14_286n], // target margin 30% on $100
  ])('mulFrac(%s, %s/%s) = %s', (c, n, d, out) => {
    expect(cad(c).mulFrac(n, d).cents).toBe(out);
  });

  it('rejects a zero or negative denominator', () => {
    expect(() => cad(1n).mulFrac(1n, 0n)).toThrow(RangeError);
    expect(() => cad(1n).mulFrac(1n, -1n)).toThrow(RangeError);
  });

  it('mulBp(bp) equals mulFrac(bp, 10000)', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
        fc.bigInt({ min: -20_000n, max: 20_000n }),
        (c, bp) => {
          expect(cad(c).mulBp(bp).cents).toBe(cad(c).mulFrac(bp, 10_000n).cents);
        },
      ),
    );
  });
});
