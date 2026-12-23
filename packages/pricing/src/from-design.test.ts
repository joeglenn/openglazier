import type { DesignResult, Panel } from '@openglazier/core/design-engine';
import { rect } from '@openglazier/core/geometry';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { mergeBooks, toPricingInput } from './from-design.js';
import type { PriceBook } from './types.js';

const IN = 8128;
const notch = (id: string, offsetTicks: number) =>
  ({
    kind: 'notch',
    id,
    edge: 3,
    offsetTicks,
    widthTicks: 2 * IN,
    depthTicks: IN,
    radiusTicks: 0,
  }) as const;

/** 20"×30" 3/8" clear, flat polish all round, two 2" × 1" hinge notches in the left edge. */
const LITE: Panel = {
  id: 'p1',
  role: 'door',
  shape: rect(20 * IN, 30 * IN),
  glass: { type: 'clear', thicknessTicks: 3048 },
  edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
  features: [
    notch('hinge-1', 5 * IN),
    notch('hinge-2', 23 * IN),
    { kind: 'hole', id: 'h1', center: { x: 10 * IN, y: 15 * IN }, diameterTicks: IN / 2 },
    { kind: 'hole', id: 'h2', center: { x: 10 * IN, y: 20 * IN }, diameterTicks: (3 * IN) / 2 },
    { kind: 'corner-clip', id: 'c1', corner: 2, legTicks: IN },
  ],
  cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN },
};
const result = (
  panels: readonly Panel[],
  hardware: DesignResult['hardware'] = [],
): DesignResult => ({
  panels,
  hardware,
  labour: [
    { code: 'a', minutes: 60 },
    { code: 'b', minutes: 45 },
  ],
  diagnostics: [],
  scene: { panels: [] },
  plan: { segments: [] },
});
const book = (lines: PriceBook['lines'], extra: Partial<PriceBook> = {}): PriceBook => ({
  id: 'b',
  supplierId: 's',
  version: 1,
  lines,
  ...extra,
});
const TRACK_LINFT = book([
  { targetKind: 'hardware', targetKey: 'TRACK', unit: 'linft', cost: Money.cents(1_000n) },
]);

describe('toPricingInput', () => {
  it('20"×30" with flat polish all round and 2 hinge notches → glass, edge, notch, hole and clip processes', () => {
    const p = toPricingInput(result([LITE]), book([]));
    const holes = Math.PI * ((IN / 4) ** 2 + ((3 * IN) / 4) ** 2);
    const [g] = p.glass;
    expect(g).toMatchObject({
      glassKey: 'clear|3048',
      widthTicks: 20 * IN,
      heightTicks: 30 * IN,
      qty: 1,
    });
    // 600 in² less two 2 in² notches, the ½ in² clip and the holes (tessellated at a 1/64" sagitta).
    expect(Math.abs((g?.areaTicks2 ?? 0) - (595.5 * IN * IN - holes))).toBeLessThan(0.1 * IN * IN);
    // 100" round, +1" each notch side (4), and the clip trades 2" of edge for √2".
    const perimeter = (102 + Math.SQRT2) * IN;
    expect(g?.processes).toEqual([
      { key: 'edge:flat-polish', qty: 1, lengthTicks: expect.closeTo(perimeter, -1) as number },
      { key: 'notch:hinge', qty: 2 },
      { key: 'hole:upto-1in', qty: 1 },
      { key: 'hole:1in-2in', qty: 1 },
      { key: 'clip:corner', qty: 1 },
    ]);
    expect([p.labourMinutes, p.hardware, p.extras]).toEqual([105, [], []]);
  });

  it('mixed edgework: each kind gets the length of its own edges; none is not a process', () => {
    const p = toPricingInput(
      result([
        {
          ...LITE,
          features: [],
          edgework: ['none', 'pencil', 'flat-polish', 'pencil'],
        },
      ]),
      book([]),
    );
    expect(p.glass[0]?.processes).toEqual([
      { key: 'edge:pencil', qty: 1, lengthTicks: 60 * IN },
      { key: 'edge:flat-polish', qty: 1, lengthTicks: 20 * IN },
    ]);
  });

  it('hardware: one line per SKU; a lin-ft price buys whole feet of each cut piece', () => {
    const p = toPricingInput(
      result(
        [],
        [
          { sku: 'CLAMP', qty: 2, panelId: 'p1' },
          { sku: 'CLAMP', qty: 4, panelId: 'p2' },
          { sku: 'TRACK', qty: 1, lengthTicks: 60 * IN },
          { sku: 'TRACK', qty: 2, lengthTicks: 61 * IN },
        ],
      ),
      TRACK_LINFT,
    );
    // 60" = 5 ft; 61" rounds up to 6 ft, twice.
    expect(p.hardware).toEqual([
      { sku: 'CLAMP', qty: 6 },
      { sku: 'TRACK', qty: 17 },
    ]);
  });

  it('banded book: edges by glass thickness, holes by diameter, a notch role falls back to notch', () => {
    const each = (targetKey: string) =>
      ({ targetKind: 'process', targetKey, unit: 'each', cost: Money.cents(100n) }) as const;
    const banded = book(
      ['edge:flat-polish|1920', 'edge:flat-polish|3200', 'hole|12192', 'hole|40640', 'notch'].map(
        each,
      ),
    );
    const keys = (p: Panel) =>
      toPricingInput(result([p]), banded).glass[0]?.processes.map((x) => [x.key, x.qty]);
    const hole = (id: string, inches: number) =>
      ({
        kind: 'hole',
        id,
        center: { x: 10 * IN, y: 15 * IN },
        diameterTicks: inches * IN,
      }) as const;
    // 3/8" (3048) takes the 10 mm band; a 1 1/2" hole is still in the first band; a clip has no line.
    expect(
      keys({
        ...LITE,
        features: [...LITE.features.slice(0, 2), hole('h1', 1.5), hole('h2', 2), hole('h3', 6)],
      }),
    ).toEqual([
      ['edge:flat-polish|3200', 1],
      ['notch', 2],
      ['hole|12192', 1],
      ['hole|40640', 1],
      ['hole:over-2in', 1],
    ]);
    // Thicker than every band: the plain key, so the costing reports MISSING_PRICE, never $0.
    expect(keys({ ...LITE, features: [], glass: { type: 'clear', thicknessTicks: 4064 } })).toEqual(
      [['edge:flat-polish', 1]],
    );
  });

  it('each cut-out ring in the glass (a flat-glass outlet) is a cutout:outlet', () => {
    const ring = rect(2 * IN, 4 * IN).outer;
    const p = toPricingInput(
      result([{ ...LITE, features: [], shape: { ...LITE.shape, holes: [ring, ring] } }]),
      book([]),
    );
    expect(p.glass[0]?.processes).toContainEqual({ key: 'cutout:outlet', qty: 2 });
  });
});

