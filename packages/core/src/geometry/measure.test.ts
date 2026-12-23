import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { area, bbox, edgeLengths, perimeter, ringArea } from './measure.js';
import { rect } from './ring.js';
import type { Shape } from './types.js';

const IN = 8128;

/** Rectangle w × h with a semicircle (radius w/2) on top. */
function arch(w: number, h: number): Shape {
  return {
    outer: {
      vertices: [
        { x: 0, y: 0, bulge: 0 },
        { x: w, y: 0, bulge: 0 },
        { x: w, y: h, bulge: 1 },
        { x: 0, y: h, bulge: 0 },
      ],
    },
    holes: [],
  };
}

describe('area', () => {
  it('property: area(rect(w,h)) is exact for w, h ≤ 120"', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 120 * IN }),
        fc.integer({ min: 1, max: 120 * IN }),
        (w, h) => {
          expect(area(rect(w, h))).toBe(w * h);
          expect(Number.isSafeInteger(w * h)).toBe(true);
        },
      ),
    );
  });
  it('a semicircle-topped 24" × 12" + r12" arch has area 288 + 72π in²', () => {
    expect(area(arch(24 * IN, 12 * IN)) / IN ** 2).toBeCloseTo(288 + 72 * Math.PI, 3);
  });
  it('holes subtract whatever their winding', () => {
    const hole = rect(2 * IN, 2 * IN, { x: 4 * IN, y: 4 * IN }).outer;
    const s: Shape = { outer: rect(10 * IN, 10 * IN).outer, holes: [hole] };
    expect(area(s)).toBe(96 * IN * IN);
    expect(ringArea({ vertices: [...hole.vertices].reverse() })).toBe(-4 * IN * IN);
  });
  it('a full circle from two bulge-1 arcs has area πr²', () => {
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
    expect(area(circle) / (Math.PI * r * r)).toBeCloseTo(1, 9);
  });
});

describe('edgeLengths / perimeter', () => {
  it('edgeLengths of rect 20"×30" are [20,30,20,30]"', () => {
    expect(edgeLengths(rect(20 * IN, 30 * IN).outer).map((l) => l / IN)).toEqual([20, 30, 20, 30]);
  });
  it('an arc edge is measured along the arc', () => {
    const lens = edgeLengths(arch(24 * IN, 12 * IN).outer);
    expect(lens[2]).toBe(Math.round(12 * IN * Math.PI));
    expect(perimeter(arch(24 * IN, 12 * IN).outer)).toBe(48 * IN + Math.round(12 * IN * Math.PI));
  });
  it('a negative bulge arc is just as long', () => {
    const lens = edgeLengths({
      vertices: [
        { x: 0, y: 0, bulge: -1 },
        { x: 2 * IN, y: 0, bulge: 0 },
      ],
    });
    expect(lens[0]).toBe(Math.round(IN * Math.PI));
  });
});

describe('bbox', () => {
  it('includes the top of an arch, not just its vertices', () => {
    expect(bbox(arch(24 * IN, 12 * IN))).toEqual({
      minX: 0,
      minY: 0,
      maxX: 24 * IN,
      maxY: 24 * IN,
    });
  });
  it('of a plain rect is its corners', () => {
    expect(bbox(rect(IN, 2 * IN, { x: -IN, y: 3 }))).toEqual({
      minX: -IN,
      minY: 3,
      maxX: 0,
      maxY: 2 * IN + 3,
    });
  });
  it('a shallow arc that misses every quadrant point only adds its end points', () => {
    const b = bbox({
      outer: {
        vertices: [
          { x: 0, y: 0, bulge: 0 },
          { x: 10 * IN, y: 0, bulge: 0 },
          { x: 10 * IN, y: 10 * IN, bulge: -0.1 },
          { x: 0, y: 10 * IN, bulge: 0 },
        ],
      },
      holes: [],
    });
    expect(b).toEqual({ minX: 0, minY: 0, maxX: 10 * IN, maxY: 10 * IN });
  });
});
