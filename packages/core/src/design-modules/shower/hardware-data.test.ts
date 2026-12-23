// SYNTHETIC hardware and rules standing in for manufacturer data; TODO(real-data): the owner's profile.
import { describe, expect, it } from 'vitest';
import {
  applyHardwareProfile,
  HardwareProfile,
  RuleSet,
  type DeductionRule,
} from '../../design-engine/rules.js';
import type { DesignResult, HardwareSpec, SolveContext } from '../../design-engine/spi.js';
import { rect } from '../../geometry/ring.js';
import { solveById } from '../registry.js';
import PROFILE from './__fixtures__/hardware-profile.synthetic.json' with { type: 'json' };
import { CORNER, DOOR_PANEL_60, IN, withDoorWidth } from './fixtures.test-support.js';
import { GENERIC_SHOWER_CATALOG } from './hardware-generic.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';
import { SHOWER_TEMPLATES } from './templates.js';

const ctx: SolveContext = {
  rules: SHOWER_DEFAULT_RULES,
  catalog: GENERIC_SHOWER_CATALOG,
  units: 'imperial',
};
const solve = (input: ShowerInput, c: SolveContext = ctx) => solveById('shower', input, c);
const panel = (r: DesignResult, id: string) => {
  const p = r.panels.find((x) => x.id === id);
  if (!p) throw new Error(`no panel ${id}`);
  return p;
};
const codes = (r: DesignResult) =>
  r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const fittings = (r: DesignResult, id: string, role: string) =>
  r.scene.panels.find((p) => p.panelId === id)?.fittings?.filter((f) => f.role === role) ?? [];
const template = (id: string) => {
  const t = SHOWER_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.input;
};
const withRows = (
  rows: readonly DeductionRule[],
  rules: RuleSet = SHOWER_DEFAULT_RULES,
): RuleSet => ({
  ...rules,
  deductions: [
    ...rows,
    ...rules.deductions.filter(
      (d) =>
        !rows.some(
          (r) =>
            r.junction === d.junction &&
            r.hardwareStyle === d.hardwareStyle &&
            r.glassTicks === d.glassTicks &&
            r.joint === d.joint,
        ),
    ),
  ],
});
const withHinge = (extra: Partial<HardwareSpec>): SolveContext => {
  const hardware = new Map(GENERIC_SHOWER_CATALOG.hardware);
  hardware.set('GENERIC-HINGE', {
    sku: 'GENERIC-HINGE',
    role: 'hinge',
    styleIds: ['generic'],
    ...extra,
  });
  return {
    ...ctx,
    catalog: {
      cutouts: new Map([
        ['cut', { id: 'cut', name: 'cut', shape: rect(IN, 2 * IN, { x: IN / 2, y: -IN }) }],
      ]),
      hardware,
    },
  };
};
/** Panel p1 on the left wall, door d1 hinged off it. */
const HINGED_ON_GLASS: ShowerInput = {
  ...DOOR_PANEL_60,
  elements: [
    { kind: 'fixed', id: 'p1' },
    { kind: 'door', id: 'd1', hingeOn: 'glass', hingeSide: 'left' },
  ],
};

