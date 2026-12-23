import { describe, expect, it } from 'vitest';
import type { SolveContext } from '../../design-engine/spi.js';
import { solveById } from '../registry.js';
import { IN, nonIntegers } from './fixtures.test-support.js';
import { GENERIC_SHOWER_CATALOG } from './hardware-generic.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';
import { SHOWER_TEMPLATES } from './templates.js';

const ctx: SolveContext = {
  rules: SHOWER_DEFAULT_RULES,
  catalog: GENERIC_SHOWER_CATALOG,
  units: 'imperial',
};
const DOOR_PANEL: ShowerInput = (() => {
  const t = SHOWER_TEMPLATES.find((x) => x.id === 'door-panel');
  if (!t) throw new Error('no door-panel template');
  return t.input;
})();
const solve = (fittings: unknown) => solveById('shower', { ...DOOR_PANEL, fittings }, ctx);
const codes = (fittings: unknown) =>
  solve(fittings)
    .diagnostics.filter((d) => d.severity !== 'info')
    .map((d) => d.code);
const hingeYs = (r: ReturnType<typeof solve>) =>
  r.scene.panels
    .find((p) => p.panelId === 'd1')
    ?.fittings?.filter((f) => f.role === 'hinge')
    .map((f) => f.at.y);

// The door-panel template's door: 24" × 71 1/2", its bottom 1/2" up (the under-door gap), hinged on
// its left edge; the rule puts the hinges 7" up from the curb and 7" down from the top: 7" and 65".
describe('fitting overrides (hinge/clamp positions and notches)', () => {
  it('no override: the rule positions', () => {
    expect(hingeYs(solve([]))).toEqual([7 * IN, 65 * IN]);
  });

  it('10" from the bottom and 12" from the top, each with a 2" × 1" notch', () => {
    const r = solve([
      {
        panelId: 'd1',
        role: 'hinge',
        fromBottomTicks: 10 * IN,
        fromTopTicks: 12 * IN,
        notch: { widthTicks: 2 * IN, depthTicks: IN },
      },
    ]);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(hingeYs(r)).toEqual([10.5 * IN, 60 * IN]);
    // Edge 3 runs down the left side from the top corner (72" up): centres 61 1/2" and 12" along it.
    const notch = { kind: 'notch', edge: 3, widthTicks: 2 * IN, depthTicks: IN, radiusTicks: 1524 };
    expect(r.panels.find((p) => p.id === 'd1')?.features).toEqual([
      { ...notch, id: 'hinge-1', offsetTicks: 60.5 * IN },
      { ...notch, id: 'hinge-2', offsetTicks: 11 * IN },
    ]);
    expect(nonIntegers({ ...r, scene: { panels: [] } })).toEqual([]);
  });

  it('only one end set: the other keeps the rule offset', () => {
    expect(hingeYs(solve([{ panelId: 'd1', role: 'hinge', fromTopTicks: 10 * IN }]))).toEqual([
      7 * IN,
      62 * IN,
    ]);
  });

  it('clamp notches on the fixed panel price as notch:clamp stems', () => {
    const r = solve([{ panelId: 'p1', role: 'clamp', notch: { widthTicks: IN, depthTicks: IN } }]);
    const ids = r.panels.find((p) => p.id === 'p1')?.features.map((f) => f.id);
    expect(ids?.every((id) => id.startsWith('clamp-'))).toBe(true);
    expect(ids).toHaveLength(4);
  });

  it('offsets that overrun the edge: FITTING_OFFSET_TOO_LARGE, and the rule offsets stand', () => {
    const r = solve([
      { panelId: 'd1', role: 'hinge', fromBottomTicks: 40 * IN, fromTopTicks: 40 * IN },
    ]);
    expect(r.diagnostics.map((d) => d.code)).toContain('FITTING_OFFSET_TOO_LARGE');
    expect(hingeYs(r)).toEqual([7 * IN, 65 * IN]);
  });

  it('a notch within the minimum edge distance of a corner: NOTCH_TOO_CLOSE_TO_EDGE', () => {
    // Hinge centre 1 1/4" up the edge: the 2" notch leaves 1/4" of glass, under the 3/4" minimum
    // (twice the 3/8" glass).
    expect(
      codes([
        {
          panelId: 'd1',
          role: 'hinge',
          fromBottomTicks: 1.25 * IN,
          notch: { widthTicks: 2 * IN, depthTicks: IN },
        },
      ]),
    ).toEqual(['NOTCH_TOO_CLOSE_TO_EDGE']);
  });

  it('nonsense never throws: a notch deeper than the door, an unknown panel, a duplicate', () => {
    expect(
      codes([{ panelId: 'd1', role: 'hinge', notch: { widthTicks: 2 * IN, depthTicks: 30 * IN } }]),
    ).toContain('FEATURES_SPLIT_PANEL');
    expect(codes([{ panelId: 'nope', role: 'hinge' }])).toEqual(['FITTING_PANEL_UNKNOWN']);
    expect(codes([{ panelId: 'p1', role: 'hinge' }])).toEqual(['FITTING_OVERRIDE_UNUSED']);
    expect(
      codes([
        { panelId: 'd1', role: 'hinge' },
        { panelId: 'd1', role: 'hinge' },
      ]),
    ).toEqual(['INPUT_INVALID']);
    expect(codes([{ panelId: 'd1', role: 'hinge', fromTopTicks: -1 }])).toEqual(['INPUT_INVALID']);
  });
});
