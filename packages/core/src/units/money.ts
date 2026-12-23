const BP_SCALE = 10_000n;

export interface MoneyJSON {
  readonly cents: string;
}

/**
 * Integer cents (plan §2.4, ADR 004). Floats never enter the arithmetic.
 * shortcut: CAD only, add currency when a USD customer appears.
 */
export class Money {
  private constructor(readonly cents: bigint) {}

  /** Throws RangeError for numbers that are not safe integers (pass a bigint for larger amounts). */
  static cents(c: bigint | number): Money {
    if (typeof c === 'number' && !Number.isSafeInteger(c)) {
      throw new RangeError(`Money.cents needs a safe integer, got ${c}`);
    }
    return new Money(BigInt(c));
  }

  static zero(): Money {
    return new Money(0n);
  }

  static fromJSON(v: unknown): Money {
    if (typeof v !== 'object' || v === null) throw new RangeError('Money JSON must be an object');
    const { cents } = v as Partial<Record<keyof MoneyJSON, unknown>>;
    if (typeof cents !== 'string' || !/^-?\d+$/.test(cents)) {
      throw new RangeError('Money JSON cents must be an integer string');
    }
    return new Money(BigInt(cents));
  }

  add(o: Money): Money {
    return new Money(this.cents + o.cents);
  }

  sub(o: Money): Money {
    return new Money(this.cents - o.cents);
  }

  neg(): Money {
    return new Money(-this.cents);
  }

  /**
   * Multiply by basis points (1 bp = 0.01%). Half a cent or more rounds up (CRA RC4022), applied to
   * the magnitude so a credit is the exact mirror of the matching charge.
   */
  mulBp(bp: bigint): Money {
    return this.mulFrac(bp, BP_SCALE);
  }

  /** Multiply by `num / den`, rounding half away from zero (the one money rounding rule). */
  mulFrac(num: bigint, den: bigint): Money {
    if (den <= 0n) throw new RangeError(`mulFrac denominator must be > 0, got ${den}`);
    const n = this.cents * num;
    const abs = n < 0n ? -n : n;
    const q = (2n * abs + den) / (2n * den);
    return new Money(n < 0n ? -q : q);
  }

  /**
   * Splits into parts proportional to `ratios` that sum exactly to this amount (largest-remainder
   * method; ties go to the earlier part).
   */
  allocate(ratios: readonly (bigint | number)[]): Money[] {
    const rs = ratios.map((r) => BigInt(r));
    if (rs.length === 0) throw new RangeError('allocate needs at least one ratio');
    if (rs.some((r) => r < 0n)) throw new RangeError('allocate ratios must be non-negative');
    const sum = rs.reduce((s, r) => s + r, 0n);
    if (sum === 0n) throw new RangeError('allocate ratios must not all be zero');

    const negative = this.cents < 0n;
    const total = negative ? -this.cents : this.cents;
    const shares = rs.map((r) => (total * r) / sum);
    const remainders = rs.map((r, i) => ({ i, rem: (total * r) % sum }));
    let leftover = total - shares.reduce((s, x) => s + x, 0n);
    remainders.sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
    for (const { i } of remainders) {
      if (leftover === 0n) break;
      shares[i] = (shares[i] ?? 0n) + 1n;
      leftover -= 1n;
    }
    return shares.map((s) => new Money(negative ? -s : s));
  }

  compare(o: Money): -1 | 0 | 1 {
    return this.cents < o.cents ? -1 : this.cents > o.cents ? 1 : 0;
  }

  equals(o: Money): boolean {
    return this.cents === o.cents;
  }

  isNegative(): boolean {
    return this.cents < 0n;
  }

  isZero(): boolean {
    return this.cents === 0n;
  }

  /** Display only. Never parse the result back. */
  format(locale = 'en-CA'): string {
    const abs = this.cents < 0n ? -this.cents : this.cents;
    const decimal = `${this.cents < 0n ? '-' : ''}${String(abs / 100n)}.${String(abs % 100n).padStart(2, '0')}`;
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'CAD' }).format(
      decimal as Intl.StringNumericLiteral,
    );
  }

  toJSON(): MoneyJSON {
    return { cents: this.cents.toString() };
  }
}
