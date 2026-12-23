import { describe, expect, it } from 'vitest';
import { IN, wall, withoutParam } from './fixtures.test-support.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import { exactBbox } from './shapes.js';
import { OUTLET_SIZES, solveWall } from './wall.js';

const codes = (r: { diagnostics: readonly { code: string }[] }) => r.diagnostics.map((d) => d.code);
const single = (id: string, xIn: number, yIn: number) => ({
  id,
  kind: 'single-gang' as const,
  center: { x: xIn * IN, y: yIn * IN },
});
const holeCentres = (r: ReturnType<typeof solveWall>) =>
  r.panels.map((p) =>
    p.shape.holes.map((h) => {
      const b = exactBbox(h);
      return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    }),
  );

const backsplash = wall({
  width: 96,
  height: 18,
  panels: 3,
  fixing: 'adhesive',
  thickness: IN / 4,
  outlets: [single('o1', 20, 9), single('o2', 70, 9)],
});

describe('solveWall', () => {
  it('96" wall, 3 panels, 2 outlets: widths sum to 96" minus clearances (exit criterion)', () => {
    // Hand-calc: 96" = 780288 ticks; ends 2 × 1/8" = 2032; joints 2 × 1/16" = 1016.
    // (780288 − 2032 − 1016) / 3 = 777240 / 3 = 259080 = 31 7/8" exactly, so nothing is lost.
    // Height 18" − 1/8" top − 1/8" bottom = 146304 − 2032 = 144272 = 17 3/4".
    const r = solveWall(backsplash, FLAT_DEFAULT_RULES);
    expect(r.panels.map((p) => p.cutSize)).toEqual(
      Array(3).fill({ widthTicks: 259080, heightTicks: 144272 }),
    );
    expect(r.panels.reduce((s, p) => s + p.cutSize.widthTicks, 0) + 2 * 1016 + 2 * 508).toBe(
      96 * IN,
    );
    expect(r.placements.map((p) => p.x)).toEqual([1016, 260604, 520192]); // 1/8", 32 1/16", 64"
    expect(r.placements.map((p) => p.y)).toEqual([1016, 1016, 1016]);
    expect(r.panels.map((p) => [p.id, p.role, p.edgework.length])).toEqual([
      ['p1', 'lite', 4],
      ['p2', 'lite', 4],
      ['p3', 'lite', 4],
    ]);
    expect(r.hardware).toEqual([]);
    expect(r.labour).toEqual([{ code: 'flat.install.wall-panel', minutes: 135 }]);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('outlet o1 lands on p1 at local (19 7/8", 8 7/8"), o2 on p3 at (6", 8 7/8")', () => {
    // o1: 20" − 1/8" = 161544, 9" − 1/8" = 72136. o2: 70" − 64" = 6" = 48768.
    expect(holeCentres(solveWall(backsplash, FLAT_DEFAULT_RULES))).toEqual([
      [{ x: 161544, y: 72136 }],
      [],
      [{ x: 48768, y: 72136 }],
    ]);
  });

  it('a double-gang outlet is 4 1/4" square', () => {
    const r = solveWall(
      wall({
        width: 96,
        height: 18,
        panels: 3,
        fixing: 'adhesive',
        outlets: [{ ...single('o1', 20, 9), kind: 'double-gang' }],
      }),
      FLAT_DEFAULT_RULES,
    );
    const b = exactBbox(r.panels[0]?.shape.holes[0] ?? { vertices: [] });
    expect([b.maxX - b.minX, b.maxY - b.minY]).toEqual([
      OUTLET_SIZES['double-gang'].w,
      OUTLET_SIZES['double-gang'].h,
    ]);
    expect(OUTLET_SIZES['single-gang']).toEqual({ w: 20320, h: 34544 });
  });

  it('mirror wall 96" × 48", clips → 47 3/4" tall, 12 GENERIC-MIRROR-CLIP', () => {
    // Each 31 7/8" panel: max(2, ⌈31.875 / 24⌉) = 2 clips top + 2 bottom; × 3 panels = 12.
    const r = solveWall(
      wall({ width: 96, height: 48, panels: 3, fixing: 'clips' }),
      FLAT_DEFAULT_RULES,
    );
    expect(r.panels[0]?.cutSize.heightTicks).toBe(388112);
    expect(r.hardware).toEqual([{ sku: 'GENERIC-MIRROR-CLIP', qty: 12 }]);
  });

  it('a 60" panel takes ⌈60 / 24⌉ = 3 clips per edge', () => {
    const r = solveWall(
      wall({ width: 60.25, height: 48, panels: 1, fixing: 'clips' }),
      FLAT_DEFAULT_RULES,
    );
    expect(r.panels[0]?.cutSize.widthTicks).toBe(60 * IN);
    expect(r.hardware).toEqual([{ sku: 'GENERIC-MIRROR-CLIP', qty: 6 }]);
  });

  it('J-channel → one 95 3/4" length + 6 top clips', () => {
    const r = solveWall(
      wall({ width: 96, height: 48, panels: 3, fixing: 'j-channel' }),
      FLAT_DEFAULT_RULES,
    );
    expect(r.hardware).toContainEqual({ sku: 'GENERIC-J-CHANNEL', qty: 1, lengthTicks: 778256 });
    expect(r.hardware).toContainEqual({ sku: 'GENERIC-MIRROR-CLIP', qty: 6 });
  });

  it('100" wall, 3 panels → 269917 ticks each (33 3/16" cut), never oversize', () => {
    // available 812800 − 2032 − 1016 = 809752; 3 × 269917 = 809751 ≤ 809752, leftover 1 tick < n
    const r = solveWall(
      wall({ width: 100, height: 48, panels: 3, fixing: 'adhesive' }),
      FLAT_DEFAULT_RULES,
    );
    expect(r.panels.map((p) => p.cutSize.widthTicks)).toEqual([269917, 269917, 269917]);
  });

  it('outlet centred on the p1/p2 joint (x = 32") → OUTLET_ON_JOINT and no hole on either panel', () => {
    const r = solveWall(
      wall({
        width: 96,
        height: 18,
        panels: 3,
        fixing: 'adhesive',
        outlets: [single('o1', 32, 9)],
      }),
      FLAT_DEFAULT_RULES,
    );
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        code: 'OUTLET_ON_JOINT',
        severity: 'error',
        target: { featureIds: ['o1'] },
      }),
    ]);
    expect(holeCentres(r)).toEqual([[], [], []]);
  });

  it('outlet at x = 33 1/2" on 1/4" glass: 3/16" from p2\'s edge → CUTOUT_TOO_CLOSE_TO_EDGE (min 1/2")', () => {
    // Left side 33.5" − 1.25" = 32.25" = 262128; p2 starts at 260604, so 1524 ticks = 3/16" in.
    const r = solveWall(
      wall({
        width: 96,
        height: 18,
        panels: 3,
        fixing: 'adhesive',
        outlets: [single('o1', 33.5, 9)],
      }),
      FLAT_DEFAULT_RULES,
    );
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        code: 'CUTOUT_TOO_CLOSE_TO_EDGE',
        target: { panelId: 'p2', featureIds: ['o1'] },
      }),
    ]);
  });

  it('an outlet past the wall → OUTLET_OUTSIDE_WALL; one reaching into the top gap → CUTOUT_OUTSIDE_PANEL', () => {
    const r = solveWall(
      wall({
        width: 96,
        height: 18,
        panels: 3,
        fixing: 'adhesive',
        outlets: [single('o1', 95.5, 9), single('o2', 20, 15.875)],
      }),
      FLAT_DEFAULT_RULES,
    );
    expect(codes(r)).toEqual(['OUTLET_OUTSIDE_WALL', 'CUTOUT_OUTSIDE_PANEL']);
  });

  it('explicit widths 31 7/8" × 3 on a 96" wall add up and place like the equal split', () => {
    const r = solveWall(
      wall({ width: 96, height: 18, panels: [31.875, 31.875, 31.875], fixing: 'adhesive' }),
      FLAT_DEFAULT_RULES,
    );
    expect(codes(r)).toEqual([]);
    expect(r.placements.map((p) => p.x)).toEqual([1016, 260604, 520192]);
  });

  it('explicit widths 32", 32", 32" on a 96" wall → MEASURES_DONT_ADD_UP', () => {
    const r = solveWall(
      wall({ width: 96, height: 18, panels: [32, 32, 32], fixing: 'adhesive' }),
      FLAT_DEFAULT_RULES,
    );
    expect(codes(r)).toEqual(['MEASURES_DONT_ADD_UP']);
  });

  it('wall narrower than its clearances → PANEL_TOO_SMALL and no panels', () => {
    const r = solveWall(
      wall({ width: 0.25, height: 18, panels: 1, fixing: 'clips' }),
      FLAT_DEFAULT_RULES,
    );
    expect(codes(r)).toEqual(['PANEL_TOO_SMALL']);
    expect([r.panels, r.hardware, r.labour, r.placements]).toEqual([[], [], [], []]);
  });

  it('a missing joint rule → RULE_MISSING, never a throw; a missing clip spacing still gives 2 per edge', () => {
    expect(codes(solveWall(backsplash, withoutParam('flat.jointGapTicks')))).toEqual([
      'RULE_MISSING',
    ]);
    const r = solveWall(
      wall({ width: 96, height: 48, panels: 1, fixing: 'clips' }),
      withoutParam('flat.clipSpacingTicks'),
    );
    expect([codes(r), r.hardware]).toEqual([
      ['RULE_MISSING'],
      [{ sku: 'GENERIC-MIRROR-CLIP', qty: 4 }],
    ]);
  });
});
