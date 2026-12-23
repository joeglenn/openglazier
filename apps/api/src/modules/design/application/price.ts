import type { PriceSummary } from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import {
  mergeBooks,
  priceDesign,
  SAMPLE_BOOK,
  toPricingInput,
  type PriceOptions,
} from '@openglazier/pricing';
import type { CatalogueSnapshot } from '../domain/design.js';

/** What a new design pins: the owner's active books, or the SAMPLE book when there are none. */
export const snapshotOf = (books: CatalogueSnapshot['books']): CatalogueSnapshot =>
  books.length > 0 ? { source: 'price-books', books } : { source: 'sample', books: [SAMPLE_BOOK] };

const SAMPLE: CatalogueSnapshot = snapshotOf([]);

/** The price of a solved design from its pinned catalogue, in contract (JSON) form. */
export function priceSummary(
  result: DesignResult,
  catalog: CatalogueSnapshot | null,
  opts: PriceOptions,
): PriceSummary {
  const { source, books } = catalog ?? SAMPLE;
  const diagnostics: PriceSummary['diagnostics'] =
    source === 'sample'
      ? [
          {
            severity: 'info',
            code: 'CATALOG_SAMPLE',
            message:
              'Priced from the SAMPLE price book: import a supplier price book for real prices',
          },
        ]
      : [];
  const book = mergeBooks(books);
  try {
    const c = priceDesign(toPricingInput(result, book), book, opts);
    return {
      cost: c.cost.toJSON(),
      sell: c.sell.toJSON(),
      marginBp: String(c.marginBp),
      warnings: c.warnings.map((w) =>
        w.code === 'MISSING_PRICE'
          ? w
          : { code: w.code, marginBp: String(w.marginBp), minBp: String(w.minBp) },
      ),
      diagnostics,
    };
  } catch (err) {
    // A book line the design cannot use (a notch priced per lin ft); the design itself stays usable.
    if (!(err instanceof RangeError)) throw err;
    const zero = { cents: '0' };
    return {
      cost: zero,
      sell: zero,
      marginBp: '0',
      warnings: [],
      diagnostics: [
        ...diagnostics,
        { severity: 'error', code: 'PRICE_FAILED', message: err.message },
      ],
    };
  }
}
