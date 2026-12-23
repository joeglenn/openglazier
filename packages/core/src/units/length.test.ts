import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Length, TICKS_PER_INCH, TICKS_PER_MM, toTicks } from './length.js';

function reduced(num: number, den: number): string {
  while (num !== 0 && num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return num === 0 ? '' : `${num}/${den}`;
}

/** Expected glazier form: `36 3/8"`, `3/8"`, `36"`, `0"`. */
function fractional(whole: number, num: number, den: number): string {
  const frac = reduced(num, den);
  return `${whole !== 0 || frac === '' ? String(whole) : ''}${whole !== 0 && frac !== '' ? ' ' : ''}${frac}"`;
}

describe('Length construction', () => {
  it('stores integer ticks of 1/8128 inch', () => {
    expect(TICKS_PER_INCH).toBe(8128);
    expect(TICKS_PER_MM).toBe(320);
    expect(Length.ticks(42).ticks).toBe(42);
    expect(Length.mm(1).ticks).toBe(320);
    expect(Length.inches(1).ticks).toBe(8128);
    expect(Length.inches(0, 1, 64).ticks).toBe(127);
    expect(Length.inches(36, 3, 8).ticks).toBe(295_656);
  });

  it('is exact for every k/64 inch up to 200 inches', () => {
    for (let k = 0; k <= 200 * 64; k++) {
      expect(Length.inches(Math.floor(k / 64), k % 64, 64).ticks).toBe(k * 127);
    }
  });

  it('is exact for every whole millimetre up to 20 m, both signs', () => {
    for (let v = -20_000; v <= 20_000; v++) {
      expect(Length.mm(v).ticks).toBe(v * 320);
    }
  });

  it('keeps a 120" × 96" panel area exact in ticks²', () => {
    const area = Length.inches(120).ticks * Length.inches(96).ticks;
    expect(Number.isSafeInteger(area)).toBe(true);
    expect(BigInt(area)).toBe(BigInt(120 * 8128) * BigInt(96 * 8128));
  });

  it('keeps any rectangle up to the documented 973 ft square exact', async () => {
    const side = fc.integer({ min: 0, max: Length.inches(973 * 12).ticks });
    await fc.assert(
      fc.property(side, side, (w, h) => {
        expect(Number.isSafeInteger(w * h)).toBe(true);
      }),
    );
  });

  it('rejects non-integer ticks', async () => {
    await fc.assert(
      fc.property(
        fc.double({ noNaN: true, noDefaultInfinity: true }).filter((v) => !Number.isInteger(v)),
        (v) => {
          expect(() => Length.ticks(v)).toThrow(RangeError);
        },
      ),
    );
    expect(() => Length.ticks(Number.NaN)).toThrow(RangeError);
    expect(() => Length.ticks(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => Length.ticks(2 ** 53)).toThrow(RangeError);
  });

  it('rejects a non-positive denominator', () => {
    expect(() => Length.inches(1, 1, 0)).toThrow(RangeError);
    expect(() => Length.inches(1, 1, -4)).toThrow(RangeError);
  });

  it('rejects negative parts and improper fractions (use .neg() for negatives)', () => {
    expect(() => Length.inches(-1, 1, 2)).toThrow(RangeError);
    expect(() => Length.inches(1, -1, 2)).toThrow(RangeError);
    expect(() => Length.inches(1, 2, 2)).toThrow(RangeError);
    expect(Length.inches(1, 1, 2).neg().toFractionalInches()).toBe('-1 1/2"');
  });

  it('rounds millimetres to the nearest tick, half away from zero', () => {
    expect(Length.mm(0.1).ticks).toBe(32);
    expect(Length.mm(924.825).ticks).toBe(295_944);
    expect(Length.mm(0.001).ticks).toBe(0);
    expect(Length.mm(0.0015625).ticks).toBe(1);
    expect(Length.mm(-0.0015625).ticks).toBe(-1);
    expect(Object.is(Length.mm(-0.0000005).ticks, 0)).toBe(true);
    expect(Object.is(Length.ticks(1).mul(-0.1).ticks, 0)).toBe(true);
  });
});

describe('Length.toFractionalInches', () => {
  it('round-trips every k/64 inch at 1/64 up to 200 inches', () => {
    for (let k = 0; k <= 200 * 64; k++) {
      const whole = Math.floor(k / 64);
      const l = Length.inches(whole, k % 64, 64);
      expect(l.toFractionalInches(64)).toBe(fractional(whole, k % 64, 64));
      if (k !== 0) expect(l.neg().toFractionalInches(64)).toBe(`-${fractional(whole, k % 64, 64)}`);
    }
  });

  it('prints a fraction without a leading zero', () => {
    expect(Length.inches(0, 8, 16).toFractionalInches(16)).toBe('1/2"');
    expect(Length.inches(0, 1, 2).neg().toFractionalInches()).toBe('-1/2"');
    expect(Length.inches(36, 12, 16).toFractionalInches(16)).toBe('36 3/4"');
    expect(Length.inches(36, 16, 32).toFractionalInches(32)).toBe('36 1/2"');
    expect(Length.inches(1, 2, 64).toFractionalInches(64)).toBe('1 1/32"');
    expect(Length.ZERO.toFractionalInches()).toBe('0"');
  });

  it('rounds to the nearest fraction, ties away from zero', () => {
    expect(Length.inches(10, 1, 64).toFractionalInches(16)).toBe('10"');
    expect(Length.inches(10, 3, 64).toFractionalInches(16)).toBe('10 1/16"');
    expect(Length.inches(10, 3, 64).toFractionalInches(64)).toBe('10 3/64"');
    expect(Length.inches(10, 63, 64).toFractionalInches(16)).toBe('11"');
    expect(Length.inches(36, 1, 32).toFractionalInches(16)).toBe('36 1/16"');
    expect(Length.inches(36, 1, 32).neg().toFractionalInches(16)).toBe('-36 1/16"');
  });

  it("never prints '-0'", () => {
    expect(Length.inches(0, 1, 64).neg().toFractionalInches(16)).toBe('0"');
    expect(Length.inches(0, 1, 64).neg().toFractionalInches(16, 'down')).toBe('0"');
  });

  it("'down' never prints more than the real size (cut sizes)", () => {
    const glass = Length.inches(35, 31, 32);
    expect(glass.toFractionalInches(16)).toBe('36"');
    expect(glass.toFractionalInches(16, 'down')).toBe('35 15/16"');
    expect(glass.toFractionalInches(32, 'down')).toBe('35 31/32"');
    expect(glass.neg().toFractionalInches(16, 'down')).toBe('-35 15/16"');
  });

  it("'down' is at most one step under and never over", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 2_000_000 }), (t) => {
        const shown = Length.ticks(t).toFractionalInches(16, 'down');
        const step = TICKS_PER_INCH / 16;
        const back = Math.floor(t / step) * step;
        expect(shown).toBe(Length.ticks(back).toFractionalInches(16));
      }),
    );
  });
});

