import { describe, expect, it } from 'vitest';
import { area } from '../../geometry/measure.js';
import { rect } from '../../geometry/ring.js';
import { addCutouts } from './cutouts.js';
import { IN, withoutParam } from './fixtures.test-support.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import { exactBbox } from './shapes.js';

const quarter = { thicknessTicks: IN / 4 }; // edge minimum max(1/4", 2 × 1/4") = 1/2"
const outlet = (id: string, xIn: number, yIn: number, wIn = 4, hIn = 2) => ({
  id,
  kind: 'rect' as const,
  center: { x: xIn * IN, y: yIn * IN },
  widthTicks: wIn * IN,
  heightTicks: hIn * IN,
});
const codes = (r: { diagnostics: readonly { code: string }[] }) => r.diagnostics.map((d) => d.code);

describe('addCutouts', () => {
  it('a 4" × 2" outlet cut-out at (12", 15") on 24" × 30" → one shape hole of 8 vertices; area 720 − (8 − (4−π)(3/16)²) in²', () => {
    const p = addCutouts(
      rect(24 * IN, 30 * IN),
      [outlet('c1', 12, 15)],
      quarter,
      FLAT_DEFAULT_RULES,
      'p1',
    );
    expect(p.diagnostics).toEqual([]);
    expect(p.shape.holes).toHaveLength(1);
    expect(p.shape.holes[0]?.vertices).toHaveLength(8);
    expect(area(p.shape) / IN ** 2).toBeCloseTo(712.03, 2);
    expect(exactBbox(p.shape.holes[0] ?? { vertices: [] })).toEqual({
      minX: 10 * IN,
      minY: 14 * IN,
      maxX: 14 * IN,
      maxY: 16 * IN,
    });
  });

  it('a cut-out crossing the edge → CUTOUT_OUTSIDE_PANEL and no hole; two overlapping → CUTOUTS_OVERLAP', () => {
    const out = addCutouts(
      rect(24 * IN, 30 * IN),
      [outlet('c1', 23, 15)],
      quarter,
      FLAT_DEFAULT_RULES,
      'p1',
    );
    expect(out.diagnostics).toEqual([
      expect.objectContaining({
        code: 'CUTOUT_OUTSIDE_PANEL',
        severity: 'error',
        target: { panelId: 'p1', featureIds: ['c1'] },
      }),
    ]);
    expect(out.shape.holes).toEqual([]);
    const both = addCutouts(
      rect(24 * IN, 30 * IN),
      [outlet('c1', 12, 15), outlet('c2', 13, 15)],
      quarter,
      FLAT_DEFAULT_RULES,
      'p1',
    );
    expect(both.diagnostics).toEqual([
      expect.objectContaining({
        code: 'CUTOUTS_OVERLAP',
        target: { panelId: 'p1', featureIds: ['c1', 'c2'] },
      }),
    ]);
  });

  it('closer than max(holeEdgeMin, 2 × thickness) to the edge → CUTOUT_TOO_CLOSE_TO_EDGE; exactly at it passes', () => {
    const at = (xIn: number) =>
      codes(
        addCutouts(
          rect(24 * IN, 30 * IN),
          [outlet('c1', xIn, 15)],
          quarter,
          FLAT_DEFAULT_RULES,
          'p1',
        ),
      );
    expect(at(2.5)).toEqual([]); // left side at 1/2"
    expect(at(2.4)).toEqual(['CUTOUT_TOO_CLOSE_TO_EDGE']);
  });

  it('a ring cut-out (drawn counter-clockwise) becomes a clockwise hole; explicit radius 0 gives 4 vertices', () => {
    const ccw = rect(2 * IN, 2 * IN, { x: 5 * IN, y: 5 * IN }).outer;
    const r = addCutouts(
      rect(24 * IN, 30 * IN),
      [
        { id: 'c1', kind: 'ring', ring: ccw },
        { ...outlet('c2', 12, 20), cornerRadiusTicks: 0 },
      ],
      quarter,
      FLAT_DEFAULT_RULES,
      'p1',
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.shape.holes.map((h) => h.vertices.length)).toEqual([4, 4]);
    expect(area(r.shape)).toBe((720 - 4 - 8) * IN * IN);
  });

  it('the default corner radius never exceeds half a small cut-out', () => {
    const r = addCutouts(
      rect(24 * IN, 30 * IN),
      [outlet('c1', 12, 15, 0.25, 0.25)],
      quarter,
      FLAT_DEFAULT_RULES,
      'p1',
    );
    expect(exactBbox(r.shape.holes[0] ?? { vertices: [] })).toEqual({
      minX: 12 * IN - IN / 8,
      minY: 15 * IN - IN / 8,
      maxX: 12 * IN + IN / 8,
      maxY: 15 * IN + IN / 8,
    });
  });

  it('a missing corner-radius rule → RULE_MISSING, square corners, no throw', () => {
    const r = addCutouts(
      rect(24 * IN, 30 * IN),
      [outlet('c1', 12, 15)],
      quarter,
      withoutParam('flat.cutoutCornerRadiusTicks'),
      'p1',
    );
    expect(codes(r)).toEqual(['RULE_MISSING']);
    expect(r.shape.holes[0]?.vertices).toHaveLength(4);
  });
});