describe('shower bugs (each failed before its fix)', () => {
  it('c1: the glass a door hinges off gets the mating cutouts and holes, level with the hinges', () => {
    const r = solve(
      HINGED_ON_GLASS,
      withHinge({
        cutoutDefId: 'cut',
        panelHoles: [{ xTicks: 3 * IN, yTicks: 0, diameterTicks: IN / 2 }],
      }),
    );
    expect(codes(r)).toEqual([]);
    const door = panel(r, 'd1').features.filter((f) => f.kind === 'cutout');
    const mate = panel(r, 'p1').features.filter((f) => f.id.startsWith('hinge-mate'));
    expect(mate.map((f) => f.kind)).toEqual(['cutout', 'hole', 'cutout', 'hole']);
    const ys = (fs: typeof mate) =>
      fs.flatMap((f) => (f.kind === 'cutout' ? [f.at.y] : f.kind === 'hole' ? [f.center.y] : []));
    expect(ys(mate)).toEqual([7 * IN, 7 * IN, 65 * IN, 65 * IN]);
    expect(ys(door)).toEqual([7 * IN, 65 * IN]);
    expect(mate.find((f) => f.kind === 'hole')).toMatchObject({ center: { x: 32.25 * IN } });
  });

  it('c2: a fixed panel stands its panel-bottom gap off the curb', () => {
    const p1 = panel(solve(DOOR_PANEL_60), 'p1');
    expect(p1.cutSize.heightTicks).toBe(71.75 * IN);
    expect(p1.shape.outer.vertices[0]?.y).toBe(IN / 4);
  });

  it('c3: an operable transom turns on two side pivots, clear all round, within a size limit', () => {
    const r = solve(template('steam-transom-operable'));
    expect(codes(r)).toEqual([]);
    expect(r.hardware.filter((l) => l.panelId === 't1')).toEqual([
      { sku: 'GENERIC-PIVOT', panelId: 't1', qty: 2 },
    ]);
    expect(panel(r, 't1').cutSize).toEqual({ widthTicks: 23.75 * IN, heightTicks: 11.75 * IN });
    const axis = r.scene.panels.find((p) => p.panelId === 't1')?.hinge?.axis;
    expect(axis?.map((v) => v.y)).toEqual([5.875 * IN, 5.875 * IN]);
    const big = solve(withDoorWidth(template('steam-transom-operable'), 40 * IN));
    expect(codes(big)).toContain('TRANSOM_TOO_LARGE');
  });

  it('c4: two clamps per edge, set in by band, one on a very short edge', () => {
    const r = solve(DOOR_PANEL_60);
    expect(r.hardware.find((l) => l.sku === 'GENERIC-CLAMP')?.qty).toBe(4);
    expect(fittings(r, 'p1', 'clamp').map((f) => f.at)).toEqual([
      { x: 5 * IN, y: IN / 4 },
      { x: 30.25 * IN, y: IN / 4 },
      { x: 35.25 * IN, y: 5.25 * IN },
      { x: 35.25 * IN, y: 67 * IN },
    ]);
    const short = solve({ ...withDoorWidth(DOOR_PANEL_60, 52.25 * IN) });
    expect(fittings(short, 'p1', 'clamp').filter((f) => f.at.y === IN / 4)).toEqual([
      { role: 'clamp', at: { x: 3.5 * IN, y: IN / 4 } },
    ]);
  });

  it('c5: hinges are set in from the curb and the door top', () => {
    expect(fittings(solve(DOOR_PANEL_60), 'd1', 'hinge').map((f) => f.at.y)).toEqual([
      7 * IN,
      65 * IN,
    ]);
  });

  it('c6: a door under a header takes its own header gap', () => {
    const r = solve({ ...DOOR_PANEL_60, system: 'semi-frameless' });
    expect(panel(r, 'd1').cutSize.heightTicks).toBe(71.125 * IN);
    expect(panel(r, 'p1').cutSize.heightTicks).toBe(71.5 * IN);
  });

  it('c7: the inline silicone joint is its own, smaller gap', () => {
    const inline: ShowerInput = {
      ...DOOR_PANEL_60,
      elements: [
        { kind: 'fixed', id: 'p1' },
        { kind: 'fixed', id: 'p2' },
      ],
    };
    const r = solve(inline, {
      ...ctx,
      rules: withRows([{ junction: 'hinge-glass', gapTicks: IN / 2 }]),
    });
    expect(panel(r, 'p1').cutSize.widthTicks + panel(r, 'p2').cutSize.widthTicks).toBe(
      60 * IN - IN / 2 - (3 * IN) / 32,
    );
  });
});

