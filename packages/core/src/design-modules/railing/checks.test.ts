import { describe, expect, it } from 'vitest';
import type { RuleSet } from '../../design-engine/rules.js';
import { codeChecks } from './checks.js';
import {
  DECK_2_CORNERS,
  DECK_POSTS,
  DECK_STANDOFF,
  IN,
  MM,
  POOL_FENCE_GATE,
  R,
  STAIR_LANDING,
  m,
  railing,
  withParams,
} from './fixtures.test-support.js';
import { layoutRuns } from './layout.js';
import { sizePanels } from './panels.js';
import type { RailingInput } from './schema.js';

const AHJ = 'Check with the authority having jurisdiction.';
const check = (
  input: RailingInput,
  rules: RuleSet = R,
  units: 'imperial' | 'metric' = 'imperial',
) => {
  const { runs } = layoutRuns(input, rules);
  return codeChecks(input, runs, sizePanels(input, runs, rules).panels, rules, units);
};
const codes = (input: RailingInput, rules: RuleSet = R) =>
  check(input, rules)
    .map((d) => d.code)
    .filter((c) => c !== 'LOADS_NOT_CHECKED');
const tall = (i: RailingInput, h: number) => railing({ ...i, height: m(h) });

describe('codeChecks', () => {
  it.each([
    [341376, true], // 42"
    [342392, true], // 42 1/8": 8 ticks under 1070 mm
    [343408, false], // 42 1/4"
  ])('location other: height %i → GUARD_TOO_LOW %s (Review Focus 6)', (h, warns) => {
    expect(codes(tall(DECK_2_CORNERS, h)).includes('GUARD_TOO_LOW')).toBe(warns);
  });

  it('the guard message names the clause, prints the design units and defers to the AHJ', () => {
    const low = check(tall(DECK_2_CORNERS, 42 * IN)).filter((d) => d.code === 'GUARD_TOO_LOW');
    expect(low.map((d) => [d.severity, d.target?.panelId])).toEqual([
      ['warning', 'R1-1'],
      ['warning', 'R2-1'],
      ['warning', 'R3-1'],
    ]);
    expect(low[0]?.message).toBe(
      `Guard 42" is under 1070 mm required for this location (NBC 2020 9.8.8.3(1)). ${AHJ}`,
    );
    const metric = check(tall(DECK_2_CORNERS, 42 * IN), R, 'metric');
    expect(metric[0]?.message).toMatch(/^Guard 1067 mm is under 1070 mm/);
  });

  it('dwelling stair: 35 3/8" (287528) warns, 35 7/16" (288036) passes', () => {
    const at = (h: number) =>
      check(tall(STAIR_LANDING, h)).filter((d) => d.code === 'GUARD_TOO_LOW');
    expect(
      at(287528).map((d) => [d.target?.panelId, /\(NBC[^)]*\)\)?/.exec(d.message)?.[0]]),
    ).toEqual([
      ['R1-1', '(NBC 2020 9.8.8.3(2))'],
      ['R2-1', '(NBC 2020 9.8.8.3 and Note A-9.8.8.3, stairs)'],
    ]);
    expect(at(288036)).toEqual([]);
  });

  it('a raked run at location other takes the level 1070 mm', () => {
    const other = railing({ ...STAIR_LANDING, location: 'other' });
    expect(codes(other).filter((c) => c === 'GUARD_TOO_LOW')).toHaveLength(2);
  });

  it('pool fence template: no warnings; 1500 mm → POOL_FENCE_TOO_LOW and POOL_LATCH_TOO_LOW; selfClosing false → POOL_GATE_NOT_SELF_CLOSING', () => {
    expect(codes(POOL_FENCE_GATE)).toEqual([]);
    expect(codes(tall(POOL_FENCE_GATE, 1500 * MM))).toEqual([
      'POOL_FENCE_TOO_LOW',
      'POOL_LATCH_TOO_LOW',
    ]);
    const open = railing({
      ...POOL_FENCE_GATE,
      runs: POOL_FENCE_GATE.runs.map((r) => (r.kind === 'gate' ? { ...r, selfClosing: false } : r)),
    });
    expect(codes(open)).toEqual(['POOL_GATE_NOT_SELF_CLOSING']);
    expect(check(open).find((d) => d.code === 'POOL_GATE_NOT_SELF_CLOSING')?.target).toEqual({
      panelId: 'G1',
    });
  });

  it('a 110 mm joint gap rule → OPENING_OVER_SPHERE citing 9.8.8.5(1)', () => {
    const d = check(
      DECK_2_CORNERS,
      withParams({ 'railing.baseShoe.jointGapTicks': 110 * MM }),
    ).filter((x) => x.code === 'OPENING_OVER_SPHERE');
    expect(d.map((x) => [x.severity, x.message])).toEqual([
      [
        'warning',
        `The panel joint 4 5/16" lets a 100 mm sphere through (NBC 2020 9.8.8.5(1)). ${AHJ}`,
      ],
    ]);
  });

  it('wall, corner (counted twice) and gate gaps are openings too; a pool fence cites the Alberta 100 mm', () => {
    expect(codes(DECK_2_CORNERS, withParams({ 'railing.cornerGapTicks': 50 * MM }))).toEqual([
      'OPENING_OVER_SPHERE',
    ]);
    expect(codes(DECK_2_CORNERS, withParams({ 'railing.cornerGapTicks': 49 * MM }))).toEqual([]);
    const gate = check(POOL_FENCE_GATE, withParams({ 'railing.gate.latchGapTicks': 100 * MM }));
    expect(gate.filter((d) => d.code === 'OPENING_OVER_SPHERE').map((d) => d.message)).toEqual([
      `The gate latch gap 3 15/16" lets a 100 mm sphere through (NBC 2020 9.8.8.5(1); Alberta private pool guidance, 100 mm). ${AHJ}`,
    ]);
    expect(codes(DECK_2_CORNERS, withParams({ 'railing.wallGapTicks': 100 * MM }))).toEqual([
      'OPENING_OVER_SPHERE',
    ]);
  });

  it('post-clamp glass 4" above the deck (101.6 mm) → OPENING_OVER_SPHERE; 3" passes', () => {
    expect(codes(DECK_POSTS, withParams({ 'railing.post.glassBottomTicks': 4 * IN }))).toEqual([
      'OPENING_OVER_SPHERE',
    ]);
    expect(codes(DECK_POSTS)).toEqual([]);
    expect(codes(DECK_STANDOFF)).toEqual([]); // standoff glass runs below the deck
  });

  it('base shoe without a cap in tempered glass → TOP_RAIL_REQUIRED; laminated → none', () => {
    const bare = railing({ ...DECK_2_CORNERS, cap: 'none' });
    expect(codes(bare)).toEqual(['TOP_RAIL_REQUIRED']);
    expect(check(bare).find((d) => d.code === 'TOP_RAIL_REQUIRED')?.message).toContain(
      'evaluation report',
    );
    expect(codes(railing({ ...bare, glass: { ...bare.glass, safety: 'laminated' } }))).toEqual([]);
  });

  it('a round handrail on a rake outside 865–965 mm → HANDRAIL_HEIGHT; level runs are not handrails', () => {
    const rail = railing({ ...STAIR_LANDING, cap: 'round-handrail' });
    expect(codes(rail)).toEqual([]); // 36" = 914 mm
    expect(codes(tall(rail, 43 * IN))).toEqual(['HANDRAIL_HEIGHT']);
    expect(check(tall(rail, 43 * IN)).find((d) => d.code === 'HANDRAIL_HEIGHT')?.target).toEqual({
      panelId: 'R2-1',
    });
  });

  it('a gate glass over 1000 mm → GATE_TOO_WIDE; glass under 12 mm → GLASS_THICKNESS_UNSUPPORTED', () => {
    const wide = railing({
      ...POOL_FENCE_GATE,
      runs: POOL_FENCE_GATE.runs.map((r) =>
        r.kind === 'gate' ? { ...r, opening: m(1100 * MM) } : r,
      ),
    });
    expect(codes(wide)).toEqual(['GATE_TOO_WIDE']);
    expect(
      codes(railing({ ...DECK_2_CORNERS, glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 } })),
    ).toEqual(['GLASS_THICKNESS_UNSUPPORTED']);
  });

  it('every railing design has exactly one LOADS_NOT_CHECKED info and no code check is an error', () => {
    for (const i of [DECK_2_CORNERS, STAIR_LANDING, POOL_FENCE_GATE, DECK_STANDOFF, DECK_POSTS]) {
      for (const d of [...check(i), ...check(tall(i, IN * 20))]) {
        expect(d.severity).not.toBe('error');
        if (d.severity === 'warning') expect(d.message.endsWith(AHJ)).toBe(true);
      }
      expect(
        check(i)
          .filter((d) => d.code === 'LOADS_NOT_CHECKED')
          .map((d) => d.severity),
      ).toEqual(['info']);
    }
  });
});
