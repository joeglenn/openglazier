import { describe, expect, it } from 'vitest';
import { IN, pieces, rect, wall } from './fixtures.test-support.js';
import { solvePieces } from './pieces.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import { flatScene } from './scene.js';
import { solveWall } from './wall.js';

const translation = (t: readonly number[] | undefined) => t?.slice(12, 15);

describe('flatScene', () => {
  it('wall scene: p2 transform translates by 32 1/16" in x and 1/8" in y; plan has 3 segments', () => {
    const r = solveWall(
      wall({ width: 96, height: 18, panels: 3, fixing: 'adhesive' }),
      FLAT_DEFAULT_RULES,
    );
    const { scene, plan } = flatScene(r.panels, r.placements);
    expect(translation(scene.panels[1]?.transform)).toEqual([32.0625, 0.125, 0]);
    expect(scene.panels[1]?.transform.slice(0, 12)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
    expect(plan.segments).toEqual([
      { panelId: 'p1', from: { x: 1016, y: 0 }, to: { x: 260096, y: 0 } },
      { panelId: 'p2', from: { x: 260604, y: 0 }, to: { x: 519684, y: 0 } },
      { panelId: 'p3', from: { x: 520192, y: 0 }, to: { x: 779272, y: 0 } },
    ]);
  });

  it('pieces stand side by side with 4" gaps and an empty plan', () => {
    const r = solvePieces(
      pieces({ shape: rect(24, 36) }, { shape: rect(12, 12) }),
      FLAT_DEFAULT_RULES,
    );
    const { scene, plan } = flatScene(r.panels);
    expect(scene.panels.map((p) => translation(p.transform))).toEqual([
      [0, 0, 0],
      [28, 0, 0],
    ]);
    expect(plan.segments).toEqual([]);
  });

  it('a custom piece off the origin is moved back onto it', () => {
    const outer = 10 * IN;
    const r = solvePieces(
      pieces({
        shape: {
          kind: 'custom',
          outer: {
            vertices: [
              { x: IN, y: 2 * IN, bulge: 0 },
              { x: IN + outer, y: 2 * IN, bulge: 0 },
              { x: IN, y: 2 * IN + outer, bulge: 0 },
            ],
          },
        },
      }),
      FLAT_DEFAULT_RULES,
    );
    expect(translation(flatScene(r.panels).scene.panels[0]?.transform)).toEqual([-1, -2, 0]);
  });
});
