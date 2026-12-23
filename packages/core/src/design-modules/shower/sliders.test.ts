import { describe, expect, it } from 'vitest';
import {
  BYPASS_60,
  DOOR_PANEL_60,
  IN,
  m,
  nonIntegers,
  withWidth,
} from './fixtures.test-support.js';
import type { HardwareStyle } from './hardware.js';
import { fitToOpening } from './out-of-square.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { headerLine, sizeSliders } from './sliders.js';
import { buildTopology } from './topology.js';

const rules = SHOWER_DEFAULT_RULES;
const STYLE: HardwareStyle = {
  id: 'a',
  name: 'Generic A',
  byRole: { track: 'TRACK-A', header: 'HEADER-A' },
};
const slide = (i: ShowerInput, style = STYLE) => sizeSliders(i, buildTopology(i), rules, style);
const BARN_30: ShowerInput = {
  ...withWidth(BYPASS_60, 30 * IN),
  system: 'sliding-barn',
  elements: [{ kind: 'slider', id: 's1' }],
};

describe('sizeSliders', () => {
  // (60 − 2 × ¼ + 2 overlap) / 2 = 30 ¾" = 249 936 ticks each; 72 − ¼ (track) − ½ (under) = 71 ¼".
  // s2 starts 2" back over s1: ¼ + 30 ¾ − 2 = 29".
  it('bypass 60": two 30 3/4" panels (249 936 ticks each) and a 60" track', () => {
    const r = slide(BYPASS_60);
    expect(r.panels).toEqual([
      {
        id: 's1',
        role: 'slider',
        xTicks: IN / 4,
        yTicks: IN / 2,
        widthTicks: 249_936,
        heightTicks: 71.25 * IN,
      },
      {
        id: 's2',
        role: 'slider',
        xTicks: 29 * IN,
        yTicks: IN / 2,
        widthTicks: 249_936,
        heightTicks: 71.25 * IN,
      },
    ]);
    expect([r.bom, r.diagnostics]).toEqual([
      [{ sku: 'TRACK-A', qty: 1, lengthTicks: 60 * IN }],
      [],
    ]);
  });

  it('an odd remainder rounds each bypass panel down (never oversize)', () => {
    expect(slide(withWidth(BYPASS_60, 60 * IN + 1)).panels.map((p) => p.widthTicks)).toEqual([
      249_936, 249_936,
    ]);
  });

  // 30 + 2 × 2 = 34"; the barn track carries the door fully open: 2 × 34 = 68".
  it('barn 30" opening: one 34" panel on a 68" track', () => {
    const r = slide(BARN_30);
    expect([r.panels.map((p) => [p.widthTicks, p.xTicks]), r.bom]).toEqual([
      [[34 * IN, -2 * IN]],
      [{ sku: 'TRACK-A', qty: 1, lengthTicks: 68 * IN }],
    ]);
  });

  it('a slider with one panel → SLIDER_NEEDS_TWO_PANELS, and no panels', () => {
    const one: ShowerInput = { ...BYPASS_60, elements: [{ kind: 'slider', id: 's1' }] };
    expect(buildTopology(one).diagnostics.map((d) => d.code)).toEqual(['SLIDER_NEEDS_TWO_PANELS']);
    expect(slide(one).panels).toEqual([]);
  });

  it('no opening width → no panels; a style without a track → STYLE_MISSING_ROLE', () => {
    expect(slide({ ...BYPASS_60, opening: { finishedHeightTicks: 72 * IN } }).panels).toEqual([]);
    const r = slide(BYPASS_60, { ...STYLE, byRole: {} });
    expect([r.bom, r.diagnostics.map((d) => d.code)]).toEqual([[], ['STYLE_MISSING_ROLE']]);
  });

  it('a finished height under the gaps → PANEL_TOO_SMALL, no panels', () => {
    const r = slide({
      ...BYPASS_60,
      opening: { ...BYPASS_60.opening, finishedHeightTicks: IN / 2 },
    });
    expect([r.panels, r.diagnostics.map((d) => d.code)]).toEqual([[], ['PANEL_TOO_SMALL']]);
  });

  it('sliders stay rectangular over a sloping curb, like doors', () => {
    const i: ShowerInput = {
      ...BYPASS_60,
      opening: { ...BYPASS_60.opening, heightLeft: m(72 * IN), heightRight: m(71.5 * IN) },
    };
    const fitted = fitToOpening(i, slide(i).panels, rules).panels;
    for (const p of fitted) {
      const ys = p.shape.outer.vertices.map((v) => v.y);
      expect(ys[0]).toBe(ys[1]);
    }
    expect(nonIntegers(fitted)).toEqual([]);
  });
});

describe('semi-frameless header', () => {
  const SEMI: ShowerInput = { ...DOOR_PANEL_60, system: 'semi-frameless' };

  // The header spans the opening less the two wall gaps: 60 − ½ = 59 ½". The door drops its own 3/8"
  // door-header gap and ½" under it; the panel ¼" header and ¼" panel-bottom gaps.
  it('a 59 1/2" header line; the door and panel take their own header gaps', () => {
    expect(headerLine(SEMI, rules, STYLE)).toEqual({
      line: { sku: 'HEADER-A', qty: 1, lengthTicks: 59.5 * IN },
      diagnostics: [],
    });
    const heights = sizePanels(SEMI, buildTopology(SEMI), rules).panels.map((p) => p.heightTicks);
    expect(heights).toEqual([71.125 * IN, 71.5 * IN]);
  });

  it('frameless has no header; a style without one → STYLE_MISSING_ROLE', () => {
    expect(headerLine(DOOR_PANEL_60, rules, STYLE)).toEqual({ diagnostics: [] });
    expect(
      headerLine(SEMI, rules, { ...STYLE, byRole: {} }).diagnostics.map((d) => d.code),
    ).toEqual(['STYLE_MISSING_ROLE']);
  });
});
