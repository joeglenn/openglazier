import { describe, expect, it } from 'vitest';
import type { RuleSet } from '../../design-engine/rules.js';
import { validate, type Panel } from '../../design-engine/validation.js';
import { applyFeatures } from '../../geometry/features.js';
import { area } from '../../geometry/measure.js';
import { DOOR_PANEL_60, IN, m, nonIntegers, withParams } from './fixtures.test-support.js';
import { addNotches } from './notches.js';
import { fitToOpening } from './out-of-square.js';
// The version-1 rules: no panel-bottom gap, so these hand calcs keep the curb as the glass bottom.
import { SHOWER_RULES_V1 as SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { buildTopology } from './topology.js';

const IN2 = IN * IN;
const R = (3 * IN) / 16;
const FILLET_IN2 = ((1 - Math.PI / 4) * R * R) / IN2; // the glass one rounded inside corner keeps
// The fillet is cut as chords, so the cutter is a little smaller and the glass a little bigger.
const CHORD_SLACK_IN2 = 0.003;

const KW: NonNullable<ShowerInput['kneeWall']> = {
  side: 'left',
  height: m(36 * IN),
  thickness: m(4.25 * IN),
  steps: [],
};

/** One 34" × 72" fixed panel between two walls (34" + 2 × ¼" gaps = 34 ½" opening). */
const KNEE_34x72: ShowerInput = {
  ...DOOR_PANEL_60,
  elements: [{ kind: 'fixed', id: 'p1' }],
  opening: { widthBottom: m(34.5 * IN), finishedHeightTicks: 72 * IN },
  kneeWall: KW,
};

const notch = (i: ShowerInput, rules: RuleSet = SHOWER_DEFAULT_RULES) => {
  const sized = sizePanels(i, buildTopology(i), rules);
  return addNotches(i, fitToOpening(i, sized.panels, rules).panels, rules);
};
const cutArea = (p: Panel) => area(applyFeatures(p.shape, p.features, new Map()).shape) / IN2;
const byId = (r: ReturnType<typeof notch>, id = 'p1') => {
  const p = r.panels.find((x) => x.id === id);
  if (!p) throw new Error(`no panel ${id}`);
  return p;
};

describe('addNotches', () => {
  // 34" × 72" panel, knee wall 4 1/4" thick × 36" tall, ¼" gap → notch (4 ¼ + ¼) × (36 + ¼)
  // = 4 ½" × 36 ¼", r 3/16". Area = 34 × 72 − 4.5 × 36.25 + fillet = 2448 − 163.125 + 0.00754
  // = 2284.8825 in². (The plan's 2284.88 rounds this; the chords add up to 0.003 in².)
  it('knee-wall notch: size, place and area match the hand calc', () => {
    const r = notch(KNEE_34x72);
    const p = byId(r);
    expect(p.features).toEqual([
      {
        kind: 'notch',
        id: 'knee-wall-1',
        edge: 0,
        offsetTicks: 0,
        widthTicks: 4.5 * IN,
        depthTicks: 36.25 * IN,
        radiusTicks: R,
      },
    ]);
    const exact = 2448 - 163.125 + FILLET_IN2;
    expect(cutArea(p)).toBeGreaterThanOrEqual(exact);
    expect(cutArea(p)).toBeLessThan(exact + CHORD_SLACK_IN2);
    expect([r.diagnostics, p.cutSize, p.glass, p.edgework]).toEqual([
      [],
      { widthTicks: 34 * IN, heightTicks: 72 * IN },
      DOOR_PANEL_60.glass,
      ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
    ]);
  });

  it('a knee wall on the right notches the bottom-right corner', () => {
    const p = byId(notch({ ...KNEE_34x72, kneeWall: { ...KW, side: 'right' } }));
    expect(p.features[0]).toMatchObject({ edge: 0, offsetTicks: 29.5 * IN, widthTicks: 4.5 * IN });
    expect(cutArea(p)).toBeGreaterThanOrEqual(2448 - 163.125 + FILLET_IN2);
  });

  // Triple notch around a stepped bench: 36" × 4 ¼", then 18" × 16", then 8" × 24" (each thickness from
  // the wall). Notches 4 ½ × 36 ¼, 16 ¼ × 18 ¼, 24 ¼ × 8 ¼ nest into a stair:
  // 4.5 × 36.25 + (16.25 − 4.5) × 18.25 + (24.25 − 16.25) × 8.25 = 163.125 + 214.4375 + 66 = 443.5625 in².
  it('triple notch: three nested corner notches, area of the stair', () => {
    const steps = [
      { height: m(18 * IN), thickness: m(16 * IN) },
      { height: m(8 * IN), thickness: m(24 * IN) },
    ];
    const r = notch({ ...KNEE_34x72, kneeWall: { ...KW, steps } });
    const p = byId(r);
    expect(p.features.map((f) => f.id)).toEqual(['knee-wall-1', 'knee-wall-2', 'knee-wall-3']);
    expect(r.diagnostics).toEqual([]);
    const exact = 2448 - 443.5625 + 3 * FILLET_IN2;
    expect(cutArea(p)).toBeGreaterThanOrEqual(exact);
    expect(cutArea(p)).toBeLessThan(exact + 3 * CHORD_SLACK_IN2);
  });

  it('steps that are not lower and deeper than the one above → KNEE_WALL_STEPS_OUT_OF_ORDER', () => {
    const steps = [{ height: m(40 * IN), thickness: m(16 * IN) }];
    const r = notch({ ...KNEE_34x72, kneeWall: { ...KW, steps } });
    expect(r.diagnostics.map((d) => d.code)).toEqual(['KNEE_WALL_STEPS_OUT_OF_ORDER']);
    expect(byId(r).features.map((f) => f.id)).toEqual(['knee-wall-1']);
  });

  it('notch radius below the minimum → NOTCH_RADIUS_TOO_SMALL (from validation)', () => {
    const rules = withParams({ 'shower.notchRadiusTicks': IN / 16 });
    const r = notch(KNEE_34x72, rules);
    const d = validate(r.panels, { rules, requiredMeasures: [], measures: [] });
    expect(d.map((x) => [x.code, x.target])).toEqual([
      ['NOTCH_RADIUS_TOO_SMALL', { panelId: 'p1', featureIds: ['knee-wall-1'] }],
    ]);
  });

  it('knee wall 72" on a 72" panel → KNEE_WALL_ABOVE_GLASS, and no notch', () => {
    const r = notch({ ...KNEE_34x72, kneeWall: { ...KW, height: m(72 * IN) } });
    expect(r.diagnostics.map((d) => [d.code, d.severity, d.target])).toEqual([
      ['KNEE_WALL_ABOVE_GLASS', 'error', { panelId: 'p1' }],
    ]);
    expect(byId(r).features).toEqual([]);
  });

  it('a knee wall at the door side → KNEE_WALL_ON_DOOR (a door cannot be notched round a wall)', () => {
    const r = notch({ ...DOOR_PANEL_60, kneeWall: KW });
    expect(r.diagnostics.map((d) => d.code)).toEqual(['KNEE_WALL_ON_DOOR']);
  });

  it('a notch wider than the panel → the geometry error, tagged with the panel', () => {
    const wide = { ...KW, thickness: m(40 * IN) }; // a 40 ¼" notch on a 34" panel
    const r = notch({ ...KNEE_34x72, kneeWall: { ...wide, side: 'right' } });
    expect(r.diagnostics.map((d) => [d.code, d.target?.panelId])).toEqual([
      ['FEATURE_OUTSIDE_PANEL', 'p1'],
    ]);
  });

  // A 1" × 2" nib at the top-right corner of the 35 ¼" × 72" door-and-panel fixed panel: 2 in² less
  // one fillet; a nib on a panel that does not exist → NIB_PANEL_UNKNOWN.
  it('nibs: a corner notch where the owner puts it', () => {
    const i: ShowerInput = {
      ...DOOR_PANEL_60,
      nibs: [
        { id: 'n1', panelId: 'p1', corner: 'top-right', width: IN, height: 2 * IN },
        { id: 'n2', panelId: 'p1', corner: 'top-left', width: IN, height: 2 * IN },
        { id: 'n3', panelId: 'nope', corner: 'bottom-left', width: IN, height: IN },
      ],
    };
    const r = notch(i);
    const p1 = byId(r);
    expect(p1.features.map((f) => [f.id, f.kind === 'notch' && [f.edge, f.offsetTicks]])).toEqual([
      ['n1', [2, 0]],
      ['n2', [2, 34.25 * IN]],
    ]);
    expect(cutArea(p1)).toBeGreaterThanOrEqual(35.25 * 72 - 4 + 2 * FILLET_IN2);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['NIB_PANEL_UNKNOWN']);
    expect(nonIntegers(r.panels)).toEqual([]);
  });
});
