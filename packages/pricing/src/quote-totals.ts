import { Money } from '@openglazier/core/units';
import { marginBp } from './strategies.js';
import { computeTax, type TaxCode } from './tax.js';

export interface QuoteLineAmounts {
  readonly qty: number;
  readonly unitPrice: Money;
  /** Per unit, like `unitPrice`. */
  readonly cost: Money;
  readonly taxCodes: readonly TaxCode[];
}

export interface OptionTotals {
  readonly subtotal: Money;
  /** First-use order. */
  readonly taxes: readonly { readonly taxCodeId: string; readonly amount: Money }[];
  readonly total: Money;
  readonly cost: Money;
  readonly marginBp: bigint;
  readonly warnings: readonly 'MARGIN_BELOW_MIN'[];
}

export function quoteOptionTotals(
  lines: readonly QuoteLineAmounts[],
  minMarginBp: bigint,
): OptionTotals {
  const priced = lines.map((l) => ({
    amount: l.unitPrice.mulFrac(BigInt(l.qty), 1n),
    cost: l.cost.mulFrac(BigInt(l.qty), 1n),
    taxCodes: l.taxCodes,
  }));
  const subtotal = priced.reduce((s, l) => s.add(l.amount), Money.zero());
  const cost = priced.reduce((s, l) => s.add(l.cost), Money.zero());
  const tax = computeTax(priced, 'per-invoice');
  const margin = marginBp(cost, subtotal);
  return {
    subtotal,
    taxes: [...tax.byCode].map(([taxCodeId, amount]) => ({ taxCodeId, amount })),
    total: subtotal.add(tax.total),
    cost,
    marginBp: margin,
    warnings: lines.length > 0 && margin < minMarginBp ? ['MARGIN_BELOW_MIN'] : [],
  };
}
