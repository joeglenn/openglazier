import { describe, expect, it } from 'vitest';
import type { RuleSet } from '../../design-engine/rules.js';
import { bbox } from '../../geometry/measure.js';
import type { Shape } from '../../geometry/types.js';
import { parseLength } from '../../units/parse.js';
import {
  CORNER,
  DOOR_PANEL_60,
  IN,
  m,
  nonIntegers,
  withOpening,
  withParams,
} from './fixtures.test-support.js';
import { fitToOpening } from './out-of-square.js';
// The version-1 rules: no panel-bottom gap, so these hand calcs keep the curb as the glass bottom.
import { SHOWER_RULES_V1 as SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerElement, ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { buildTopology } from './topology.js';

const fit = (i: ShowerInput, rules: RuleSet = SHOWER_DEFAULT_RULES) =>
  fitToOpening(i, sizePanels(i, buildTopology(i), rules).panels, rules);
const ticks = (s: string | undefined) => {
  if (s === undefined) return undefined;
  const r = parseLength(s, 'in');
  if (!r.ok) throw new Error(s);
  return m(r.value.ticks);
};
const withWidths = (i: ShowerInput, top?: string, mid?: string, bottom?: string): ShowerInput => {
  const [widthTop, widthMid, widthBottom] = [ticks(top), ticks(mid), ticks(bottom)];
  return {
    ...i,
    opening: {
      finishedHeightTicks: i.opening.finishedHeightTicks,
      ...(widthTop ? { widthTop } : {}),
      ...(widthMid ? { widthMid } : {}),
      ...(widthBottom ? { widthBottom } : {}),
    },
  };
};
const v = (s: Shape) => s.outer.vertices;
const isRect = (s: Shape) => {
  const [a, b, c, d] = v(s);
  return v(s).length === 4 && a?.y === b?.y && b?.x === c?.x && c?.y === d?.y && d?.x === a?.x;
};
/** Edge 2 runs along the top, edge 0 along the bottom. */
const edgeWidthsTopBottom = (s: Shape) => {
  const [a, b, c, d] = v(s);
  return [Math.abs((c?.x ?? 0) - (d?.x ?? 0)), Math.abs((b?.x ?? 0) - (a?.x ?? 0))];
};
const panelOf = (r: ReturnType<typeof fit>, id: string) => {
  const p = r.panels.find((x) => x.id === id);
  if (!p) throw new Error(`no panel ${id}`);
  return p;
};

describe('fitToOpening', () => {
  // widths 60 / 60 1/16 / 59 15/16: bow 1/8 ≤ tolerance → straight cut at 59 15/16
  // → panel 59 15/16 − 3 × ¼ − 24 = 35 3/16" = 286 004 ticks
  it('bow within tolerance → rectangle from the minimum width', () => {
    const r = fit(withWidths(DOOR_PANEL_60, '60', '60 1/16', '59 15/16'));
    const p1 = panelOf(r, 'p1');
    expect([isRect(p1.shape), p1.widthTicks, r.diagnostics]).toEqual([true, 286_004, []]);
  });

  // widths top 60, bottom 59 3/4: bow 1/4 > 1/8 → trapezoid; the straight width is 59 3/4 − ¾ − 24 = 35"
  // (284 480), and the top gains the extra ¼": 35 ¼" (286 512)
  it('bow over tolerance → trapezoid with the exact top and bottom widths, on the wall side', () => {
    const p1 = panelOf(fit(withWidths(DOOR_PANEL_60, '60', undefined, '59 3/4')), 'p1');
    expect(edgeWidthsTopBottom(p1.shape)).toEqual([286_512, 284_480]);
    const [a, , , d] = v(p1.shape);
    expect(a?.x).toBe(d?.x); // the door-side edge stays plumb; the right (wall) edge leans
    expect([p1.widthTicks, p1.heightTicks]).toEqual([286_512, 72 * IN]);
  });

  it('top < bottom ("out of order") → narrow at the TOP, not mirrored', () => {
    const p1 = panelOf(fit(withWidths(DOOR_PANEL_60, '59 3/4', undefined, '60')), 'p1');
    expect(edgeWidthsTopBottom(p1.shape)).toEqual([284_480, 286_512]);
  });

  it('a fixed panel on the LEFT wall leans its left edge; the door stays rectangular', () => {
    const els: ShowerElement[] = [
      { kind: 'fixed', id: 'p1' },
      { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'right' },
    ];
    const r = fit(withWidths({ ...DOOR_PANEL_60, elements: els }, '59 3/4', undefined, '60'));
    const [a, b, c, d] = v(panelOf(r, 'p1').shape);
    expect([b?.x === c?.x, a?.x, d?.x]).toEqual([true, 0, IN / 4]);
    expect(isRect(panelOf(r, 'd1').shape)).toBe(true);
  });

  it('a mid width narrower than the trapezoid gives there → both ends shrink (never oversize)', () => {
    // top 60, bottom 59 1/2: a straight wall edge gives 59 3/4 at mid height, but mid is 59 5/8, so both
    // ends lose 1/8". Base = 59 1/2 − ¾ − 24 = 34 3/4"; top 34 3/4 + ½ − 1/8 = 35 1/8";
    // bottom 34 3/4 − 1/8 = 34 5/8".
    const p1 = panelOf(fit(withWidths(DOOR_PANEL_60, '60', '59 5/8', '59 1/2')), 'p1');
    expect(edgeWidthsTopBottom(p1.shape)).toEqual([35.125 * IN, 34.625 * IN]);
  });

  it('a mid width that leaves the shaped panel no bottom → PANEL_TOO_SMALL, panel dropped', () => {
    // extra top 70 1/4", so mid needs both ends 35 1/8" in: the 35" bottom goes below zero
    const r = fit(withWidths(DOOR_PANEL_60, '130', '59 3/4', '59 3/4'));
    expect(r.diagnostics.map((d) => [d.code, d.target?.panelId])).toEqual([
      ['PANEL_TOO_SMALL', 'p1'],
    ]);
    expect(r.panels.map((p) => p.id)).toEqual(['d1']);
  });

  it('door at both walls → OUT_OF_SQUARE_NO_FIXED_PANEL warning, straight cut', () => {
    const els: ShowerElement[] = [
      { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
      { kind: 'door', id: 'd2', hingeOn: 'wall', hingeSide: 'right' },
    ];
    const r = fit(withWidths({ ...DOOR_PANEL_60, elements: els }, '60', undefined, '59 3/4'));
    expect(r.diagnostics.map((d) => [d.code, d.severity])).toEqual([
      ['OUT_OF_SQUARE_NO_FIXED_PANEL', 'warning'],
    ]);
    expect(r.panels.every((p) => isRect(p.shape))).toBe(true);
  });

  // heightLeft 72, heightRight 71 3/4 over a 60" opening: the curb rises ¼" left to right. Top line at
  // 72"; y = 0 at the lowest curb point (the left wall). Floor under x: (¼" × x) / 60".
  // p1 spans x = 24 ½" … 59 ¾": bottom-left y = ceil(2032 × 199 136 / 487 680) = ceil(829.73) = 830,
  // bottom-right y = ceil(2032 × 485 648 / 487 680) = ceil(2023.53) = 2024.
  // d1 spans x = ¼ … 24 ¼": its highest curb point is ceil(2032 × 197 104 / 487 680) = 822, so the
  // door's bottom sits ½" above that: y = 4064 + 822 = 4886.
  it('right height 1/4" lower than left → the panel tops are level, bottoms follow the curb', () => {
    const r = fit(
      withOpening(DOOR_PANEL_60, { heightLeft: m(72 * IN), heightRight: m(71.75 * IN) }),
    );
    const tops = r.panels.map((p) => bbox(p.shape).maxY);
    expect(new Set(tops)).toEqual(new Set([72 * IN]));
    const [a, b] = v(panelOf(r, 'p1').shape);
    expect([a?.y, b?.y]).toEqual([830, 2024]);
    expect(isRect(panelOf(r, 'd1').shape)).toBe(true);
    expect(bbox(panelOf(r, 'd1').shape).minY).toBe(4886);
    expect(panelOf(r, 'd1').heightTicks).toBe(72 * IN - 4886);
  });

  it('left height lower than right → shorter on the LEFT (not mirrored)', () => {
    const r = fit(
      withOpening(DOOR_PANEL_60, { heightLeft: m(71.75 * IN), heightRight: m(72 * IN) }),
    );
    const [a, b] = v(panelOf(r, 'p1').shape);
    expect((a?.y ?? 0) > (b?.y ?? 0)).toBe(true);
  });

  it('a curb that rises past the door top → PANEL_TOO_SMALL, the door is dropped', () => {
    const r = fit(withOpening(DOOR_PANEL_60, { heightLeft: m(IN), heightRight: m(101 * IN) }));
    expect(r.diagnostics.map((d) => [d.code, d.target?.panelId])).toEqual([
      ['PANEL_TOO_SMALL', 'd1'],
    ]);
    expect(r.panels.map((p) => p.id)).toEqual(['p1']);
  });

  it('an approximate width → MEASURE_APPROXIMATE warning on that measure', () => {
    const r = fit(withOpening(DOOR_PANEL_60, { widthTop: m(60 * IN, 'approximate') }));
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'MEASURE_APPROXIMATE',
        target: { measureId: 'opening.widthTop' },
      }),
    ]);
  });

  it('returns keep a rectangle; every number in the result is an integer', () => {
    const r = fit(
      withOpening(CORNER, { heightLeft: m(72 * IN), heightRight: m(71 * IN + 3) }),
      withParams({ 'shower.outOfSquareToleranceTicks': 0 }),
    );
    expect(isRect(panelOf(r, 'r1').shape)).toBe(true);
    expect(nonIntegers(r)).toEqual([]);
  });
});
