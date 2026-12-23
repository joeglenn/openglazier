import type { Money } from '@openglazier/core/units';
import type { PriceBookLine } from '../types.js';

export interface LineChange {
  /** `${targetKind}:${targetKey}` */
  readonly key: string;
  readonly from: Money;
  readonly to: Money;
  /** (to − from) / from in basis points, half-up; 0n when `from` is zero. */
  readonly pctBp: bigint;
  /** |pct| > 50%, a zero price on either side, or a changed unit: the owner checks before commit. */
  readonly suspicious: boolean;
}

export interface PriceDiff {
  readonly added: readonly PriceBookLine[];
  readonly removed: readonly PriceBookLine[];
  readonly changed: readonly LineChange[];
  readonly unchanged: number;
}

const keyOf = (l: PriceBookLine) => `${l.targetKind}:${l.targetKey}`;

/** Compares an import against the active book (null when the supplier has none yet). */
export function diffBooks(
  current: readonly PriceBookLine[] | null,
  next: readonly PriceBookLine[],
): PriceDiff {
  const before = new Map((current ?? []).map((l) => [keyOf(l), l]));
  const nextKeys = new Set(next.map(keyOf));
  const added: PriceBookLine[] = [];
  const changed: LineChange[] = [];
  let unchanged = 0;
  for (const l of next) {
    const key = keyOf(l);
    const old = before.get(key);
    if (!old) added.push(l);
    else if (old.cost.equals(l.cost) && old.unit === l.unit) unchanged++;
    else {
      const from = old.cost.cents;
      const pctBp = from > 0n ? l.cost.sub(old.cost).mulFrac(10_000n, from).cents : 0n;
      const big = pctBp > 5_000n || pctBp < -5_000n;
      const suspicious = big || from === 0n || l.cost.isZero() || old.unit !== l.unit;
      changed.push({ key, from: old.cost, to: l.cost, pctBp, suspicious });
    }
  }
  const removed = (current ?? []).filter((l) => !nextKeys.has(keyOf(l)));
  return { added, removed, changed, unchanged };
}