describe('manufacturer-style hardware data', () => {
  const capacities: HardwareSpec['capacities'] = [
    { count: 2, maxGrams: 40_000, maxWidthTicks: 30 * IN, glassTicks: (3 * IN) / 8 },
    { count: 3, maxGrams: 60_000, maxWidthTicks: 36 * IN, glassTicks: (3 * IN) / 8 },
  ];

  it('b1: the fewest hinges whose capacity carries the door, else an error', () => {
    const c = withHinge({ capacities });
    const hinges = (w: number) => solve(withDoorWidth(DOOR_PANEL_60, w * IN), c);
    expect(fittings(hinges(24), 'd1', 'hinge')).toHaveLength(2);
    expect(fittings(hinges(32), 'd1', 'hinge')).toHaveLength(3);
    expect(codes(hinges(32))).toEqual([]);
    expect(codes(hinges(40))).toContain('HINGE_CAPACITY_EXCEEDED');
    expect(
      codes(solve({ ...DOOR_PANEL_60, glass: { type: 'clear', thicknessTicks: IN / 2 } }, c)),
    ).toContain('HINGE_CAPACITY_EXCEEDED');
  });

  it('b2: hardware outside its glass range is an error', () => {
    const c = withHinge({ glassTicks: { min: IN / 2, max: IN / 2 } });
    expect(codes(solve(DOOR_PANEL_60, c))).toEqual(['HARDWARE_GLASS_RANGE']);
  });

  it('b3: a deduction can match the glass thickness, and a negative one adds glass', () => {
    const rules = withRows([
      { junction: 'wall-glass', glassTicks: IN / 2, gapTicks: (3 * IN) / 8 },
    ]);
    const half = { ...DOOR_PANEL_60, glass: { type: 'clear', thicknessTicks: IN / 2 } };
    expect(panel(solve(half, { ...ctx, rules }), 'p1').cutSize.widthTicks).toBe(35.125 * IN);
    expect(panel(solve(DOOR_PANEL_60, { ...ctx, rules }), 'p1').cutSize.widthTicks).toBe(
      35.25 * IN,
    );
    const addOn = withRows([{ junction: 'door-panel', gapTicks: -IN / 16 }]);
    expect(panel(solve(DOOR_PANEL_60, { ...ctx, rules: addOn }), 'p1').cutSize.widthTicks).toBe(
      35.5625 * IN,
    );
  });

  it('b4: butt, overlap and mitre returns', () => {
    const joint = (j?: 'butt' | 'overlap' | 'mitre'): ShowerInput => ({
      ...CORNER,
      elements: CORNER.elements.map((e) => (e.kind === 'return' && j ? { ...e, joint: j } : e)),
    });
    const widths = (r: DesignResult) => r.panels.map((p) => p.cutSize.widthTicks / IN);
    expect(widths(solve(joint()))).toEqual([47.5, 35.5]);
    expect(widths(solve(joint('butt')))).toEqual([47.5, 35.125]);
    expect(widths(solve(joint('overlap')))).toEqual([47.125, 35.5]);
    const mitre = solve(joint('mitre'));
    expect(widths(mitre)).toEqual([47.65625, 35.65625]);
    expect(panel(mitre, 'p1').edgework[1]).toBe('mitre');
    expect(panel(mitre, 'r1').edgework[3]).toBe('mitre');
  });

  it('b5: an item drills its holes at each fitting, in the cutout frame', () => {
    const r = solve(
      DOOR_PANEL_60,
      withHinge({ holes: [{ xTicks: IN, yTicks: IN / 2, diameterTicks: IN / 2 }] }),
    );
    expect(panel(r, 'd1').features.filter((f) => f.kind === 'hole')).toEqual([
      { kind: 'hole', id: 'hinge-1-hole-1', center: { x: IN, y: 7.5 * IN }, diameterTicks: IN / 2 },
      {
        kind: 'hole',
        id: 'hinge-2-hole-1',
        center: { x: IN, y: 65.5 * IN },
        diameterTicks: IN / 2,
      },
    ]);
  });

  it('b7: a custom closing angle adds its gap; one the rules lack is RULE_MISSING', () => {
    const angled = (deg: number): ShowerInput => ({
      ...DOOR_PANEL_60,
      elements: DOOR_PANEL_60.elements.map((e) =>
        e.kind === 'door' ? { ...e, closingAngleDeg: deg } : e,
      ),
    });
    expect(panel(solve(angled(135)), 'p1').cutSize.widthTicks).toBe(35.1875 * IN);
    expect(codes(solve(angled(100)))).toEqual(['RULE_MISSING']);
  });

  it('b9: a frameless door takes its door-top gap', () => {
    const rules = withRows([{ junction: 'door-top', gapTicks: IN / 8 }]);
    expect(panel(solve(DOOR_PANEL_60, { ...ctx, rules }), 'd1').cutSize.heightTicks).toBe(
      71.375 * IN,
    );
  });

  it('b13: the pull sits its inset in from the latch edge, its height up from the curb', () => {
    expect(fittings(solve(DOOR_PANEL_60), 'd1', 'handle').map((f) => f.at)).toEqual([
      { x: 21.5 * IN, y: 42 * IN },
    ]);
  });
});

describe('hardware profile', () => {
  const profile = HardwareProfile.parse(PROFILE);
  const rules = applyHardwareProfile(SHOWER_DEFAULT_RULES, profile);

  it('solves with the profile default style, its items, holes, cutouts and rules', () => {
    const r = solve(DOOR_PANEL_60, { ...ctx, rules });
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.hardware.map((l) => l.sku).sort()).toEqual(['SYN-CLAMP', 'SYN-HINGE', 'SYN-PULL']);
    expect(panel(r, 'd1').features.map((f) => f.kind)).toEqual([
      'hole',
      'hole',
      'hole',
      'hole',
      'cutout',
    ]);
    expect(fittings(r, 'd1', 'handle')[0]?.at.y).toBe(40 * IN);
  });

  it('a style keys its own deductions (tight: smaller hinge gap, a channel-height panel bottom)', () => {
    const r = solve({ ...DOOR_PANEL_60, hardwareStyleId: 'syn-tight' }, { ...ctx, rules });
    expect(panel(r, 'p1').cutSize).toEqual({ widthTicks: 35.375 * IN, heightTicks: 71.5 * IN });
  });

  it('a stored rules snapshot round-trips the profile it was made with', () => {
    expect(RuleSet.parse(JSON.parse(JSON.stringify(rules)))).toEqual(rules);
  });

  it('rejects 4 hinges, unknown keys and fractional ticks', () => {
    const bad = (patch: (p: typeof PROFILE) => unknown) =>
      HardwareProfile.safeParse(patch(JSON.parse(JSON.stringify(PROFILE)) as typeof PROFILE))
        .success;
    expect(bad((p) => p)).toBe(true);
    expect(
      bad((p) => {
        const [h] = p.items;
        h?.capacities?.push({ count: 4, maxGrams: 1, maxWidthTicks: 1, glassTicks: 1 });
        return p;
      }),
    ).toBe(false);
    expect(bad((p) => ({ ...p, extra: 1 }))).toBe(false);
    expect(bad((p) => ({ ...p, rules: { params: { 'shower.doorWidthTicks': 1.5 } } }))).toBe(false);
  });
});
