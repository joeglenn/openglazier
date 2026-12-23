import type { DesignResult, Panel } from '@openglazier/core/design-engine';
import { rect } from '@openglazier/core/geometry';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { toPricingInput } from './from-design.js';
import { poLinesFromDesign, type PoLineDraft } from './po-lines.js';
import { priceDesign } from './price-design.js';
import { SAMPLE_BOOK } from './sample-book.js';
import type { PriceBook } from './types.js';

const IN = 8128;
const BOTH = { kinds: ['glass', 'hardware'], itemQty: 1, units: 'imperial' } as const;

// SYNTHETIC panels and hardware.
const panel = (id: string, role: Panel['role'], w: number, h: number): Panel => ({
  id,
  role,
  shape: rect(w, h),
  glass: { type: 'clear', thicknessTicks: 3048 },
  edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
  features: [],
  cutSize: { widthTicks: w, heightTicks: h },
});
// The shower door-panel template's solved panels and hardware (pinned in core's shower module
// test); pricing may not import design-modules, so the result is copied here.
const DOOR_PANEL: DesignResult = {
  panels: [panel('d1', 'door', 24 * IN, 71.5 * IN), panel('p1', 'fixed', 35.25 * IN, 72 * IN)],
  hardware: [
    { sku: 'GENERIC-HINGE', panelId: 'd1', qty: 2 },
    { sku: 'GENERIC-PULL', panelId: 'd1', qty: 1 },
    { sku: 'GENERIC-CLAMP', panelId: 'p1', qty: 6 },
  ],
  labour: [{ code: 'shower.install.door', minutes: 60 }],
  diagnostics: [],
  scene: { panels: [] },
  plan: { segments: [] },
};

const total = (lines: readonly PoLineDraft[]) =>
  lines.reduce((s, l) => s.add(l.unitCost.mulFrac(BigInt(l.qty), 1n)), Money.zero());

// SYNTHETIC: a header bought by the lin ft, cut twice to 61" (6 ft each) and once to 30" (3 ft).
const RAILS: DesignResult = {
  panels: [],
  hardware: [
    { sku: 'GENERIC-HEADER', qty: 1, lengthTicks: 61 * IN },
    { sku: 'GENERIC-HEADER', qty: 1, lengthTicks: 61 * IN },
    { sku: 'GENERIC-HEADER', qty: 1, lengthTicks: 30 * IN },
  ],
  labour: [],
  diagnostics: [],
  scene: { panels: [] },
  plan: { segments: [] },
};

