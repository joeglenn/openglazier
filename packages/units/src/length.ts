export const NM_PER_INCH = 25_400_000;
export const NM_PER_MM = 1_000_000;

export type InchDenominator = 16 | 32 | 64;

/** An exact length in integer nanometres (plan §2.4, ADR 004). */
export class Length {
  static readonly ZERO = new Length(0);

  private constructor(readonly nm: number) {
    if (!Number.isSafeInteger(nm)) throw new RangeError(`Length must be integer nm, got ${nm}`);
  }

  static nm(v: number): Length {
    return new Length(v);
  }

  static mm(v: number): Length {
    return new Length(Math.round(v * NM_PER_MM));
  }

  static inches(whole: number, num = 0, den = 1): Length {
    if (den <= 0) throw new RangeError('denominator must be > 0');
    return new Length(Math.round(whole * NM_PER_INCH + (num * NM_PER_INCH) / den));
  }

  static fromJSON(v: unknown): Length {
    if (typeof v !== 'number') throw new RangeError(`Length JSON must be a number of nm`);
    return new Length(v);
  }

  static min(first: Length, ...rest: readonly Length[]): Length {
    return rest.reduce((m, l) => (l.nm < m.nm ? l : m), first);
  }

  static max(first: Length, ...rest: readonly Length[]): Length {
    return rest.reduce((m, l) => (l.nm > m.nm ? l : m), first);
  }

  add(o: Length): Length {
    return new Length(this.nm + o.nm);
  }

  sub(o: Length): Length {
    return new Length(this.nm - o.nm);
  }

  mul(k: number): Length {
    return new Length(Math.round(this.nm * k));
  }

  neg(): Length {
    return new Length(-this.nm);
  }

  abs(): Length {
    return this.nm < 0 ? this.neg() : this;
  }

  cmp(o: Length): -1 | 0 | 1 {
    return this.nm < o.nm ? -1 : this.nm > o.nm ? 1 : 0;
  }

  equals(o: Length): boolean {
    return this.nm === o.nm;
  }

  isZero(): boolean {
    return this.nm === 0;
  }

  toMm(): number {
    return this.nm / NM_PER_MM;
  }

  toJSON(): number {
    return this.nm;
  }

  /** Nearest fraction of an inch with the given max denominator (16 for panels, 32 for cutouts). */
  toFractionalInches(maxDen: InchDenominator = 16): string {
    const total = Math.round((this.nm * maxDen) / NM_PER_INCH);
    const sign = total < 0 ? '-' : '';
    const abs = Math.abs(total);
    const whole = Math.floor(abs / maxDen);
    let num = abs % maxDen;
    let den: number = maxDen;
    while (num !== 0 && num % 2 === 0) {
      num /= 2;
      den /= 2;
    }
    return `${sign}${whole}${num !== 0 ? ` ${num}/${den}` : ''}"`;
  }
}
