import { priceDesign, type Costing, type PriceOptions, type PricingInput } from './price-design.js';
import type { PriceBook } from './types.js';

const missing = (c: Costing) => c.warnings.filter((w) => w.code === 'MISSING_PRICE').length;

/** One costing per book: cheapest sell first, then fewer MISSING_PRICE warnings first. */
export function compareVendors(
  input: PricingInput,
  books: readonly PriceBook[],
  opts: PriceOptions,
): readonly Costing[] {
  return books
    .map((b) => priceDesign(input, b, opts))
    .sort((a, b) => a.sell.compare(b.sell) || missing(a) - missing(b));
}
