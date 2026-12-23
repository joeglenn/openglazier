import { Money } from '@openglazier/core/units';
import type { PriceOptions, PricingInput } from './price-design.js';
import type { PriceBook } from './types.js';

// SYNTHETIC: prices from the Prairie and Northline fixture sheets. TODO(real-data): real books.
export const SYNTHETIC_BOOK: PriceBook = {
  id: 'synthetic',
  supplierId: 'prairie',
  version: 3,
  minBillable: { minSqftQuarters: 12, roundUpToQuarter: true },
  lines: [
    { targetKind: 'glass', targetKey: 'clear|3048', unit: 'sqft', cost: Money.cents(1_860n) },
    {
      targetKind: 'process',
      targetKey: 'edge:flat-polish',
      unit: 'linft',
      cost: Money.cents(245n),
    },
    { targetKind: 'process', targetKey: 'notch:hinge', unit: 'each', cost: Money.cents(2_400n) },
    { targetKind: 'hardware', targetKey: 'NH-PUL-08-BN', unit: 'each', cost: Money.cents(4_495n) },
  ],
};

const IN = 8128;

/** One 20"×30" 3/8" clear lite, flat polish all round (100"), 2 hinge notches, one pull, 90 min. */
export const LITE: PricingInput = {
  glass: [
    {
      glassKey: 'clear|3048',
      widthTicks: 20 * IN,
      heightTicks: 30 * IN,
      areaTicks2: 20 * IN * 30 * IN,
      qty: 1,
      processes: [
        { key: 'edge:flat-polish', qty: 1, lengthTicks: 100 * IN },
        { key: 'notch:hinge', qty: 2 },
      ],
    },
  ],
  hardware: [{ sku: 'NH-PUL-08-BN', qty: 1 }],
  labourMinutes: 90,
  extras: [],
};

export const OPTS: PriceOptions = {
  strategy: { kind: 'cost-plus', markupBp: 3_500n },
  minMarginBp: 2_000n,
  labourRatePerHour: Money.cents(8_500n),
  customerLevelBp: -1_000n,
};