describe('poLinesFromDesign', () => {
  it('shower door-panel template + SAMPLE_BOOK → 2 glass lines and the hardware summed per SKU', () => {
    const lines = poLinesFromDesign(DOOR_PANEL, SAMPLE_BOOK, BOTH);
    expect(lines.filter((l) => l.kind === 'glass').map((l) => l.description)).toEqual([
      'd1 clear 3/8" 24" × 71 1/2"',
      'p1 clear 3/8" 35 1/4" × 72"',
    ]);
    expect(lines.filter((l) => l.kind === 'glass').map((l) => l.panel?.id)).toEqual(['d1', 'p1']);
    expect(lines.filter((l) => l.kind === 'hardware').map((l) => [l.sku, l.qty])).toEqual([
      ['GENERIC-HINGE', 2],
      ['GENERIC-PULL', 1],
      ['GENERIC-CLAMP', 6],
    ]);
    expect(lines.every((l) => !l.missingPrice)).toBe(true);
  });

  it('Σ unitCost × qty over glass and hardware equals priceDesign(...).cost minus labour', () => {
    for (const r of [DOOR_PANEL, RAILS]) {
      const input = toPricingInput(r, SAMPLE_BOOK);
      const costed = priceDesign({ ...input, labourMinutes: 0 }, SAMPLE_BOOK, {
        strategy: { kind: 'cost-plus', markupBp: 0n },
        minMarginBp: 0n,
        labourRatePerHour: Money.zero(),
      });
      expect(total(poLinesFromDesign(r, SAMPLE_BOOK, BOTH)).cents).toBe(costed.cost.cents);
    }
  });

  it('cut-to-length hardware: one line per length, priced per whole foot', () => {
    const lines = poLinesFromDesign(RAILS, SAMPLE_BOOK, BOTH);
    // GENERIC-HEADER is $12.00/lin ft: 61" buys 6 ft = $72.00, 30" buys 3 ft = $36.00.
    expect(
      lines.map((l) => [l.description, l.qty, l.unitCost.cents, l.lengthTicks, l.panel]),
    ).toEqual([
      ['GENERIC-HEADER × 61"', 2, 7_200n, 61 * IN, null],
      ['GENERIC-HEADER × 30"', 1, 3_600n, 30 * IN, null],
    ]);
  });

  it('a fabricated panel lists its holes, notches and clips', () => {
    const lite: DesignResult = {
      ...RAILS,
      hardware: [],
      panels: [
        {
          id: 'p1',
          role: 'fixed',
          shape: rect(20 * IN, 30 * IN),
          glass: { type: 'low-iron', thicknessTicks: 4064 },
          edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
          features: [
            { kind: 'hole', id: 'h1', center: { x: 5 * IN, y: 5 * IN }, diameterTicks: IN / 2 },
            {
              kind: 'notch',
              id: 'hinge-1',
              edge: 3,
              offsetTicks: 5 * IN,
              widthTicks: 2 * IN,
              depthTicks: IN,
              radiusTicks: 0,
            },
            { kind: 'hole', id: 'h2', center: { x: 9 * IN, y: 5 * IN }, diameterTicks: IN / 2 },
            { kind: 'corner-clip', id: 'c1', corner: 2, legTicks: IN },
          ],
          cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN },
        },
      ],
    };
    expect(poLinesFromDesign(lite, SAMPLE_BOOK, BOTH).map((l) => l.description)).toEqual([
      'p1 low-iron 1/2" 20" × 30", 2 holes, 1 notch, 1 clip',
    ]);
  });

  it('itemQty 3 triples every qty, not the unit cost', () => {
    const one = poLinesFromDesign(DOOR_PANEL, SAMPLE_BOOK, BOTH);
    const three = poLinesFromDesign(DOOR_PANEL, SAMPLE_BOOK, { ...BOTH, itemQty: 3 });
    expect(three.map((l) => [l.qty, l.unitCost.cents])).toEqual(
      one.map((l) => [l.qty * 3, l.unitCost.cents]),
    );
  });

  it('a key the book lacks → unitCost 0 and missingPrice true', () => {
    const hingesOnly: PriceBook = {
      ...SAMPLE_BOOK,
      lines: SAMPLE_BOOK.lines.filter((l) => l.targetKey === 'GENERIC-HINGE'),
    };
    const lines = poLinesFromDesign(DOOR_PANEL, hingesOnly, BOTH);
    expect(lines.map((l) => [l.sku ?? l.panel?.id, l.unitCost.cents, l.missingPrice])).toEqual([
      ['d1', 0n, true],
      ['p1', 0n, true],
      ['GENERIC-HINGE', 6_500n, false],
      ['GENERIC-PULL', 0n, true],
      ['GENERIC-CLAMP', 0n, true],
    ]);
  });

  it('kinds ["hardware"] → no glass lines; metric prints mm', () => {
    const hw = poLinesFromDesign(DOOR_PANEL, SAMPLE_BOOK, { ...BOTH, kinds: ['hardware'] });
    expect(hw.every((l) => l.kind === 'hardware')).toBe(true);
    const glass = poLinesFromDesign(DOOR_PANEL, SAMPLE_BOOK, {
      ...BOTH,
      kinds: ['glass'],
      units: 'metric',
    });
    expect(glass.map((l) => l.description)).toEqual([
      'd1 clear 9.5 mm 609.5 mm × 1816 mm',
      'p1 clear 9.5 mm 895 mm × 1828.5 mm',
    ]);
  });
});

describe('poLinesFromDesign: hardware finish', () => {
  it('a priced finish orders its own SKU; an unpriced one keeps the finish in the description', () => {
    const r: DesignResult = {
      ...DOOR_PANEL,
      hardware: [
        { sku: 'GENERIC-HINGE', panelId: 'd1', qty: 2, finish: 'matte-black' },
        { sku: 'GENERIC-PULL', panelId: 'd1', qty: 1, finish: 'oil-rubbed-bronze' },
      ],
    };
    const hw = poLinesFromDesign(r, SAMPLE_BOOK, { ...BOTH, kinds: ['hardware'] });
    expect(hw.map((l) => [l.sku, l.description, l.unitCost.toJSON().cents])).toEqual([
      ['GENERIC-HINGE|matte-black', 'GENERIC-HINGE|matte-black', '7200'],
      ['GENERIC-PULL', 'GENERIC-PULL oil-rubbed-bronze', '4495'],
    ]);
  });
});
