import type { PriceBook, PriceBookLine } from './types.js';

/** Moves matched line costs by `pctBp` (350n = +3.5%, half-up) into a new version of the book. */
export function bulkAdjust(
  book: PriceBook,
  pctBp: bigint,
  match: (l: PriceBookLine) => boolean = () => true,
): PriceBook {
  return {
    ...book,
    version: book.version + 1,
    lines: book.lines.map((l) =>
      match(l) ? { ...l, cost: l.cost.mulFrac(10_000n + pctBp, 10_000n) } : l,
    ),
  };
}
