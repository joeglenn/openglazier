import { Money } from '@openglazier/core/units';

export interface TaxCode {
  readonly id: string;
  readonly name: string;
  /** Basis points: 500n = 5%. */
  readonly rateBp: bigint;
}

export interface TaxableLine {
  readonly amount: Money;
  /** Empty for exempt lines. */
  readonly taxCodes: readonly TaxCode[];
}

/**
 * `per-line`: round the tax on each line, then sum per code.
 * `per-invoice`: sum the taxable amount per tax code, then round once per code.
 */
export type TaxPolicy = 'per-line' | 'per-invoice';

/** Tax per code id, in first-use order (invoices show GST separately; QBO needs one per code). */
export interface TaxBreakdown {
  readonly byCode: ReadonlyMap<string, Money>;
  readonly total: Money;
}

export type TaxCodeErrorKind = 'NEGATIVE_RATE' | 'RATE_CONFLICT' | 'DUPLICATE_ON_LINE';

export class TaxCodeError extends RangeError {
  constructor(
    readonly kind: TaxCodeErrorKind,
    readonly taxCodeId: string,
    message: string,
  ) {
    super(message);
    this.name = 'TaxCodeError';
  }
}

export function computeTax(lines: readonly TaxableLine[], policy: TaxPolicy): TaxBreakdown {
  const groups = new Map<string, { code: TaxCode; base: Money; perLine: Money }>();
  for (const l of lines) {
    const onLine = new Set<string>();
    for (const code of l.taxCodes) {
      if (code.rateBp < 0n) {
        throw new TaxCodeError('NEGATIVE_RATE', code.id, `Tax code ${code.id} has a negative rate`);
      }
      if (onLine.has(code.id)) {
        throw new TaxCodeError(
          'DUPLICATE_ON_LINE',
          code.id,
          `Tax code ${code.id} is on a line twice`,
        );
      }
      onLine.add(code.id);
      const g = groups.get(code.id) ?? { code, base: Money.zero(), perLine: Money.zero() };
      if (g.code.rateBp !== code.rateBp) {
        throw new TaxCodeError(
          'RATE_CONFLICT',
          code.id,
          `Tax code ${code.id} used with two different rates`,
        );
      }
      g.base = g.base.add(l.amount);
      g.perLine = g.perLine.add(l.amount.mulBp(code.rateBp));
      groups.set(code.id, g);
    }
  }
  const byCode = new Map(
    [...groups].map(([id, g]) => [
      id,
      policy === 'per-line' ? g.perLine : g.base.mulBp(g.code.rateBp),
    ]),
  );
  const total = [...byCode.values()].reduce((sum, tax) => sum.add(tax), Money.zero());
  return { byCode, total };
}
