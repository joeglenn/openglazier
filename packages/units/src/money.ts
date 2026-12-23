export type Currency = 'CAD' | 'USD';

const CURRENCIES: readonly Currency[] = ['CAD', 'USD'];
const BP_SCALE = 10_000n;

export interface MoneyJSON {
  readonly cents: string;
  readonly currency: Currency;
}

export class CurrencyMismatchError extends Error {
  constructor(a: string, b: string) {
    super(`Currency mismatch ${a} vs ${b}`);
    this.name = 'CurrencyMismatchError';
  }
}

function isCurrency(v: unknown): v is Currency {
  return CURRENCIES.some((c) => c === v);
}

/** Integer cents (plan §2.4, ADR 004). Floats never enter the arithmetic. */
export class Money {
  private constructor(
    readonly cents: bigint,
    readonly currency: Currency,
  ) {}

  /** Throws RangeError for non-integer numbers. */
  static cents(c: bigint | number, cur: Currency = 'CAD'): Money {
    return new Money(BigInt(c), cur);
  }

  static zero(cur: Currency = 'CAD'): Money {
    return new Money(0n, cur);
  }

  static fromJSON(v: unknown): Money {
    if (typeof v !== 'object' || v === null) throw new RangeError('Money JSON must be an object');
    const { cents, currency } = v as Partial<Record<keyof MoneyJSON, unknown>>;
    if (typeof cents !== 'string' || !/^-?\d+$/.test(cents)) {
      throw new RangeError('Money JSON cents must be an integer string');
    }
    if (!isCurrency(currency)) throw new RangeError(`Unsupported currency ${String(currency)}`);
    return new Money(BigInt(cents), currency);
  }

  add(o: Money): Money {
    this.same(o);
    return new Money(this.cents + o.cents, this.currency);
  }

  sub(o: Money): Money {
    this.same(o);
    return new Money(this.cents - o.cents, this.currency);
  }

  neg(): Money {
    return new Money(-this.cents, this.currency);
  }

  /** Multiply by basis points (1 bp = 0.01%) with half-even rounding. */
  mulBp(bp: bigint): Money {
    const n = this.cents * bp;
    const q = n / BP_SCALE;
    const r = n % BP_SCALE;
    const twice = (r < 0n ? -r : r) * 2n;
    const up = twice > BP_SCALE || (twice === BP_SCALE && q % 2n !== 0n);
    return new Money(up ? q + (n < 0n ? -1n : 1n) : q, this.currency);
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
    return shares.map((s) => new Money(negative ? -s : s, this.currency));
  }

  compare(o: Money): -1 | 0 | 1 {
    this.same(o);
    return this.cents < o.cents ? -1 : this.cents > o.cents ? 1 : 0;
  }

  equals(o: Money): boolean {
    return this.currency === o.currency && this.cents === o.cents;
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
    return new Intl.NumberFormat(locale, { style: 'currency', currency: this.currency }).format(
      decimal as Intl.StringNumericLiteral,
    );
  }

  toJSON(): MoneyJSON {
    return { cents: this.cents.toString(), currency: this.currency };
  }

  private same(o: Money): void {
    if (o.currency !== this.currency) throw new CurrencyMismatchError(this.currency, o.currency);
  }
}
