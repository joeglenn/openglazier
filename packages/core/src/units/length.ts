/**
 * 1 tick = 1/8128 inch = 3.125 µm, the gcd of 1/64" and 1 mm, so every 1/64" (127 ticks) and every
 * whole mm (320 ticks) is an exact integer (ADR 004).
 */
export const TICKS_PER_INCH = 8128;
export const TICKS_PER_MM = 320;

export type InchDenominator = 16 | 32 | 64;

/** `nearest` for display (ties away from zero); `down` for cut sizes, which must never print oversize. */
export type FractionRounding = 'nearest' | 'down';

/** Round to an integer, ties away from zero, so negatives mirror positives (`|| 0` drops -0). */
function roundHalfAway(v: number): number {
  return Math.sign(v) * Math.round(Math.abs(v)) || 0;
}

/**
 * The one way a computed length (a quotient, a square root) becomes ticks before it enters a design
 * result, so results hold integers only and hash the same in every JS engine. Pass the direction that
 * keeps glass from running oversize: `down` for a glass size, `up` for a deduction or a clearance;
 * `nearest` rounds ties away from zero. Use only correctly rounded inputs (+ − × ÷ and Math.sqrt);
 * Math.sin, Math.atan or Math.hypot may differ in the last bit between engines.
 */
export function toTicks(v: number, rounding: 'nearest' | 'down' | 'up'): number {
  const r =
    rounding === 'down' ? Math.floor(v) : rounding === 'up' ? Math.ceil(v) : roundHalfAway(v);
  if (!Number.isSafeInteger(r)) throw new RangeError(`Not a length in ticks: ${String(v)}`);
  return r || 0;
}

/**
 * An exact length in integer ticks (plan §2.4, ADR 004).
 *
 * Areas: width × height in ticks² stays an exact safe integer while it is ≤ 2^53 − 1 (about
 * 136 million in², e.g. any rectangle up to 973 ft × 973 ft). A 120" × 96" panel is 7.6e11 ticks².
 */
export class Length {
  static readonly ZERO = new Length(0);

  private constructor(readonly ticks: number) {
    if (!Number.isSafeInteger(ticks)) {
      throw new RangeError(`Length must be integer ticks, got ${ticks}`);
    }
  }

  static ticks(v: number): Length {
    return new Length(v);
  }

  /** Whole mm are exact; finer values round to the nearest tick, ties away from zero. */
  static mm(v: number): Length {
    return new Length(roundHalfAway(v * TICKS_PER_MM));
  }

  /** Non-negative parts only; build negative lengths with `.neg()`. */
  static inches(whole: number, num = 0, den = 1): Length {
    if (den <= 0) throw new RangeError('denominator must be > 0');
    if (whole < 0 || num < 0) throw new RangeError('inches parts must be non-negative; use .neg()');
    if (num >= den) throw new RangeError(`fraction ${num}/${den} must be less than 1`);
    return new Length(Math.round(whole * TICKS_PER_INCH + (num * TICKS_PER_INCH) / den));
  }

  static fromJSON(v: unknown): Length {
    if (typeof v !== 'number') throw new RangeError(`Length JSON must be a number of ticks`);
    return new Length(v);
  }

  static min(first: Length, ...rest: readonly Length[]): Length {
    return rest.reduce((m, l) => (l.ticks < m.ticks ? l : m), first);
  }

  static max(first: Length, ...rest: readonly Length[]): Length {
    return rest.reduce((m, l) => (l.ticks > m.ticks ? l : m), first);
  }

  add(o: Length): Length {
    return new Length(this.ticks + o.ticks);
  }

  sub(o: Length): Length {
    return new Length(this.ticks - o.ticks);
  }

  mul(k: number): Length {
    return new Length(roundHalfAway(this.ticks * k));
  }

  neg(): Length {
    return new Length(-this.ticks);
  }

  abs(): Length {
    return this.ticks < 0 ? this.neg() : this;
  }

  cmp(o: Length): -1 | 0 | 1 {
    return this.ticks < o.ticks ? -1 : this.ticks > o.ticks ? 1 : 0;
  }

  equals(o: Length): boolean {
    return this.ticks === o.ticks;
  }

  isZero(): boolean {
    return this.ticks === 0;
  }

  /** Display only. */
  toMm(): number {
    return this.ticks / TICKS_PER_MM;
  }

  toJSON(): number {
    return this.ticks;
  }

  /**
   * Glazier form (`36 3/8"`, `3/8"`, `-1 1/2"`) to 1/maxDen inch: 16 for panels, 32 for cutouts.
   * Rounds the magnitude, so negatives mirror positives; `down` truncates toward zero.
   */
  toFractionalInches(maxDen: InchDenominator = 16, rounding: FractionRounding = 'nearest'): string {
    const step = TICKS_PER_INCH / maxDen;
    const abs = Math.abs(this.ticks);
    const rem = abs % step;
    const n = (abs - rem) / step + (rounding === 'nearest' && 2 * rem >= step ? 1 : 0);
    const whole = Math.floor(n / maxDen);
    let num = n % maxDen;
    let den: number = maxDen;
    while (num !== 0 && num % 2 === 0) {
      num /= 2;
      den /= 2;
    }
    const parts = [whole !== 0 || num === 0 ? String(whole) : '', num !== 0 ? `${num}/${den}` : ''];
    return `${this.ticks < 0 && n !== 0 ? '-' : ''}${parts.filter((p) => p !== '').join(' ')}"`;
  }
}
