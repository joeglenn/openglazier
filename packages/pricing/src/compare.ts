import { priceDesign, type Costing, type PriceOptions, type PricingInput } from './price-design.js';
import type { PriceBook } from './types.js';

const missing = (c: Costing) => c.warnings.filter((w) => w.code === 'MISSING_PRICE').length;

/**
 * One costing per book: fewest MISSING_PRICE warnings first (a book without the glass price only
 * looks cheap), then cheapest sell.
 */
export function compareVendors(
  input: PricingInput,
  books: readonly PriceBook[],
  opts: PriceOptions,
): readonly Costing[] {
  return books
    .map((b) => priceDesign(input, b, opts))
    .sort((a, b) => missing(a) - missing(b) || a.sell.compare(b.sell));
}
