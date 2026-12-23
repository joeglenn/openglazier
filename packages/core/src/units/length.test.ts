import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Length, NM_PER_INCH, NM_PER_MM } from './length.js';

function reduced(num: number, den: number): string {
  while (num !== 0 && num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return num === 0 ? '' : ` ${num}/${den}`;
}

describe('Length construction', () => {
  it('stores integer nanometres', () => {
    expect(Length.nm(42).nm).toBe(42);
    expect(Length.mm(1).nm).toBe(NM_PER_MM);
    expect(Length.inches(1).nm).toBe(NM_PER_INCH);
    expect(Length.inches(0, 1, 64).nm).toBe(396_875);
    expect(Length.inches(36, 3, 8).nm).toBe(923_925_000);
  });

  it('rejects non-integer nanometres', async () => {
    await fc.assert(
      fc.property(
        fc.double({ noNaN: true, noDefaultInfinity: true }).filter((v) => !Number.isInteger(v)),
        (v) => {
          expect(() => Length.nm(v)).toThrow(RangeError);
        },
      ),
    );
    expect(() => Length.nm(Number.NaN)).toThrow(RangeError);
    expect(() => Length.nm(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => Length.nm(2 ** 53)).toThrow(RangeError);
  });

  it('rejects a non-positive denominator', () => {
    expect(() => Length.inches(1, 1, 0)).toThrow(RangeError);
    expect(() => Length.inches(1, 1, -4)).toThrow(RangeError);
  });

  it('rounds millimetres to the nearest nanometre', () => {
    expect(Length.mm(0.0000004).nm).toBe(0);
    expect(Length.mm(924.825).nm).toBe(924_825_000);
  });
});

describe('Length.toFractionalInches', () => {
  it('round-trips inches(a, b, 16) for a in 0..200, b in 0..15', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 15 }), (a, b) => {
        expect(Length.inches(a, b, 16).toFractionalInches(16)).toBe(`${a}${reduced(b, 16)}"`);
      }),
    );
  });

  it('round-trips every value exhaustively', () => {
    for (let a = 0; a <= 200; a++) {
      for (let b = 0; b <= 15; b++) {
        expect(Length.inches(a, b, 16).toFractionalInches(16)).toBe(`${a}${reduced(b, 16)}"`);
      }
    }
  });

  it('reduces fractions', () => {
    expect(Length.inches(0, 8, 16).toFractionalInches(16)).toBe('0 1/2"');
    expect(Length.inches(36, 12, 16).toFractionalInches(16)).toBe('36 3/4"');
    expect(Length.inches(36, 16, 32).toFractionalInches(32)).toBe('36 1/2"');
    expect(Length.inches(1, 2, 64).toFractionalInches(64)).toBe('1 1/32"');
  });

  it('rounds to the nearest fraction of the requested denominator', () => {
    expect(Length.inches(10, 1, 64).toFractionalInches(16)).toBe('10"');
    expect(Length.inches(10, 3, 64).toFractionalInches(16)).toBe('10 1/16"');
    expect(Length.inches(10, 3, 64).toFractionalInches(64)).toBe('10 3/64"');
    expect(Length.inches(10, 63, 64).toFractionalInches(16)).toBe('11"');
    expect(Length.inches(0).toFractionalInches()).toBe('0"');
  });

  it('formats negative lengths with a leading sign', () => {
    expect(Length.inches(1, 1, 4).neg().toFractionalInches(16)).toBe('-1 1/4"');
  });
});

describe('Length arithmetic', () => {
  const nmArb = fc.integer({ min: -(2 ** 40), max: 2 ** 40 });

  it('add and sub are inverse', async () => {
    await fc.assert(
      fc.property(nmArb, nmArb, (a, b) => {
        const x = Length.nm(a);
        const y = Length.nm(b);
        expect(x.add(y).sub(y).equals(x)).toBe(true);
        expect(x.sub(y).add(y).equals(x)).toBe(true);
      }),
    );
  });

  it('mul rounds to integer nm', () => {
    expect(Length.nm(3).mul(0.5).nm).toBe(2);
    expect(Length.inches(10).mul(2).equals(Length.inches(20))).toBe(true);
  });

  it('compares', () => {
    expect(Length.nm(1).cmp(Length.nm(2))).toBe(-1);
    expect(Length.nm(2).cmp(Length.nm(2))).toBe(0);
    expect(Length.nm(3).cmp(Length.nm(2))).toBe(1);
    expect(Length.nm(1).equals(Length.nm(1))).toBe(true);
    expect(Length.nm(1).equals(Length.nm(2))).toBe(false);
  });

  it('abs, neg and isZero', () => {
    expect(Length.nm(-5).abs().nm).toBe(5);
    expect(Length.nm(5).abs().nm).toBe(5);
    expect(Length.nm(5).neg().nm).toBe(-5);
    expect(Length.ZERO.isZero()).toBe(true);
    expect(Length.nm(0).neg().isZero()).toBe(true);
    expect(Length.nm(1).isZero()).toBe(false);
  });

  it('min and max', () => {
    const a = Length.mm(10);
    const b = Length.mm(20);
    const c = Length.mm(-5);
    expect(Length.min(a, b, c)).toBe(c);
    expect(Length.max(a, b, c)).toBe(b);
    expect(Length.min(a)).toBe(a);
  });

  it('converts to millimetres', () => {
    expect(Length.inches(1).toMm()).toBe(25.4);
  });
});

describe('Length JSON', () => {
  it('serialises as a number of nanometres', () => {
    expect(JSON.stringify({ w: Length.inches(1) })).toBe(`{"w":${NM_PER_INCH}}`);
    expect(Length.fromJSON(NM_PER_INCH).equals(Length.inches(1))).toBe(true);
  });

  it('round-trips through JSON', async () => {
    await fc.assert(
      fc.property(fc.maxSafeInteger(), (v) => {
        const parsed: unknown = JSON.parse(JSON.stringify(Length.nm(v)));
        expect(Length.fromJSON(parsed).nm).toBe(v);
      }),
    );
  });

  it('rejects non-numeric JSON', () => {
    expect(() => Length.fromJSON('12')).toThrow(RangeError);
    expect(() => Length.fromJSON(1.5)).toThrow(RangeError);
    expect(() => Length.fromJSON(null)).toThrow(RangeError);
  });
});
