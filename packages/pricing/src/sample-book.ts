import { Money } from '@openglazier/core/units';
import type { PriceBook, PriceBookLine } from './types.js';

const line = (
  targetKind: PriceBookLine['targetKind'],
  targetKey: string,
  unit: PriceBookLine['unit'],
  cents: bigint,
): PriceBookLine => ({ targetKind, targetKey, unit, cost: Money.cents(cents) });

/**
 * SAMPLE prices for the generic shower hardware (`GENERIC_SHOWER_CATALOG`) and common glass, so a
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
  ],
};
