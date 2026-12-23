import { describe, expect, it } from 'vitest';
import type { HardwareSpec, SolveContext } from '../../design-engine/spi.js';
import { doorWeightGrams } from '../../design-engine/weight.js';
import { validate } from '../../design-engine/validation.js';
import type { CutoutDef } from '../../geometry/features.js';
import { rect } from '../../geometry/ring.js';
import { CORNER, DOOR_PANEL_60, IN, m, nonIntegers } from './fixtures.test-support.js';
import { placeHardware, type HardwareStyle } from './hardware.js';
import { addNotches } from './notches.js';
import { fitToOpening } from './out-of-square.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { buildTopology } from './topology.js';

// SYNTHETIC generic hardware; TODO(real-data): the owner's catalogue.
const HINGE_CUT: CutoutDef = {
  id: 'hinge-cut',
  name: 'Generic hinge cut',
  shape: rect(IN, 2 * IN, { x: IN / 2, y: -IN }),
};
const spec = (sku: string, role: HardwareSpec['role'], extra: Partial<HardwareSpec> = {}) =>
  [sku, { sku, role, styleIds: ['a', 'b'], ...extra }] as const;
const HARDWARE = new Map<string, HardwareSpec>([
  spec('HINGE-15', 'hinge', { ratingGrams: 15_000, cutoutDefId: 'hinge-cut' }),
  spec('HINGE-22', 'hinge', { ratingGrams: 22_500 }),
  spec('HINGE-UNRATED', 'hinge'),
  spec('CLAMP-A', 'clamp'),
  spec('CLAMP-B', 'clamp'),
  spec('PULL-A', 'handle'),
  spec('PULL-B', 'handle'),
]);
const STYLE_A: HardwareStyle = {
  id: 'a',
  name: 'Generic A',
  byRole: { hinge: 'HINGE-22', clamp: 'CLAMP-A', handle: 'PULL-A' },
};
const STYLE_B: HardwareStyle = {
  id: 'b',
  name: 'Generic B',
  byRole: { hinge: 'HINGE-15', clamp: 'CLAMP-B', handle: 'PULL-B' },
};
const ctx: SolveContext = {
  rules: SHOWER_DEFAULT_RULES,
  catalog: { cutouts: new Map([[HINGE_CUT.id, HINGE_CUT]]), hardware: HARDWARE },
  units: 'imperial',
};

const place = (i: ShowerInput, style: HardwareStyle = STYLE_A) => {
  const topo = buildTopology(i);
  const sized = sizePanels(i, topo, ctx.rules);
  const notched = addNotches(i, fitToOpening(i, sized.panels, ctx.rules).panels, ctx.rules);
  return placeHardware(notched.panels, topo, style, ctx);
};
const qty = (r: ReturnType<typeof place>, sku: string, panelId?: string) =>
  r.bom
    .filter((l) => l.sku === sku && (panelId === undefined || l.panelId === panelId))
    .reduce((s, l) => s + l.qty, 0);
const weightDiagnostics = (r: ReturnType<typeof place>) =>
  validate(r.panels, {
    rules: ctx.rules,
    hingeRatingGrams: r.ratings,
    requiredMeasures: [],
    measures: [],
  }).filter((d) => d.code === 'DOOR_TOO_HEAVY' || d.code === 'HINGE_RATING_UNKNOWN');

