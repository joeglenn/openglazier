import { arcOf, area2, edges } from './ring.js';
import type { Ring, Shape } from './types.js';

/** Signed area in ticks² including arc segments (> 0 for CCW); not rounded. */
export function ringArea(r: Ring): number {
  let arcs = 0;
  for (const [a, b] of edges(r.vertices)) {
    if (a.bulge === 0) continue;
    const { r: rad, sweep } = arcOf(a, b, a.bulge);
    arcs += (Math.sign(sweep) * rad * rad * (Math.abs(sweep) - Math.sin(Math.abs(sweep)))) / 2;
  }
  // area2 is exact; only the arc terms are floats.
  return area2(r) / 2 + arcs;
}

/** ticks², holes subtracted, rounded once (ties away from zero; the result is ≥ 0). */
export function area(s: Shape): number {
  const holes = s.holes.reduce((sum, h) => sum + Math.abs(ringArea(h)), 0);
  return Math.round(Math.abs(ringArea(s.outer)) - holes);
}

/** Per edge (edge i runs from vertex i to i+1), arcs by arc length, each rounded to ticks. */
export function edgeLengths(r: Ring): readonly number[] {
  return edges(r.vertices).map(([a, b]) =>
    Math.round(
      a.bulge === 0
        ? Math.hypot(b.x - a.x, b.y - a.y)
        : arcOf(a, b, a.bulge).r * Math.abs(4 * Math.atan(a.bulge)),
    ),
  );
}

/** Sum of `edgeLengths`, so priced edges always add up to the perimeter. */
export function perimeter(r: Ring): number {
  return edgeLengths(r).reduce((s, l) => s + l, 0);
}

export interface BBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Of the outer ring, arcs included (their quadrant extremes are rounded to ticks). */
export function bbox(s: Shape): BBox {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [a, b] of edges(s.outer.vertices)) {
    xs.push(a.x);
    ys.push(a.y);
    if (a.bulge === 0) continue;
    const { cx, cy, r, start, sweep } = arcOf(a, b, a.bulge);
    for (let q = -4; q <= 4; q++) {
      const t = (q * Math.PI) / 2;
      // Is the quadrant angle t strictly inside the swept range?
      const along = sweep > 0 ? t - start : start - t;
      if (along > 0 && along < Math.abs(sweep)) {
        xs.push(Math.round(cx + r * Math.cos(t)));
        ys.push(Math.round(cy + r * Math.sin(t)));
      }
    }
  }
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}
