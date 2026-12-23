import type { DesignResult } from '@openglazier/core/design-engine';
import { mergeBooks, toPricingInput } from './from-design.js';
import { priceDesign, type Costing, type PriceOptions } from './price-design.js';
import type { PriceBook } from './types.js';

const missing = (c: Costing) => c.warnings.filter((w) => w.code === 'MISSING_PRICE').length;

/** One supplier's costing: `priceBookId` names its book, `books` are all it was priced from. */
export interface VendorCosting extends Costing {
  readonly books: readonly PriceBook[];
}

/**
 * Spec Q5, one costing per glass supplier: each book whose supplier sells glass, with the hardware
 * suppliers' books pricing the keys it lacks. A SAMPLE glass book competes only when no real one
 * does. Fewest MISSING_PRICE warnings first (a book without the glass price only looks cheap), then
 * cheapest sell.
 */
export function compareVendors(
  result: DesignResult,
  books: readonly PriceBook[],
  opts: PriceOptions,
): readonly VendorCosting[] {
  const fill = books.filter((b) => b.supplierKind === 'hardware');
  const glass = books.filter((b) => b.supplierKind !== 'hardware');
  const real = glass.filter((b) => b.sample !== true);
  const leads = real.length > 0 ? real : glass.length > 0 ? glass : fill;
  return leads
    .map((lead) => {
      const used = [lead, ...fill.filter((b) => b !== lead)];
      const book = mergeBooks(used);
      const c = priceDesign(toPricingInput(result, book), book, opts);
      return { ...c, priceBookId: lead.id, priceBookVersion: lead.version, books: used };
    })
    .sort((a, b) => missing(a) - missing(b) || a.sell.compare(b.sell));
}

/** Whether a price in `c` came from a SAMPLE book: no real book of `books` prices that key. */
export function usesSample(c: Costing, books: readonly PriceBook[]): boolean {
  const real = new Set(
    books
      .filter((b) => b.sample !== true)
      .flatMap((b) => b.lines.map((l) => `${l.targetKind}:${l.targetKey}`)),
  );
  return c.lines.some((l) => l.kind !== 'labour' && !real.has(`${l.kind}:${l.key}`));
}
