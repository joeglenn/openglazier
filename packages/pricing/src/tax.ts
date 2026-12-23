import { Money, type Currency } from '@openglazier/core/units';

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
 * `per-line`: round the tax on each line, then sum.
 * `per-invoice`: sum the taxable amount per tax code, then round once per code.
 */
export type TaxPolicy = 'per-line' | 'per-invoice';

function checkRate(code: TaxCode): void {
  if (code.rateBp < 0n) throw new RangeError(`Tax code ${code.id} has a negative rate`);
}

export function computeTax(
  lines: readonly TaxableLine[],
  policy: TaxPolicy,
  currency: Currency = lines[0]?.amount.currency ?? 'CAD',
): Money {
  const zero = Money.zero(currency);

  if (policy === 'per-line') {
    return lines.reduce(
      (total, l) =>
        l.taxCodes.reduce((sum, code) => {
          checkRate(code);
          return sum.add(l.amount.mulBp(code.rateBp));
        }, total),
      zero,
    );
  }

  const byCode = new Map<string, { code: TaxCode; base: Money }>();
  for (const l of lines) {
    for (const code of l.taxCodes) {
      checkRate(code);
      const group = byCode.get(code.id);
      if (group === undefined) {
        byCode.set(code.id, { code, base: l.amount });
      } else if (group.code.rateBp !== code.rateBp) {
        throw new RangeError(`Tax code ${code.id} used with two different rates`);
      } else {
        group.base = group.base.add(l.amount);
      }
    }
  }
  let total = zero;
  for (const { code, base } of byCode.values()) total = total.add(base.mulBp(code.rateBp));
  return total;
}
