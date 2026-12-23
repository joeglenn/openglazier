import { area } from '../geometry/measure.js';
import type { Shape } from '../geometry/types.js';
import { DEFAULT_RULES } from './rules.js';

/** 1 cm = 3200 ticks. */
const TICKS3_PER_CM3 = 3200n ** 3n;

/** floor(area · thickness · density) in grams; the outline area, so holes make it err heavy. */
export function doorWeightGrams(
  p: { readonly shape: Shape; readonly glass: { readonly thicknessTicks: number } },
  densityMgPerCm3 = DEFAULT_RULES.validation.densityMgPerCm3,
): bigint {
  const mg = BigInt(area(p.shape)) * BigInt(p.glass.thicknessTicks) * BigInt(densityMgPerCm3);
  return mg / TICKS3_PER_CM3 / 1000n;
}
