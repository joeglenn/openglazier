import { describe, expect, it } from 'vitest';
import { validate } from '../../design-engine/validation.js';
import { doorWeightGrams } from '../../design-engine/weight.js';
import {
  DOOR_2_SIDELITES_TRANSOM,
  IN,
  R,
  entrance,
  m,
  withParams,
  withoutParam,
} from './fixtures.test-support.js';
import { fitHardware } from './fittings.js';
import { layoutRun } from './layout.js';
import { sizePanels } from './panels.js';
import type { EntranceInput } from './schema.js';

const X = DOOR_2_SIDELITES_TRANSOM;
const fit = (i: EntranceInput, rules = R) => {
  const sized = sizePanels(i, layoutRun(i, rules).slots, rules);
  return fitHardware(i, sized.panels, rules);
};
const panel = (r: ReturnType<typeof fit>, id: string) => {
  const p = r.panels.find((x) => x.id === id);
  if (!p) throw new Error(`no panel ${id}`);
  return p;
};
const check = (r: ReturnType<typeof fit>) =>
  validate(r.panels, { rules: R, hingeRatingGrams: r.ratings, requiredMeasures: [], measures: [] });
const door = { kind: 'door', id: 'd1', pivotSide: 'left' } as const;
const lite = (id: string) => ({ kind: 'fixed', id }) as const;

