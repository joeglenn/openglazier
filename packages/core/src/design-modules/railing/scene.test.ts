import { describe, expect, it } from 'vitest';
import type { SolveContext } from '../../design-engine/spi.js';
import { solveById } from '../registry.js';
import { DECK_2_CORNERS, IN, POOL_FENCE_GATE, R, STAIR_LANDING } from './fixtures.test-support.js';

const ctx: SolveContext = {
  rules: R,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};
const solve = (input: unknown) => solveById('railing', input, ctx);
const placed = (input: unknown, id: string) =>
  solve(input).scene.panels.find((p) => p.panelId === id);

describe('railingScene', () => {
  it('scene: R2 panels are turned 90° (entries 0/±1); the gate swings about its hinge edge', () => {
    // Column-major: local x = (cos, 0, −sin) = (0, 0, −1), i.e. plan +y; origin at plan (120", 1/2").
    expect(placed(DECK_2_CORNERS, 'R2-1')?.transform).toEqual([
      0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 120, 0.5, -0.5, 1,
    ]);
    expect(placed(DECK_2_CORNERS, 'R1-1')?.transform.slice(12)).toEqual([0.25, 0.5, 0, 1]);
    expect(placed(DECK_2_CORNERS, 'R3-1')?.transform.slice(0, 3)).toEqual([-1, 0, 0]);
    expect(placed(POOL_FENCE_GATE, 'G1')?.hinge).toEqual({
      axis: [
        { x: 0, y: 0 },
        { x: 0, y: 560000 },
      ],
      swingDeg: -90, // away from the pool side: toward plan −y
    });
    expect(placed(POOL_FENCE_GATE, 'G1')?.fittings?.map((f) => f.role)).toEqual([
      'hinge',
      'hinge',
      'handle',
    ]);
    expect(placed(POOL_FENCE_GATE, 'R1-1')?.hinge).toBeUndefined();
  });

  it('a stair panel stands at its rake elevation', () => {
    // R2-1 starts 1/2" up the run: round(4064 × 7 / 11) = 2586, plus the 1/2" setting block.
    expect(placed(STAIR_LANDING, 'R2-1')?.transform[13]).toBe((2586 + 4064) / IN);
  });

  it('plan labels R1, R2, R3 equal the cap and shoe cut marks (roadmap exit: labels match)', () => {
    const r = solve(DECK_2_CORNERS);
    const labels = r.plan.labels ?? [];
    const marks = (sku: string) => r.hardware.filter((l) => l.sku === sku).map((l) => l.cut?.mark);
    expect(labels.map((l) => l.text)).toEqual(['R1', 'R2', 'R3']);
    expect(marks('GENERIC-CAP-SQUARE')).toEqual(['R1', 'R2', 'R3']);
    expect(marks('GENERIC-BASE-SHOE')).toEqual(['R1', 'R2', 'R3']);
    // At each run's midpoint, 3" to its left (inside the deck).
    expect(labels.map((l) => l.at)).toEqual([
      { x: 487680, y: 3 * IN },
      { x: 975360 - 3 * IN, y: 390144 },
      { x: 487680, y: 780288 - 3 * IN },
    ]);
  });

  it('plan: one segment per panel along its run', () => {
    const segs = solve(DECK_2_CORNERS).plan.segments;
    expect(segs).toHaveLength(6);
    expect(segs[2]).toEqual({
      panelId: 'R2-1',
      from: { x: 975360, y: 4064 },
      to: { x: 975360, y: 4064 + 385064 },
    });
  });

  it('rails: 3 caps and 3 shoes on the deck', () => {
    const roles = solve(DECK_2_CORNERS).scene.rails?.map((x) => x.role);
    expect(roles?.filter((x) => x === 'cap')).toHaveLength(3);
    expect(roles?.filter((x) => x === 'shoe')).toHaveLength(3);
  });
});
