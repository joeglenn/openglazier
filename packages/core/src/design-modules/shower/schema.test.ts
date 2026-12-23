import { describe, expect, it } from 'vitest';
import { RuleSet } from '../../design-engine/rules.js';
import { MAX_COORD_TICKS } from '../../geometry/types.js';
import { DOOR_PANEL_60, IN, m, withDoorWidth, withOpening } from './fixtures.test-support.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import { ShowerInput } from './schema.js';

describe('ShowerInput', () => {
  it('accepts the 60" door + panel template', () => {
    expect(ShowerInput.safeParse(DOOR_PANEL_60).success).toBe(true);
  });

  it('rejects a fractional tick, a negative width and a size past the 100 ft bound', () => {
    expect(ShowerInput.safeParse(withOpening(DOOR_PANEL_60, { widthTop: m(1.5) })).success).toBe(
      false,
    );
    expect(ShowerInput.safeParse(withDoorWidth(DOOR_PANEL_60, -1)).success).toBe(false);
    expect(
      ShowerInput.safeParse(withOpening(DOOR_PANEL_60, { widthTop: m(MAX_COORD_TICKS + 1) }))
        .success,
    ).toBe(false);
  });

  it('accepts an input with no measures yet (diagnostics come later)', () => {
    expect(
      ShowerInput.safeParse({ ...DOOR_PANEL_60, opening: { finishedHeightTicks: 72 * IN } })
        .success,
    ).toBe(true);
  });

  it('fills the defaults: return angle 90°, flat polish, no nibs, no knee-wall steps', () => {
    const r = ShowerInput.parse({
      layout: 'corner-90',
      system: 'frameless',
      glass: { type: 'clear', thicknessTicks: 3048 },
      elements: [{ kind: 'return', id: 'r1' }],
      opening: { finishedHeightTicks: 72 * IN },
      kneeWall: { side: 'left', height: m(36 * IN), thickness: m(4 * IN) },
    });
    expect([r.elements[0], r.edgework, r.nibs, r.kneeWall?.steps]).toEqual([
      { kind: 'return', id: 'r1', angleDeg: 90 },
      'flat-polish',
      [],
      [],
    ]);
  });

  it('rejects duplicate element ids and ids that name a wall', () => {
    const dup = {
      ...DOOR_PANEL_60,
      elements: [DOOR_PANEL_60.elements[0], { kind: 'fixed', id: 'd1' }],
    };
    const wall = { ...DOOR_PANEL_60, elements: [{ kind: 'fixed', id: 'wall-left' }] };
    expect([ShowerInput.safeParse(dup).success, ShowerInput.safeParse(wall).success]).toEqual([
      false,
      false,
    ]);
  });
});

describe('SHOWER_DEFAULT_RULES', () => {
  it('parses as a RuleSet', () => {
    expect(RuleSet.safeParse(SHOWER_DEFAULT_RULES).success).toBe(true);
  });

  it('holds the SYNTHETIC seed values from the plan', () => {
    const gap = (j: string) =>
      SHOWER_DEFAULT_RULES.deductions.find((d) => d.junction === j)?.gapTicks;
    expect([gap('wall-glass'), gap('hinge-wall'), gap('door-panel'), gap('under-door')]).toEqual([
      2032, 2032, 2032, 4064,
    ]);
    expect(SHOWER_DEFAULT_RULES.params).toMatchObject({
      'shower.doorWidthTicks': 195_072,
      'shower.outOfSquareToleranceTicks': 1016,
      'shower.sliderOverlapTicks': 16_256,
      'shower.kneeWallGapTicks': 2032,
      'shower.notchRadiusTicks': 1524,
    });
  });
});
