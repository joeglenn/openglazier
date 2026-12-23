import { describe, expect, it } from 'vitest';
import {
  DOOR_2_SIDELITES_TRANSOM,
  IN,
  R,
  entrance,
  m,
  withoutParam,
} from './fixtures.test-support.js';
import { layoutRun } from './layout.js';
import { sizePanels } from './panels.js';
import type { EntranceInput } from './schema.js';

const X = DOOR_2_SIDELITES_TRANSOM;
const size = (i: EntranceInput, rules = R) => sizePanels(i, layoutRun(i, rules).slots, rules);
const cuts = (i: EntranceInput) =>
  size(i).panels.map((p) => [p.id, p.cutSize.widthTicks, p.cutSize.heightTicks]);
const codes = (i: EntranceInput, rules = R) => size(i, rules).diagnostics.map((d) => d.code);
const door = { kind: 'door', id: 'd1', pivotSide: 'left' } as const;
const lite = (id: string) => ({ kind: 'fixed', id }) as const;

describe('sizePanels', () => {
  it('door + 2 sidelites + transom (96" × 108", door height 84"): hand-calculated sizes (roadmap exit)', () => {
    // Sidelites: 108" − 1/4" = 107 3/4". Door: 84" − 5/16" floor − 1/8" head = 83 9/16".
    // Transom: s1's right edge + 1/8" to s2's left edge − 1/8" = 36"; 108" − 84" − 1/8" = 23 7/8".
    const r = size(X);
    expect(r.panels.map((p) => [p.id, p.cutSize.widthTicks, p.cutSize.heightTicks])).toEqual([
      ['s1', 241808, 875792], // 29 3/4" × 107 3/4"
      ['d1', 292608, 679196], // 36" × 83 9/16"
      ['s2', 241808, 875792],
      ['transom', 292608, 194056], // 36" × 23 7/8"
    ]);
    expect(r.panels.map((p) => [p.id, p.role, p.kind, p.x, p.y])).toEqual([
      ['s1', 'fixed', 'fixed', 1016, 1016],
      ['d1', 'door', 'door', 243840, 2540],
      ['s2', 'fixed', 'fixed', 537464, 1016],
      ['transom', 'transom', 'transom', 243840, 84 * IN],
    ]);
    expect(r.panels[0]).toMatchObject({
      glass: X.glass,
      edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
      features: [],
    });
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('single door, no transom, 36 1/4" × 84" → 36" × 83 9/16"', () => {
    const single = entrance({
      glass: X.glass,
      opening: { width: m(36.25 * IN), height: m(84 * IN) },
      elements: [door],
    });
    expect(cuts(single)).toEqual([['d1', 292608, 679196]]);
    expect(codes(single)).toEqual([]);
  });

  it('pair of doors under one transom: the transom is 72 1/8" (586232) wide', () => {
    // 120" − 72" − 5 × 1/8" = 47 3/8"; / 2 = 23 11/16" sidelites. Transom 72" + 1/8" between the doors.
    const pair = entrance({
      ...X,
      opening: { width: m(120 * IN), height: m(108 * IN) },
      elements: [lite('s1'), door, { ...door, id: 'd2', pivotSide: 'right' }, lite('s2')],
    });
    expect(cuts(pair)).toEqual([
      ['s1', 192532, 875792],
      ['d1', 292608, 679196],
      ['d2', 292608, 679196],
      ['s2', 192532, 875792],
      ['transom', 586232, 194056],
    ]);
  });

  it('a transom between walls spans wall gap to wall gap', () => {
    const t = entrance({
      ...X,
      opening: { width: m(36.25 * IN), height: m(108 * IN) },
      elements: [door],
    });
    expect(cuts(t).at(-1)).toEqual(['transom', 36.25 * IN - 2032, 194056]);
  });

  it('an over-full run never pushes the transom past the wall', () => {
    const over = entrance({
      ...X,
      opening: { width: m(36 * IN), height: m(108 * IN) },
      elements: [door, { kind: 'slider', id: 'sl', clearWidthTicks: 1, parkSide: 'left' }],
    });
    expect(cuts(over).at(-1)).toEqual(['transom', 36 * IN - 2032, 194056]);
  });

  it('a 42 1/16" door → DOOR_TOO_WIDE; a 108" door with no transom → DOOR_TOO_TALL', () => {
    const wide = entrance({
      ...X,
      elements: [lite('s1'), { ...door, widthTicks: 42 * IN + IN / 16 }, lite('s2')],
    });
    expect(codes(wide)).toEqual(['DOOR_TOO_WIDE']);
    expect(
      codes(
        entrance({ ...X, elements: [lite('s1'), { ...door, widthTicks: 42 * IN }, lite('s2')] }),
      ),
    ).toEqual([]);
    const tall = entrance({
      glass: X.glass,
      opening: { width: m(36.25 * IN), height: m(108 * IN) },
      elements: [door],
    });
    expect(codes(tall)).toEqual(['DOOR_TOO_TALL']);
    expect(size(tall).panels.map((p) => p.id)).toEqual(['d1']);
  });

  it('a fin after a sidelite next to the door → FIN_NOT_AT_FIXED_JOINT; between two lites → 11 7/8" × 107 3/4"', () => {
    const fin = (afterId: string) =>
      ({ id: 'f1', afterId, depthTicks: 12 * IN, side: 'inside' }) as const;
    expect(codes(entrance({ ...X, fins: [fin('s1')] }))).toEqual(['FIN_NOT_AT_FIXED_JOINT']);
    expect(codes(entrance({ ...X, fins: [fin('d1')] }))).toEqual(['FIN_NOT_AT_FIXED_JOINT']);
    expect(codes(entrance({ ...X, fins: [fin('s2')] }))).toEqual(['FIN_NOT_AT_FIXED_JOINT']);
    expect(codes(entrance({ ...X, fins: [fin('nope')] }))).toEqual(['FIN_UNKNOWN_ELEMENT']);
    const front = entrance({
      glass: X.glass,
      opening: X.opening,
      elements: [lite('a'), lite('b')],
      fins: [fin('a')],
    });
    const r = size(front);
    expect(r.diagnostics).toEqual([]);
    // a: (96" − 3/8") / 2 = 47 13/16"; the fin stands on the joint's centre line.
    expect(
      r.panels.map((p) => [
        p.id,
        p.role,
        p.kind,
        p.x,
        p.y,
        p.cutSize.widthTicks,
        p.cutSize.heightTicks,
      ]),
    ).toEqual([
      ['a', 'fixed', 'fixed', 1016, 1016, 388620, 875792],
      ['b', 'fixed', 'fixed', 390652, 1016, 388620, 875792],
      ['f1', 'fixed', 'fin', 390144, 1016, 96520, 875792],
    ]);
  });

  it('slider over a 36" clear opening, 96" high → 311808 × 764608 (36" + 60 mm × 96" − 49 mm)', () => {
    const s = entrance({
      glass: X.glass,
      opening: { width: m(96 * IN), height: m(96 * IN) },
      elements: [
        lite('f1'),
        { kind: 'slider', id: 'sl', clearWidthTicks: 36 * IN, parkSide: 'left' },
      ],
    });
    const r = size(s);
    expect(
      r.panels.map((p) => [p.id, p.role, p.x, p.y, p.cutSize.widthTicks, p.cutSize.heightTicks]),
    ).toEqual([
      ['f1', 'fixed', 1016, 1016, 486664, 96 * IN - 2032],
      ['sl', 'slider', 487680 - 9600, 0, 311808, 764608],
    ]);
    expect(r.diagnostics).toEqual([]);
    const wide = entrance({
      ...s,
      elements: [{ kind: 'slider', id: 'sl', clearWidthTicks: 60 * IN, parkSide: 'left' }],
    });
    expect(codes(wide)).toContain('SLIDER_TOO_WIDE');
  });

  it('a transom with no door → TRANSOM_WITHOUT_DOOR; doors split by a lite → TRANSOM_DOORS_NOT_CONTIGUOUS', () => {
    const noDoor = entrance({ ...X, elements: [lite('s1'), lite('s2')] });
    expect(codes(noDoor)).toEqual(['TRANSOM_WITHOUT_DOOR']);
    expect(size(noDoor).panels.map((p) => p.id)).toEqual(['s1', 's2']);
    const split = entrance({
      ...X,
      opening: { width: m(120 * IN), height: m(108 * IN) },
      elements: [door, lite('s1'), { ...door, id: 'd2' }],
    });
    expect(codes(split)).toEqual(['TRANSOM_DOORS_NOT_CONTIGUOUS']);
  });

  it('a door taller than the transom line, or a transom at the head → PANEL_TOO_SMALL and no panel', () => {
    const low = entrance({ ...X, transom: { doorHeight: m(IN / 4) } });
    expect(codes(low)).toEqual(['PANEL_TOO_SMALL']);
    expect(size(low).panels.map((p) => p.id)).toEqual(['s1', 's2', 'transom']);
    const high = entrance({ ...X, transom: { doorHeight: m(108 * IN) } });
    expect(codes(high)).toEqual(['DOOR_TOO_TALL', 'PANEL_TOO_SMALL']);
    expect(size(high).panels.map((p) => p.id)).toEqual(['s1', 'd1', 's2']);
    // A door height measured above the head sizes the door to the head, never taller.
    const above = size(entrance({ ...X, transom: { doorHeight: m(120 * IN) } }));
    expect(above.panels.find((p) => p.id === 'd1')?.cutSize.heightTicks).toBe(108 * IN - 3556);
  });

  it('a missing rule is RULE_MISSING, not a throw', () => {
    expect(codes(X, withoutParam('entrance.fixedHeightDeductTicks'))).toContain('RULE_MISSING');
  });
});
