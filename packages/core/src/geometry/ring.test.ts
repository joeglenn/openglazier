import { describe, expect, it } from 'vitest';
import { area2, cross, pointInRing, rect, tessellate } from './ring.js';
import type { Ring } from './types.js';

const IN = 8128;

describe('cross', () => {
  it('cross product of 100 ft coordinates stays a safe integer', () => {
    const F = 100 * 12 * IN;
    const c = cross({ x: 0, y: 0 }, { x: F, y: F - 1 }, { x: F - 1, y: F });
    expect(Number.isSafeInteger(c)).toBe(true);
    expect(c).toBe(F * F - (F - 1) * (F - 1));
  });
});

describe('rect / area2', () => {
  it('rect is CCW from its origin, so area2 is positive and exact', () => {
    const r = rect(20 * IN, 30 * IN, { x: IN, y: 2 * IN });
    expect(r.outer.vertices.map(({ x, y }) => [x / IN, y / IN])).toEqual([
      [1, 2],
      [21, 2],
      [21, 32],
      [1, 32],
    ]);
    expect(area2(r.outer)).toBe(2 * 20 * IN * 30 * IN);
    expect(r.holes).toEqual([]);
  });
});

describe('pointInRing', () => {
  const sq = rect(10 * IN, 10 * IN).outer;
  it('corner → boundary, edge → boundary, centre → inside, far → outside', () => {
    expect(pointInRing({ x: 0, y: 0 }, sq)).toBe('boundary');
    expect(pointInRing({ x: 5 * IN, y: 10 * IN }, sq)).toBe('boundary');
    expect(pointInRing({ x: 5 * IN, y: 5 * IN }, sq)).toBe('inside');
    expect(pointInRing({ x: 50 * IN, y: 5 * IN }, sq)).toBe('outside');
    expect(pointInRing({ x: 5 * IN, y: -1 }, sq)).toBe('outside');
  });
  it('works for a CW ring too', () => {
    const cw: Ring = { vertices: [...sq.vertices].reverse() };
    expect(pointInRing({ x: 5 * IN, y: 5 * IN }, cw)).toBe('inside');
  });
  it('a point under a semicircle top is inside', () => {
    const arch: Ring = {
      vertices: [
        { x: 0, y: 0, bulge: 0 },
        { x: 24 * IN, y: 0, bulge: 0 },
        { x: 24 * IN, y: 12 * IN, bulge: 1 },
        { x: 0, y: 12 * IN, bulge: 0 },
      ],
    };
    expect(pointInRing({ x: 12 * IN, y: 23 * IN }, arch)).toBe('inside');
    expect(pointInRing({ x: 12 * IN, y: 25 * IN }, arch)).toBe('outside');
  });
});

describe('tessellate', () => {
  it('keeps straight rings as they are', () => {
    const sq = rect(IN, IN).outer;
    expect(tessellate(sq)).toEqual(sq.vertices.map(({ x, y }) => ({ x, y })));
  });
  it('splits a 12" radius semicircle so no chord sags more than 1/64"', () => {
    const r = 12 * IN;
    const pts = tessellate({
      vertices: [
        { x: -r, y: 0, bulge: -1 },
        { x: r, y: 0, bulge: -1 },
      ],
    });
    for (const p of pts) {
      expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
      expect(Math.abs(Math.hypot(p.x, p.y) - r)).toBeLessThanOrEqual(1);
    }
    const chord = Math.hypot(
      (pts[1]?.x ?? 0) - (pts[0]?.x ?? 0),
      (pts[1]?.y ?? 0) - (pts[0]?.y ?? 0),
    );
    const sagitta = r - Math.sqrt(r * r - (chord / 2) ** 2);
    expect(sagitta).toBeLessThanOrEqual(127);
    // bulge −1 from (−r,0) to (r,0) is clockwise, so it passes over the top.
    expect(Math.max(...pts.map((p) => p.y))).toBeGreaterThanOrEqual(r - 127);
  });
  it('a tiny arc smaller than the tolerance still tessellates', () => {
    const pts = tessellate({
      vertices: [
        { x: 0, y: 0, bulge: 1 },
        { x: 10, y: 0, bulge: 1 },
      ],
    });
    expect(pts.length).toBeGreaterThanOrEqual(2);
  });
});
