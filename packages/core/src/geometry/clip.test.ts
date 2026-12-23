import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { difference, intersect, offset, union } from './clip.js';
import { area, bbox } from './measure.js';
import { rect } from './ring.js';
import type { Shape } from './types.js';

const IN = 8128;

function only(shapes: readonly Shape[]): Shape {
  const [s, ...rest] = shapes;
  if (!s || rest.length > 0) throw new Error(`expected one shape, got ${shapes.length}`);
  return s;
}

describe('union / difference / intersect', () => {
  it('union of two overlapping 120" squares has the exact integer area', () => {
    const a = rect(120 * IN, 120 * IN);
    const b = rect(120 * IN, 120 * IN, { x: 60 * IN, y: 0 });
    const u = only(union([a], [b]));
    expect(area(u)).toBe(180 * IN * 120 * IN);
    expect(
      u.outer.vertices.every((v) => Number.isSafeInteger(v.x) && Number.isSafeInteger(v.y)),
    ).toBe(true);
  });
  it('a 2" square hole cut from a 10" square leaves 96 in²', () => {
    const d = only(
      difference([rect(10 * IN, 10 * IN)], [rect(2 * IN, 2 * IN, { x: 4 * IN, y: 4 * IN })]),
    );
    expect(area(d)).toBe(96 * IN * IN);
    expect(d.holes).toHaveLength(1);
  });
  it('an island inside a hole comes back as its own shape', () => {
    const ring = difference(
      [rect(10 * IN, 10 * IN)],
      [rect(6 * IN, 6 * IN, { x: 2 * IN, y: 2 * IN })],
    );
    const withIsland = union(ring, [rect(2 * IN, 2 * IN, { x: 4 * IN, y: 4 * IN })]);
    expect(withIsland.map(area).sort((x, y) => x - y)).toEqual([4 * IN * IN, 64 * IN * IN]);
  });
  it('intersect keeps only the overlap; disjoint shapes give nothing', () => {
    const a = rect(4 * IN, 4 * IN);
    expect(area(only(intersect([a], [rect(4 * IN, 4 * IN, { x: 2 * IN, y: 2 * IN })])))).toBe(
      4 * IN * IN,
    );
    expect(intersect([a], [rect(IN, IN, { x: 10 * IN, y: 0 })])).toEqual([]);
  });
  it('arcs are tessellated within 1/64" before clipping', () => {
    const r = 6 * IN;
    const circle: Shape = {
      outer: {
        vertices: [
          { x: -r, y: 0, bulge: 1 },
          { x: r, y: 0, bulge: 1 },
        ],
      },
      holes: [],
    };
    const u = only(union([circle], []));
    expect(u.outer.vertices.every((v) => v.bulge === 0)).toBe(true);
    // The chords lie inside the arc, never more than 127 ticks in.
    expect(area(circle) - area(u)).toBeGreaterThan(0);
    expect(area(circle) - area(u)).toBeLessThanOrEqual(127 * 2 * Math.PI * r);
  });
});

describe('offset', () => {
  it('property: offset(−d) then (+d) of a convex rect returns the rect', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2 * IN }),
        fc.integer({ min: 6 * IN, max: 120 * IN }),
        fc.integer({ min: 6 * IN, max: 120 * IN }),
        (d, w, h) => {
          const r = rect(w, h);
          const back = only(offset(only(offset(r, -d)), d));
          expect([area(back), bbox(back)]).toEqual([w * h, bbox(r)]);
        },
      ),
      { numRuns: 50 },
    );
  });
  it('shrinking past the middle leaves nothing', () => {
    expect(offset(rect(IN, IN), -IN)).toEqual([]);
  });
});