describe('Length arithmetic', () => {
  const ticksArb = fc.integer({ min: -(2 ** 40), max: 2 ** 40 });

  it('add and sub are inverse', async () => {
    await fc.assert(
      fc.property(ticksArb, ticksArb, (a, b) => {
        const x = Length.ticks(a);
        const y = Length.ticks(b);
        expect(x.add(y).sub(y).equals(x)).toBe(true);
        expect(x.sub(y).add(y).equals(x)).toBe(true);
      }),
    );
  });

  it('mul rounds to integer ticks, ties away from zero', () => {
    expect(Length.ticks(3).mul(0.5).ticks).toBe(2);
    expect(Length.ticks(-3).mul(0.5).ticks).toBe(-2);
    expect(Length.inches(10).mul(2).equals(Length.inches(20))).toBe(true);
  });

  it('compares', () => {
    expect(Length.ticks(1).cmp(Length.ticks(2))).toBe(-1);
    expect(Length.ticks(2).cmp(Length.ticks(2))).toBe(0);
    expect(Length.ticks(3).cmp(Length.ticks(2))).toBe(1);
    expect(Length.ticks(1).equals(Length.ticks(1))).toBe(true);
    expect(Length.ticks(1).equals(Length.ticks(2))).toBe(false);
  });

  it('abs, neg and isZero', () => {
    expect(Length.ticks(-5).abs().ticks).toBe(5);
    expect(Length.ticks(5).abs().ticks).toBe(5);
    expect(Length.ticks(5).neg().ticks).toBe(-5);
    expect(Length.ZERO.isZero()).toBe(true);
    expect(Length.ticks(0).neg().isZero()).toBe(true);
    expect(Length.ticks(1).isZero()).toBe(false);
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
    expect(Length.mm(924.825).toMm()).toBe(924.825);
  });
});

describe('Length JSON', () => {
  it('serialises as a number of ticks', () => {
    expect(JSON.stringify({ w: Length.inches(1) })).toBe('{"w":8128}');
    expect(Length.fromJSON(8128).equals(Length.inches(1))).toBe(true);
  });

  it('round-trips through JSON', async () => {
    await fc.assert(
      fc.property(fc.maxSafeInteger(), (v) => {
        const parsed: unknown = JSON.parse(JSON.stringify(Length.ticks(v)));
        expect(Length.fromJSON(parsed).ticks).toBe(v);
      }),
    );
  });

  it('rejects non-numeric JSON', () => {
    expect(() => Length.fromJSON('12')).toThrow(RangeError);
    expect(() => Length.fromJSON(1.5)).toThrow(RangeError);
    expect(() => Length.fromJSON(null)).toThrow(RangeError);
  });
});

describe('toTicks', () => {
  it('rounds down, up or to nearest (ties away from zero), never -0', () => {
    expect([1.5, -1.5, 2.4, -0.2].map((v) => toTicks(v, 'nearest'))).toEqual([2, -2, 2, 0]);
    expect([1.9, -1.1].map((v) => toTicks(v, 'down'))).toEqual([1, -2]);
    expect([1.1, -1.9, -0.5].map((v) => toTicks(v, 'up'))).toEqual([2, -1, 0]);
    expect(Object.is(toTicks(-0.2, 'nearest'), 0)).toBe(true);
  });

  it('throws on NaN or past the safe-integer range (a solver bug, never user input)', () => {
    expect(() => toTicks(Number.NaN, 'down')).toThrow(RangeError);
    expect(() => toTicks(2 ** 54, 'down')).toThrow(RangeError);
  });
});
