import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { compareVendors } from './compare.js';
import { LITE, OPTS, SYNTHETIC_BOOK } from './fixtures.test-support.js';
import type { PriceBook } from './types.js';

const repriceGlass = (id: string, cents: bigint): PriceBook => ({
  ...SYNTHETIC_BOOK,
  id,
  lines: SYNTHETIC_BOOK.lines.map((l) =>
    l.targetKind === 'glass' ? { ...l, cost: Money.cents(cents) } : l,
  ),
});
const B_HIGH = repriceGlass('high', 2_500n);
const B_LOW = repriceGlass('low', 1_500n);

describe('compareVendors', () => {
  it('sorts by sell, cheapest first', () => {
    expect(compareVendors(LITE, [B_HIGH, B_LOW], OPTS).map((c) => c.priceBookId)).toEqual([
      'low',
      'high',
    ]);
  });

  it('on equal sell, the book with fewer missing prices comes first', () => {
    // Labour-only input: every book sells the same, the empty book misses the hardware price.
    const input = { ...LITE, glass: [], hardware: [{ sku: 'NH-PUL-08-BN', qty: 0 }] };
    const empty: PriceBook = { ...SYNTHETIC_BOOK, id: 'empty', lines: [] };
    expect(compareVendors(input, [empty, B_LOW], OPTS).map((c) => c.priceBookId)).toEqual([
      'low',
      'empty',
    ]);
  });
});
