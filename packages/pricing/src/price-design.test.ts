import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { LITE, OPTS, SYNTHETIC_BOOK } from './fixtures.test-support.js';
import { priceDesign, type PricingInput } from './price-design.js';

const withProcess = (input: PricingInput, key: string): PricingInput => ({
  ...input,
  glass: input.glass.map((g) => ({ ...g, processes: [...g.processes, { key, qty: 1 }] })),
});

const HARDWARE_ONLY: PricingInput = {
  glass: [],
  hardware: [{ sku: 'HW-100', qty: 1 }],
  labourMinutes: 0,
  extras: [],
};
const HW_BOOK = {
  ...SYNTHETIC_BOOK,
  lines: [
    { targetKind: 'hardware', targetKey: 'HW-100', unit: 'each', cost: Money.cents(10_000n) },
  ],
} as const;

describe('priceDesign', () => {
  // glass 4.25 sq ft × $18.60 = $79.05; polish 100/12 ft × $2.45 = $20.4166… → $20.42;
  // notches 2 × $24.00 = $48.00; pull $44.95; labour 1.5 h × $85 = $127.50. Cost $319.92.
  // Sell 319.92 × 1.35 = 431.892 → $431.89; × 0.90 = 388.701 → $388.70. Margin 6878/38870 → 1769 bp.
  it('golden: door-panel lite', () => {
    const c = priceDesign(LITE, SYNTHETIC_BOOK, OPTS);
    expect(c.lines.map((l) => [l.key, l.cost.cents])).toEqual([
      ['clear|3048', 7_905n],
      ['edge:flat-polish', 2_042n],
      ['notch:hinge', 4_800n],
      ['NH-PUL-08-BN', 4_495n],
      ['labour', 12_750n],
    ]);
    expect(c.cost.cents).toBe(31_992n);
    expect(c.sell.cents).toBe(38_870n);
    expect(c.marginBp).toBe(1_769n);
    expect(c.warnings).toEqual([{ code: 'MARGIN_BELOW_MIN', marginBp: 1_769n, minBp: 2_000n }]);
    expect([c.priceBookId, c.priceBookVersion]).toEqual([
      SYNTHETIC_BOOK.id,
      SYNTHETIC_BOOK.version,
    ]);
  });

  it('a process with no price line → MISSING_PRICE, and the rest is still priced', () => {
    const c = priceDesign(withProcess(LITE, 'cutout:pet-door'), SYNTHETIC_BOOK, OPTS);
    expect(c.warnings).toContainEqual({ code: 'MISSING_PRICE', key: 'cutout:pet-door' });
    expect(c.cost.cents).toBe(31_992n);
  });

  it('fixed price $110 on $100 cost → MARGIN_BELOW_MIN 909 bp', () => {
    const c = priceDesign(HARDWARE_ONLY, HW_BOOK, {
      ...OPTS,
      strategy: { kind: 'fixed-price', sell: Money.cents(11_000n) },
      customerLevelBp: undefined,
    });
    expect([c.cost.cents, c.sell.cents, c.marginBp]).toEqual([10_000n, 11_000n, 909n]);
    expect(c.warnings).toEqual([{ code: 'MARGIN_BELOW_MIN', marginBp: 909n, minBp: 2_000n }]);
  });

  it('two lites double the glass and process lines; extras pass through at cost', () => {
    const two: PricingInput = {
      ...LITE,
      glass: LITE.glass.map((g) => ({ ...g, qty: 2 })),
      hardware: [],
      labourMinutes: 0,
      extras: [{ description: 'Parking', sell: Money.cents(2_000n) }],
    };
    // glass 2 × 4.25 × 18.60 = 158.10; polish 200/12 × 2.45 = 40.833 → 40.83; notches 4 × 24 = 96.
    // Cost 294.93 + 20.00 extras = 314.93. Sell 294.93 × 1.35 = 398.1555 → 398.16, + 20 = 418.16,
    // × 0.9 = 376.344 → 376.34.
    const c = priceDesign(two, SYNTHETIC_BOOK, { ...OPTS, minMarginBp: 0n });
    expect(c.lines.filter((l) => l.kind !== 'labour').map((l) => [l.qty, l.cost.cents])).toEqual([
      [2, 15_810n],
      [2, 4_083n],
      [4, 9_600n],
    ]);
    expect([c.cost.cents, c.sell.cents, c.warnings]).toEqual([31_493n, 37_634n, []]);
  });

  it('a lin-ft price on a process without a length is a programming error', () => {
    const noLength: PricingInput = {
      ...LITE,
      glass: LITE.glass.map((g) => ({ ...g, processes: [{ key: 'edge:flat-polish', qty: 1 }] })),
    };
    expect(() => priceDesign(noLength, SYNTHETIC_BOOK, OPTS)).toThrow(RangeError);
  });

  it('missing glass and hardware prices are each reported', () => {
    const c = priceDesign(LITE, { ...SYNTHETIC_BOOK, lines: [] }, OPTS);
    expect(c.warnings.filter((w) => w.code === 'MISSING_PRICE')).toHaveLength(4);
    expect(c.cost.cents).toBe(12_750n);
  });
});
