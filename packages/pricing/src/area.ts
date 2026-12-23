import { TICKS_PER_INCH } from '@openglazier/core/units';
import type { MinBillableArea } from './types.js';

export const TICKS_PER_FOOT = 12 * TICKS_PER_INCH;
export const TICKS2_PER_SQFT = TICKS_PER_FOOT * TICKS_PER_FOOT;

/** Billable area in whole ¼ sq ft units: rounded per the rule (up when there is none), then the minimum. */
export function billableSqftQuarters(
  areaTicks2: number,
  rule: MinBillableArea | undefined,
): number {
  const n = BigInt(areaTicks2) * 4n;
  const d = BigInt(TICKS2_PER_SQFT);
  const q = rule?.roundUpToQuarter === false ? (2n * n + d) / (2n * d) : (n + d - 1n) / d;
  return Math.max(rule?.minSqftQuarters ?? 0, Number(q));
}