describe('mergeBooks', () => {
  it('one book from several suppliers: the first book wins a key both price, min billable from the first that has one', () => {
    const glass = book(
      [{ targetKind: 'glass', targetKey: 'clear|3048', unit: 'sqft', cost: Money.cents(100n) }],
      { minBillable: { minSqftQuarters: 12, roundUpToQuarter: true } },
    );
    const other = book([
      { targetKind: 'glass', targetKey: 'clear|3048', unit: 'sqft', cost: Money.cents(999n) },
      ...TRACK_LINFT.lines,
    ]);
    const m = mergeBooks([other, glass].reverse());
    expect(m.lines.map((l) => [l.targetKey, l.cost.cents])).toEqual([
      ['clear|3048', 100n],
      ['TRACK', 1_000n],
    ]);
    expect(m.minBillable).toEqual({ minSqftQuarters: 12, roundUpToQuarter: true });
    expect(mergeBooks([]).lines).toEqual([]);
  });

  it('a SAMPLE book never wins a key a real book prices, even listed first', () => {
    const sample = { ...TRACK_LINFT, id: 'sample', sample: true } as const;
    const real = book([
      { targetKind: 'hardware', targetKey: 'TRACK', unit: 'linft', cost: Money.cents(1_234n) },
    ]);
    const m = mergeBooks([sample, real]);
    expect([m.lines.map((l) => l.cost.cents), m.id]).toEqual([[1_234n], 'b+sample']);
  });
});

describe('hardware finish', () => {
  const hinge = { targetKind: 'hardware', unit: 'each' } as const;
  const b = book([
    { ...hinge, targetKey: 'HINGE', cost: Money.cents(6_500n) },
    { ...hinge, targetKey: 'HINGE|matte-black', cost: Money.cents(7_200n) },
  ]);
  it('a finish the book prices picks its finish-specific key; any other falls back to the SKU', () => {
    const hw = (finish?: string) =>
      toPricingInput(
        result([], [{ sku: 'HINGE', qty: 2, ...(finish === undefined ? {} : { finish }) }]),
        b,
      ).hardware;
    expect(hw('matte-black')).toEqual([{ sku: 'HINGE|matte-black', qty: 2 }]);
    expect(hw('brushed-brass')).toEqual([{ sku: 'HINGE', qty: 2 }]);
    expect(hw()).toEqual([{ sku: 'HINGE', qty: 2 }]);
  });
});
