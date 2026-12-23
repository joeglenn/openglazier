import { describe, expect, it } from 'vitest';
import { area } from '../../geometry/measure.js';
import { IN, m } from './fixtures.test-support.js';
import { exactBbox, pieceShape, roundedRect } from './shapes.js';

describe('flat-glass shapes', () => {
  it('rect 24" × 36" → 4 CCW vertices', () => {
    expect(
      pieceShape({ kind: 'rect', width: m(24 * IN), height: m(36 * IN) }).outer.vertices,
    ).toEqual([
      { x: 0, y: 0, bulge: 0 },
      { x: 195072, y: 0, bulge: 0 },
      { x: 195072, y: 292608, bulge: 0 },
      { x: 0, y: 292608, bulge: 0 },
    ]);
  });

  it('circle 42" → 2 vertices with bulge 1; area 1385.44 in²', () => {
    const s = pieceShape({ kind: 'circle', diameter: m(42 * IN) });
    expect(s.outer.vertices).toEqual([
      { x: 0, y: 170688, bulge: 1 },
      { x: 341376, y: 170688, bulge: 1 },
    ]);
    expect(area(s) / IN ** 2).toBeCloseTo(1385.44, 2);
  });

  it('an odd diameter rounds down to even ticks, so the centre stays on a tick', () => {
    expect(exactBbox(pieceShape({ kind: 'circle', diameter: m(1001) }).outer)).toEqual({
      minX: 0,
      minY: 0,
      maxX: 1000,
      maxY: 1000,
    });
  });

  it('arch-top 36" × 60" rise 6" → top bulge 2·6/36 = 1/3; exact bbox 36" × 66"', () => {
    const s = pieceShape({
      kind: 'arch-top',
      width: m(36 * IN),
      height: m(60 * IN),
      rise: m(6 * IN),
    });
    expect(s.outer.vertices[2]).toEqual({ x: 292608, y: 487680, bulge: 1 / 3 });
    expect(exactBbox(s.outer)).toEqual({ minX: 0, minY: 0, maxX: 292608, maxY: 536448 });
  });

  it('radius-corners 30" × 20" r 2" → 8 vertices, bulge √2−1, area 600 − (4−π)·4 in²', () => {
    const s = pieceShape({
      kind: 'radius-corners',
      width: m(30 * IN),
      height: m(20 * IN),
      radiusTicks: 2 * IN,
    });
    expect(s.outer.vertices).toHaveLength(8);
    expect(s.outer.vertices.filter((v) => v.bulge !== 0).map((v) => v.bulge)).toEqual(
      Array(4).fill(Math.SQRT2 - 1),
    );
    expect(area(s) / IN ** 2).toBeCloseTo(600 - (4 - Math.PI) * 4, 2); // 596.566
    expect(exactBbox(s.outer)).toEqual({ minX: 0, minY: 0, maxX: 30 * IN, maxY: 20 * IN });
  });

  it('roundedRect with r = 0 is a plain rectangle at (x, y)', () => {
    expect(roundedRect(10, 20, 30, 40, 0).vertices).toEqual([
      { x: 10, y: 20, bulge: 0 },
      { x: 40, y: 20, bulge: 0 },
      { x: 40, y: 60, bulge: 0 },
      { x: 10, y: 60, bulge: 0 },
    ]);
  });

  it('custom: a clockwise ring comes back counter-clockwise', () => {
    const cw = {
      vertices: [
        { x: 0, y: 0, bulge: 0 },
        { x: 0, y: 100, bulge: 0 },
        { x: 100, y: 0, bulge: 0 },
      ],
    };
    expect(pieceShape({ kind: 'custom', outer: cw }).outer.vertices.map((v) => [v.x, v.y])).toEqual(
      [
        [0, 0],
        [100, 0],
        [0, 100],
      ],
    );
  });

  it('exactBbox: a CW (bulge < 0) half circle above its chord, and a major arc past both chord ends', () => {
    // (0,0) → (200,0) with bulge −1 runs clockwise, so it bulges up to y = 100.
    expect(
      exactBbox({
        vertices: [
          { x: 0, y: 0, bulge: -1 },
          { x: 200, y: 0, bulge: 0 },
        ],
      }),
    ).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 100 });
    const b = exactBbox({
      vertices: [
        { x: -60, y: 0, bulge: 3 },
        { x: 60, y: 0, bulge: 3 },
      ],
    });
    // r = 60·(1 + 9)/(2·3) = 100, centre (0, −80) for the first arc (k = (1−9)/12 = −2/3).
    expect(b).toEqual({ minX: -100, minY: -180, maxX: 100, maxY: 180 });
  });
});