/** A lone 32" × 76" door: opening 32 ½" less two ¼" gaps; 76 ½" less the ½" under-door gap. */
const DOOR_32x76: ShowerInput = {
  ...DOOR_PANEL_60,
  elements: [{ kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' }],
  opening: { widthBottom: m(32.5 * IN), finishedHeightTicks: 76.5 * IN },
};
const withStyleHinge = (sku: string): HardwareStyle => ({
  ...STYLE_A,
  byRole: { ...STYLE_A.byRole, hinge: sku },
});

describe('placeHardware', () => {
  it('a 71 1/2" door gets 2 hinges; a 78" door gets 3', () => {
    const tall = {
      ...DOOR_PANEL_60,
      opening: { ...DOOR_PANEL_60.opening, finishedHeightTicks: 78.5 * IN },
    };
    expect([qty(place(DOOR_PANEL_60), 'HINGE-22'), qty(place(tall), 'HINGE-22')]).toEqual([2, 3]);
  });

  it('hinges sit 7" from the top and bottom of the hinge edge; the pull at mid-height opposite', () => {
    // d1 is 24" × 71 ½" with its bottom at y = ½" (the under-door gap): hinges at y = ½ + 7 = 7 ½" and
    // 72 − 7 = 65"; the pull on the right edge at (½ + 72) / 2 = 36 ¼".
    const d1 = place(DOOR_PANEL_60, STYLE_B).panels.find((p) => p.id === 'd1');
    expect(d1?.features).toEqual([
      { kind: 'cutout', id: 'hinge-1', defId: 'hinge-cut', at: { x: 0, y: 7.5 * IN }, rotation: 0 },
      { kind: 'cutout', id: 'hinge-2', defId: 'hinge-cut', at: { x: 0, y: 65 * IN }, rotation: 0 },
    ]);
    expect(qty(place(DOOR_PANEL_60), 'PULL-A', 'd1')).toBe(1);
  });

  // p1 is 35 ¼" × 72": the curb edge (35 ¼" ≤ 36" → 2 clamps) and the wall edge (72" > 60" → 4).
  it('a 35 1/4" fixed panel: 2 clamps on the curb edge, 4 on its 72" wall-glass edge', () => {
    expect(qty(place(DOOR_PANEL_60), 'CLAMP-A', 'p1')).toBe(6);
  });

  // Knee wall 36" × 4 1/2" on the right: the notch is 4 3/4" wide and 36 1/4" deep (¼" gap each), so
  // p1 keeps 35 1/4 − 4 3/4 = 30 1/2" of curb edge (2 clamps) and 72 − 36 1/4 = 35 3/4" of wall edge (2).
  it('a knee-wall panel: clamps only on the edges the notch leaves, counted by their cut length', () => {
    const knee: ShowerInput = {
      ...DOOR_PANEL_60,
      kneeWall: { side: 'right', height: m(36 * IN), thickness: m(4.5 * IN), steps: [] },
    };
    const r = place(knee);
    const clamps = r.fittings.get('p1')?.filter((f) => f.role === 'clamp') ?? [];
    const bottom = clamps.filter((f) => f.at.y === 0);
    const wall = clamps.filter((f) => f.at.y > 0);
    expect(qty(r, 'CLAMP-A', 'p1')).toBe(4);
    expect([bottom.length, wall.length]).toEqual([2, 2]);
    expect(bottom.every((f) => f.at.x <= 30.5 * IN)).toBe(true);
    expect(wall.every((f) => f.at.y >= 36.25 * IN)).toBe(true);
  });

  it('corner: the glass-to-glass joint is clamped once, on the return', () => {
    // p1 47 ½" × 72": curb 3 + left wall 4; r1 35 ½" × 72": curb 2 + 90° joint 4 + right wall 4
    const r = place(CORNER);
    expect([qty(r, 'CLAMP-A', 'p1'), qty(r, 'CLAMP-A', 'r1')]).toEqual([7, 10]);
  });

  // 32" × 76" × 3/8": 2432 in² × 6.4516 cm²/in² × 0.9525 cm × 2.5 g/cm³ = 37 362.5 → 37 362 g.
  it('3/8" 32"×76" door (37 362 g) on light hinges rated 15 kg each (30 kg pair) → DOOR_TOO_HEAVY', () => {
    const r = place(DOOR_32x76, withStyleHinge('HINGE-15'));
    const d1 = r.panels[0];
    expect(d1 && doorWeightGrams(d1)).toBe(37_362n);
    expect([r.ratings.get('d1'), weightDiagnostics(r).map((d) => [d.code, d.severity])]).toEqual([
      30_000,
      [['DOOR_TOO_HEAVY', 'error']],
    ]);
  });

  it('the same door on 22.5 kg hinges (45 kg pair) → no weight error', () => {
    const r = place(DOOR_32x76, withStyleHinge('HINGE-22'));
    expect([r.ratings.get('d1'), weightDiagnostics(r)]).toEqual([45_000, []]);
  });

  it('an owner-added hinge with no ratingGrams → HINGE_RATING_UNKNOWN warning only', () => {
    const r = place(DOOR_32x76, withStyleHinge('HINGE-UNRATED'));
    expect(r.ratings.has('d1')).toBe(true);
    expect(weightDiagnostics(r).map((d) => [d.code, d.severity])).toEqual([
      ['HINGE_RATING_UNKNOWN', 'warning'],
    ]);
    expect(r.diagnostics).toEqual([]);
  });

  it('switching style changes every hinge, clamp and pull SKU in one call', () => {
    const skus = (s: HardwareStyle) => new Set(place(DOOR_PANEL_60, s).bom.map((l) => l.sku));
    expect([skus(STYLE_A), skus(STYLE_B)]).toEqual([
      new Set(['HINGE-22', 'PULL-A', 'CLAMP-A']),
      new Set(['HINGE-15', 'PULL-B', 'CLAMP-B']),
    ]);
  });

  it('a style missing a role it needs → STYLE_MISSING_ROLE; an unknown or wrong-role SKU is an error', () => {
    const missing = place(DOOR_PANEL_60, {
      ...STYLE_A,
      byRole: { hinge: 'HINGE-22', handle: 'PULL-A' },
    });
    expect(missing.diagnostics.map((d) => d.code)).toEqual(['STYLE_MISSING_ROLE']);
    const bad = place(DOOR_PANEL_60, {
      ...STYLE_A,
      byRole: { hinge: 'NOPE', clamp: 'PULL-A', handle: 'PULL-A' },
    });
    expect(bad.diagnostics.map((d) => d.code)).toEqual([
      'HARDWARE_UNKNOWN',
      'HARDWARE_ROLE_MISMATCH',
    ]);
    expect(bad.ratings.get('d1')).toBeUndefined();
  });

  it('a hinge cut that falls off the glass → the geometry error, on that panel', () => {
    const narrow: CutoutDef = { ...HINGE_CUT, shape: rect(IN, 2 * IN, { x: -IN, y: -IN }) };
    const r = placeHardware(place(DOOR_PANEL_60).panels, buildTopology(DOOR_PANEL_60), STYLE_B, {
      ...ctx,
      catalog: { ...ctx.catalog, cutouts: new Map([[narrow.id, narrow]]) },
    });
    expect(r.diagnostics.map((d) => [d.code, d.target?.panelId])).toEqual([
      ['FEATURE_OUTSIDE_PANEL', 'd1'],
      ['FEATURE_OUTSIDE_PANEL', 'd1'],
    ]);
  });

  it('every number in the result is an integer', () => {
    const tilted = {
      ...DOOR_PANEL_60,
      opening: { ...DOOR_PANEL_60.opening, heightLeft: m(72 * IN), heightRight: m(71 * IN + 5) },
    };
    expect(nonIntegers(place(tilted, STYLE_B))).toEqual([]);
  });
});
