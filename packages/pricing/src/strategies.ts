import type { Money } from '@openglazier/core/units';
import type { Strategy } from './types.js';

const BP = 10_000n;

/** Sell price for `cost`. A target margin of 100% or more throws RangeError. */
export function applyStrategy(cost: Money, s: Strategy): Money {
  switch (s.kind) {
    case 'cost-plus':
      return cost.mulFrac(BP + s.markupBp, BP);
    case 'fixed-price':
      return s.sell;
    case 'target-margin':
      return cost.mulFrac(BP, BP - s.marginBp);
  }
}

/** (sell − cost) / sell in basis points, half-up; 0n when sell is not positive. */
export function marginBp(cost: Money, sell: Money): bigint {
  return sell.cents > 0n ? sell.sub(cost).mulFrac(BP, sell.cents).cents : 0n;
}