describe('fitHardware', () => {
  it('the exit door gets 2 patch notches, a lock notch and 5 holes; the BOM matches the table', () => {
    const r = fit(X);
    const d1 = panel(r, 'd1');
    expect(d1.features.map((f) => f.id)).toEqual([
      'patch-1',
      'h1',
      'patch-2',
      'h2',
      'lock-1',
      'h3',
      'h4',
      'h5',
    ]);
    // Patches: bottom-left (offset 0 on edge 0) and top-left (the end of edge 2, which runs right to left).
    expect(d1.features.slice(0, 4)).toEqual([
      {
        kind: 'notch',
        id: 'patch-1',
        edge: 0,
        offsetTicks: 0,
        widthTicks: 12192,
        depthTicks: 8128,
        radiusTicks: 1524,
      },
      { kind: 'hole', id: 'h1', center: { x: 28448, y: 16256 }, diameterTicks: 6096 },
      {
        kind: 'notch',
        id: 'patch-2',
        edge: 2,
        offsetTicks: 292608 - 12192,
        widthTicks: 12192,
        depthTicks: 8128,
        radiusTicks: 1524,
      },
      { kind: 'hole', id: 'h2', center: { x: 28448, y: 679196 - 16256 }, diameterTicks: 6096 },
    ]);
    // Pull holes 3" in from the lock edge, 12" apart about 42".
    expect(d1.features.slice(6)).toEqual([
      { kind: 'hole', id: 'h4', center: { x: 292608 - 24384, y: 36 * IN }, diameterTicks: 6096 },
      { kind: 'hole', id: 'h5', center: { x: 292608 - 24384, y: 48 * IN }, diameterTicks: 6096 },
    ]);
    expect(r.bom.filter((l) => l.panelId === 'd1').map((l) => l.sku)).toEqual([
      'GENERIC-PATCH-BOTTOM',
      'GENERIC-PATCH-TOP',
      'GENERIC-FLOOR-SPRING',
      'GENERIC-PATCH-LOCK',
      'GENERIC-FLOOR-KEEPER',
      'GENERIC-PULL-PAIR',
    ]);
    expect(r.bom).toContainEqual({ sku: 'GENERIC-FLOOR-SPRING', qty: 1, panelId: 'd1' });
    expect(r.bom).toContainEqual({ sku: 'GENERIC-PATCH-TRANSOM', qty: 1, panelId: 'transom' });
    expect(r.bom).toContainEqual({ sku: 'GENERIC-PATCH-CORNER', qty: 2, panelId: 'transom' });
    expect(r.bom).toContainEqual({
      sku: 'GENERIC-U-CHANNEL',
      qty: 1,
      panelId: 'transom',
      lengthTicks: 292608,
    });
    // The transom: a pivot patch over d1's pivot, a corner-patch hole at each end; each sidelite one hole.
    expect(panel(r, 'transom').features.map((f) => f.id)).toEqual(['patch-1', 'h1', 'h2', 'h3']);
    expect(panel(r, 's1').features).toEqual([
      {
        kind: 'hole',
        id: 'h1',
        center: { x: 241808 - 28448, y: 875792 - 16256 },
        diameterTicks: 6096,
      },
    ]);
    expect(panel(r, 's2').features).toEqual([
      { kind: 'hole', id: 'h1', center: { x: 28448, y: 875792 - 16256 }, diameterTicks: 6096 },
    ]);
    expect(r.fittings.get('d1')?.map((f) => f.role)).toEqual(['patch', 'patch', 'patch', 'handle']);
    expect(r.fittings.get('transom')?.map((f) => f.role)).toEqual(['patch', 'patch', 'patch']);
    expect(r.diagnostics).toEqual([]);
  });

  it('pivot right moves the patches to the right-hand corners (open-end notches)', () => {
    const r = fit(
      entrance({
        ...X,
        elements: [lite('s1'), { ...door, pivotSide: 'right', lock: false }, lite('s2')],
      }),
    );
    const d1 = panel(r, 'd1');
    expect(
      d1.features.filter((f) => f.kind === 'notch').map((f) => [f.id, f.edge, f.offsetTicks]),
    ).toEqual([
      ['patch-1', 0, 292608 - 12192],
      ['patch-2', 2, 0],
    ]);
    expect(d1.features.filter((f) => f.kind === 'hole').map((f) => f.center.x)).toEqual([
      292608 - 28448,
      292608 - 28448,
      24384,
      24384,
    ]);
    const t = panel(r, 'transom').features[0];
    expect(t).toMatchObject({ id: 'patch-1', edge: 0, offsetTicks: 292608 - 12192 });
    expect(r.bom.some((l) => l.sku === 'GENERIC-PATCH-LOCK')).toBe(false);
    expect(r.diagnostics).toEqual([]);
  });

  it('1/2" and 3/4" glass: every template hole passes HOLE_TOO_CLOSE_TO_EDGE and HOLE_TOO_SMALL', () => {
    for (const thicknessTicks of [IN / 2, (3 * IN) / 4]) {
      const r = fit(entrance({ ...X, glass: { type: 'clear', thicknessTicks } }));
      // 3/4" makes the exit door 92 kg (DOOR_TOO_HEAVY); only the hole rules matter here.
      expect(check(r).filter((d) => d.code.startsWith('HOLE_'))).toEqual([]);
    }
    // 1" glass outgrows the 3/4" holes.
    const thick = fit(entrance({ ...X, glass: { type: 'clear', thicknessTicks: IN } }));
    expect(check(thick).map((d) => d.code)).toContain('HOLE_TOO_SMALL');
  });

  it('rating = min(patch 88 kg, floor spring 300 kg); a 3/4" 42" × 95 9/16" door (123321 g) → DOOR_TOO_HEAVY (Review Focus 6)', () => {
    // 42" × 95 9/16" × 3/4" = 3010.2 in³ = 49 328.6 cm³ × 2.5 g/cm³ = 123 321 g.
    const heavy = entrance({
      glass: { type: 'clear', thicknessTicks: (3 * IN) / 4 },
      opening: { width: m(42.25 * IN), height: m(96 * IN) },
      elements: [{ ...door, widthTicks: 42 * IN }],
    });
    const r = fit(heavy);
    expect(panel(r, 'd1').cutSize).toEqual({ widthTicks: 42 * IN, heightTicks: 776732 });
    expect(doorWeightGrams(panel(r, 'd1'))).toBe(123321n);
    expect(r.ratings.get('d1')).toBe(88000);
    expect(check(r).map((d) => d.code)).toEqual(['DOOR_TOO_HEAVY']);
    expect(r.bom).toContainEqual({ sku: 'GENERIC-TOP-PIVOT', qty: 1, panelId: 'd1' });
    const pivot = fit(entrance({ ...heavy, elements: [{ ...door, closer: 'free-pivot' }] }));
    expect(pivot.bom).toContainEqual({ sku: 'GENERIC-FLOOR-PIVOT', qty: 1, panelId: 'd1' });
    expect(fit(heavy, withParams({ 'entrance.patchRatingGrams': 400000 })).ratings.get('d1')).toBe(
      300000,
    );
    expect(
      fit(
        entrance({ ...heavy, elements: [{ ...door, closer: 'free-pivot' }] }),
        withParams({ 'entrance.patchRatingGrams': 400000 }),
      ).ratings.get('d1'),
    ).toBe(100000);
  });

  it('the exit door weighs 61620 g and passes', () => {
    // 36" × 83 9/16" × 1/2" = 1504.1 in³ = 24 648.3 cm³ × 2.5 = 61 620 g ≤ 88 000 g.
    const r = fit(X);
    expect(doorWeightGrams(panel(r, 'd1'))).toBe(61620n);
    expect(check(r)).toEqual([]);
  });

  it('U-channel: s1 gets { GENERIC-U-CHANNEL, qty 2, lengthTicks 241808 }; clamps: 3 + 3 on a 59 7/8" lite', () => {
    expect(fit(X).bom).toContainEqual({
      sku: 'GENERIC-U-CHANNEL',
      qty: 2,
      lengthTicks: 241808,
      panelId: 's1',
    });
    const partition = entrance({
      glass: X.glass,
      opening: { width: m(96 * IN), height: m(96 * IN) },
      elements: [
        lite('f1'),
        { kind: 'slider', id: 'sl', clearWidthTicks: 36 * IN, parkSide: 'right' },
      ],
      fixing: 'clamps',
    });
    const r = fit(partition);
    expect(r.bom).toEqual([
      { sku: 'GENERIC-GLASS-CLAMP', qty: 6, panelId: 'f1' },
      { sku: 'GENERIC-SLIDE-TRACK', qty: 1, panelId: 'sl', lengthTicks: 2 * 311808 },
      { sku: 'GENERIC-SLIDE-CARRIER', qty: 2, panelId: 'sl' },
      { sku: 'GENERIC-FLOOR-GUIDE', qty: 1, panelId: 'sl' },
      { sku: 'GENERIC-FLUSH-PULL', qty: 1, panelId: 'sl' },
    ]);
    // 4" in from each end, then evenly: 4", 29 15/16", 55 7/8" along a 59 7/8" edge.
    expect(r.fittings.get('f1')?.map((f) => [f.at.x, f.at.y])).toEqual([
      [4 * IN, 0],
      [243332, 0],
      [486664 - 4 * IN, 0],
      [4 * IN, 778256],
      [243332, 778256],
      [486664 - 4 * IN, 778256],
    ]);
    expect(r.diagnostics).toEqual([]);
  });

  it('a slider over its track rating → SLIDER_TOO_HEAVY', () => {
    const heavy = entrance({
      glass: { type: 'clear', thicknessTicks: (3 * IN) / 4 },
      opening: { width: m(48 * IN), height: m(96 * IN) },
      elements: [{ kind: 'slider', id: 'sl', clearWidthTicks: 48 * IN, parkSide: 'left' }],
    });
    expect(fit(heavy).diagnostics.map((d) => d.code)).toEqual(['SLIDER_TOO_HEAVY']);
  });

  it('transom and fins on clamps: the transom top and each fin get their band', () => {
    const r = fit(entrance({ ...X, fixing: 'clamps' }));
    expect(r.bom).toContainEqual({ sku: 'GENERIC-GLASS-CLAMP', qty: 2, panelId: 'transom' });
    expect(r.bom).toContainEqual({ sku: 'GENERIC-GLASS-CLAMP', qty: 4, panelId: 's1' });
    const fins = fit(
      entrance({
        glass: X.glass,
        opening: X.opening,
        elements: [lite('a'), lite('b')],
        fins: [{ id: 'f1', afterId: 'a', depthTicks: 12 * IN, side: 'inside' }],
      }),
    );
    expect(fins.bom).toContainEqual({ sku: 'GENERIC-FIN-CLAMP', qty: 4, panelId: 'f1' });
    expect(fins.fittings.get('f1')?.map((f) => f.at.x)).toEqual([0, 0, 0, 0]);
  });

  it('a pair pivoting on the meeting edge → PIVOT_MID_TRANSOM', () => {
    const pair = (l: 'left' | 'right', r: 'left' | 'right') =>
      fit(
        entrance({
          ...X,
          opening: { width: m(120 * IN), height: m(108 * IN) },
          elements: [
            lite('s1'),
            { ...door, pivotSide: l },
            { ...door, id: 'd2', pivotSide: r },
            lite('s2'),
          ],
        }),
      );
    const ok = pair('left', 'right');
    expect(ok.diagnostics).toEqual([]);
    expect(ok.bom).toContainEqual({ sku: 'GENERIC-PATCH-TRANSOM', qty: 2, panelId: 'transom' });
    const mid = pair('right', 'left');
    expect(mid.diagnostics.map((d) => [d.code, d.target?.panelId])).toEqual([
      ['PIVOT_MID_TRANSOM', 'd1'],
      ['PIVOT_MID_TRANSOM', 'd2'],
    ]);
    expect(mid.bom.some((l) => l.sku === 'GENERIC-PATCH-TRANSOM')).toBe(false);
  });

  it('patches on a door too narrow for them → FEATURES_OVERLAP on that door; a missing rule → RULE_MISSING', () => {
    const narrow = fit(
      entrance({ ...X, elements: [lite('s1'), { ...door, widthTicks: 2 * IN }, lite('s2')] }),
    );
    expect(narrow.diagnostics.map((d) => [d.code, d.target?.panelId])).toContainEqual([
      'FEATURES_OVERLAP',
      'd1',
    ]);
    const noClamps = { ...R, placements: [] };
    expect(
      fit(entrance({ ...X, fixing: 'clamps' }), noClamps).diagnostics.map((d) => d.code),
    ).toEqual(['RULE_MISSING']);
    expect(
      fit(X, withoutParam('entrance.patchRatingGrams')).diagnostics.map((d) => d.code),
    ).toEqual(['RULE_MISSING']);
  });
});
