import { Money } from '@openglazier/core/units';
import type { PriceBook, PriceBookLine } from './types.js';

const line = (
  targetKind: PriceBookLine['targetKind'],
  targetKey: string,
  unit: PriceBookLine['unit'],
  cents: bigint,
): PriceBookLine => ({ targetKind, targetKey, unit, cost: Money.cents(cents) });

/**
 * SAMPLE prices for the generic shower and entrance hardware and common glass, so a
 * design shows a price before the owner imports a price book. TODO(real-data): never quote from it.
 */
export const SAMPLE_BOOK: PriceBook = {
  id: 'sample',
  supplierId: 'sample',
  version: 1,
  minBillable: { minSqftQuarters: 12, roundUpToQuarter: true },
  lines: [
    line('glass', 'clear|2032', 'sqft', 1_450n),
    line('glass', 'clear|3048', 'sqft', 1_860n),
    line('glass', 'clear|4064', 'sqft', 2_610n),
    line('glass', 'low-iron|3048', 'sqft', 2_375n),
    line('glass', 'low-iron|4064', 'sqft', 3_440n),
    line('process', 'edge:flat-polish', 'linft', 245n),
    line('process', 'edge:pencil', 'linft', 205n),
    line('process', 'hole:upto-1in', 'each', 810n),
    line('process', 'hole:1in-2in', 'each', 1_210n),
    line('process', 'notch:hinge', 'each', 1_100n),
    line('process', 'notch:knee-wall', 'each', 2_400n),
    line('process', 'clip:corner', 'each', 575n),
    line('hardware', 'GENERIC-HINGE', 'each', 6_500n),
    line('hardware', 'GENERIC-CLAMP', 'each', 1_800n),
    line('hardware', 'GENERIC-PULL', 'each', 4_495n),
    line('hardware', 'GENERIC-HEADER', 'linft', 1_200n),
    line('hardware', 'GENERIC-TRACK', 'linft', 2_100n),
    // Entrance and partition hardware (entrance module).
    line('glass', 'clear|6096', 'sqft', 3_980n),
    line('process', 'notch:patch', 'each', 2_200n),
    line('process', 'notch:lock', 'each', 2_200n),
    line('hardware', 'GENERIC-PATCH-BOTTOM', 'each', 18_500n),
    line('hardware', 'GENERIC-PATCH-TOP', 'each', 16_500n),
    line('hardware', 'GENERIC-PATCH-LOCK', 'each', 21_000n),
    line('hardware', 'GENERIC-PATCH-TRANSOM', 'each', 17_500n),
    line('hardware', 'GENERIC-PATCH-CORNER', 'each', 19_500n),
    line('hardware', 'GENERIC-FLOOR-SPRING', 'each', 62_000n),
    line('hardware', 'GENERIC-FLOOR-PIVOT', 'each', 9_500n),
    line('hardware', 'GENERIC-FLOOR-KEEPER', 'each', 4_500n),
    line('hardware', 'GENERIC-TOP-PIVOT', 'each', 7_500n),
    line('hardware', 'GENERIC-PULL-PAIR', 'each', 14_000n),
    line('hardware', 'GENERIC-U-CHANNEL', 'linft', 1_650n),
    line('hardware', 'GENERIC-GLASS-CLAMP', 'each', 2_400n),
    line('hardware', 'GENERIC-FIN-CLAMP', 'each', 3_600n),
    line('hardware', 'GENERIC-SLIDE-TRACK', 'linft', 4_800n),
    line('hardware', 'GENERIC-SLIDE-CARRIER', 'each', 5_500n),
    line('hardware', 'GENERIC-FLOOR-GUIDE', 'each', 2_500n),
    line('hardware', 'GENERIC-FLUSH-PULL', 'each', 3_200n),
  ],
};
