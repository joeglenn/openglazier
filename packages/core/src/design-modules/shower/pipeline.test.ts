import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../design-engine/canonical-json.js';
import type { HardwareSpec, SolveContext } from '../../design-engine/spi.js';
import { MAX_COORD_TICKS } from '../../geometry/types.js';
import { BYPASS_60, CORNER, DOOR_PANEL_60, IN, m, nonIntegers } from './fixtures.test-support.js';
import { placeHardware, type HardwareStyle } from './hardware.js';
import { addNotches } from './notches.js';
import { fitToOpening } from './out-of-square.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import { ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { headerLine, sizeSliders } from './sliders.js';
import { buildTopology } from './topology.js';

// Tasks 1–7 chained the way the module will chain them (Task 9 adds validate and the scene).
const STYLE: HardwareStyle = {
  id: 'a',
  name: 'Generic A',
  byRole: { hinge: 'H', clamp: 'C', handle: 'P', track: 'T', header: 'R' },
};
const ctx: SolveContext = {
  rules: SHOWER_DEFAULT_RULES,
  catalog: {
    cutouts: new Map(),
    hardware: new Map<string, HardwareSpec>([
      ['H', { sku: 'H', role: 'hinge', ratingGrams: 22_500, styleIds: ['a'] }],
      ['C', { sku: 'C', role: 'clamp', styleIds: ['a'] }],
      ['P', { sku: 'P', role: 'handle', styleIds: ['a'] }],
      ['T', { sku: 'T', role: 'track', styleIds: ['a'] }],
      ['R', { sku: 'R', role: 'header', styleIds: ['a'] }],
    ]),
  },
  units: 'imperial',
};

function run(input: ShowerInput) {
  const { rules } = ctx;
  const topo = buildTopology(input);
  const sliding = input.system === 'sliding-bypass' || input.system === 'sliding-barn';
  const sized = sliding
    ? sizeSliders(input, topo, rules, STYLE)
    : { bom: [], ...sizePanels(input, topo, rules) };
  const fitted = fitToOpening(input, sized.panels, rules);
  const notched = addNotches(input, fitted.panels, rules);
  const hw = placeHardware(notched.panels, topo, STYLE, ctx);
  const header = headerLine(input, rules, STYLE);
  return {
    panels: hw.panels,
    hardware: [...sized.bom, ...hw.bom, ...(header.line ? [header.line] : [])],
    ratings: hw.ratings,
    diagnostics: [
      ...topo.diagnostics,
      ...sized.diagnostics,
      ...fitted.diagnostics,
      ...notched.diagnostics,
      ...hw.diagnostics,
      ...header.diagnostics,
    ],
  };
}

const measure = fc.record({
  valueTicks: fc.integer({ min: 0, max: 130 * IN }),
  accuracy: fc.constantFrom('accurate' as const, 'approximate' as const),
});
const element = fc.oneof(
  fc.record({ kind: fc.constant('fixed' as const) }),
  fc.record({
    kind: fc.constant('door' as const),
    hingeOn: fc.constantFrom('wall' as const, 'glass' as const),
    hingeSide: fc.constantFrom('left' as const, 'right' as const),
  }),
  fc.record({
    kind: fc.constant('return' as const),
    depth: measure,
    angleDeg: fc.constantFrom(90, 135),
  }),
  fc.record({ kind: fc.constant('slider' as const) }),
  fc.record({ kind: fc.constant('transom' as const), height: measure }),
);
const showerish = fc
  .record({
    system: fc.constantFrom(
      'frameless' as const,
      'semi-frameless' as const,
      'sliding-bypass' as const,
      'sliding-barn' as const,
    ),
    elements: fc.array(element, { minLength: 1, maxLength: 5 }),
    widthTop: fc.option(measure, { nil: undefined }),
    widthMid: fc.option(measure, { nil: undefined }),
    widthBottom: fc.option(measure, { nil: undefined }),
    heightLeft: fc.option(measure, { nil: undefined }),
    heightRight: fc.option(measure, { nil: undefined }),
    finished: fc.integer({ min: 1, max: 100 * IN }),
    knee: fc.option(
      fc.tuple(fc.constantFrom('left' as const, 'right' as const), measure, measure),
      {
        nil: undefined,
      },
    ),
  })
  .map((r): ShowerInput => {
    const opening = Object.fromEntries(
      Object.entries({
        widthTop: r.widthTop,
        widthMid: r.widthMid,
        widthBottom: r.widthBottom,
        heightLeft: r.heightLeft,
        heightRight: r.heightRight,
      }).filter(([, v]) => v !== undefined),
    );
    return ShowerInput.parse({
      ...DOOR_PANEL_60,
      system: r.system,
      elements: r.elements.map((e, i) => ({ ...e, id: `e${String(i)}` })),
      opening: { ...opening, finishedHeightTicks: r.finished },
      ...(r.knee ? { kneeWall: { side: r.knee[0], height: r.knee[1], thickness: r.knee[2] } } : {}),
    });
  });

describe('shower pipeline (Tasks 1–7)', () => {
  const tilted = {
    ...DOOR_PANEL_60,
    opening: {
      ...DOOR_PANEL_60.opening,
      widthBottom: m(59.75 * IN),
      heightLeft: m(72 * IN),
      heightRight: m(71 * IN + 7),
    },
    kneeWall: { side: 'right' as const, height: m(30 * IN), thickness: m(4 * IN), steps: [] },
  };

  it.each([
    ['door + panel', DOOR_PANEL_60],
    ['corner', CORNER],
    ['bypass', BYPASS_60],
    ['out of square, out of level, knee wall', tilted],
  ])('determinism: %s → integers only, and the same JSON twice', (_, input) => {
    const a = run(input);
    expect(nonIntegers(a)).toEqual([]);
    expect(canonicalJson({ ...a, ratings: [...a.ratings] })).toBe(
      canonicalJson({
        ...run(JSON.parse(JSON.stringify(input)) as ShowerInput),
        ratings: [...run(input).ratings],
      }),
    );
  });

  it('the integer scan catches a float', () => {
    expect(nonIntegers({ a: [1, { b: 0.5 }], c: new Map([['k', 2.25]]) })).toEqual([
      '$.a[1].b=0.5',
      '$.c[0][1]=2.25',
    ]);
  });

  it('fuzz: never throws, integers only, no glass of zero size or wider than the widest measure', async () => {
    await fc.assert(
      fc.property(showerish, (input) => {
        const r = run(input);
        expect(nonIntegers(r)).toEqual([]);
        const o = input.opening;
        const widest = Math.max(
          0,
          ...[o.widthTop, o.widthMid, o.widthBottom].map((w) => w?.valueTicks ?? 0),
          ...input.elements.map((e) => (e.kind === 'return' ? (e.depth?.valueTicks ?? 0) : 0)),
        );
        const overlap = SHOWER_DEFAULT_RULES.params['shower.sliderOverlapTicks'] ?? 0;
        for (const p of r.panels) {
          expect(p.cutSize.widthTicks).toBeGreaterThan(0);
          expect(p.cutSize.heightTicks).toBeGreaterThan(0);
          if (p.role !== 'transom') {
            expect(p.cutSize.heightTicks).toBeLessThanOrEqual(o.finishedHeightTicks);
          }
          expect(p.cutSize.widthTicks).toBeLessThanOrEqual(
            widest + (p.role === 'slider' ? 2 * overlap : 0),
          );
          expect(p.cutSize.widthTicks).toBeLessThanOrEqual(MAX_COORD_TICKS);
        }
      }),
      { numRuns: 300 },
    );
  });
});
