import type { Ring, Shape, Vec2, Vertex } from './types.js';

/** Chord tolerance for arcs: no chord sags more than 1/64" (127 ticks) from its arc. */
export const ARC_TOLERANCE_TICKS = 127;

export function rect(wTicks: number, hTicks: number, at: Vec2 = { x: 0, y: 0 }): Shape {
  const { x, y } = at;
  return {
    outer: {
      vertices: [
        { x, y, bulge: 0 },
        { x: x + wTicks, y, bulge: 0 },
        { x: x + wTicks, y: y + hTicks, bulge: 0 },
        { x, y: y + hTicks, bulge: 0 },
      ],
    },
    holes: [],
  };
}

/** Each edge as [from, to], wrapping from the last vertex back to the first. */
export function edges<T>(v: readonly T[]): (readonly [T, T])[] {
  return v.map((a, i) => [a, v[(i + 1) % v.length] ?? a] as const);
}

/** Exact for integer coordinates within MAX_COORD_TICKS. */
export function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Twice the signed area of the straight-edged polygon (arcs ignored); exact for integer ticks. */
export function area2(r: Ring): number {
  return edges(r.vertices).reduce((sum, [a, b]) => sum + a.x * b.y - b.x * a.y, 0);
}

export interface Arc {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly start: number; // radians
  readonly sweep: number; // radians, > 0 counter-clockwise
}

/** The arc from `a` to `b` with bulge `bulge` (≠ 0). */
export function arcOf(a: Vec2, b: Vec2, bulge: number): Arc {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const k = (1 - bulge * bulge) / (4 * bulge);
  const cx = (a.x + b.x) / 2 - dy * k;
  const cy = (a.y + b.y) / 2 + dx * k;
  return {
    cx,
    cy,
    r: Math.hypot(a.x - cx, a.y - cy),
    start: Math.atan2(a.y - cy, a.x - cx),
    sweep: 4 * Math.atan(bulge),
  };
}

/** Interior points of the arc a→b (excluding both ends), rounded to ticks. */
function arcPoints(a: Vertex, b: Vec2): Vec2[] {
  const { cx, cy, r, start, sweep } = arcOf(a, b, a.bulge);
  const step = 2 * Math.acos(Math.max(-1, 1 - ARC_TOLERANCE_TICKS / r));
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / step));
  const pts: Vec2[] = [];
  for (let i = 1; i < n; i++) {
    const t = start + (sweep * i) / n;
    pts.push({ x: Math.round(cx + r * Math.cos(t)), y: Math.round(cy + r * Math.sin(t)) });
  }
  return pts;
}

/** Straight-edged copy of the ring: arcs become chords within ARC_TOLERANCE_TICKS. */
export function tessellate(r: Ring): Vec2[] {
  return edges(r.vertices).flatMap(([a, b]) => [
    { x: a.x, y: a.y },
    ...(a.bulge === 0 ? [] : arcPoints(a, b)),
  ]);
}

/** Even-odd test on the tessellated ring; exact integer arithmetic on the chords. */
export function pointInRing(p: Vec2, r: Ring): 'inside' | 'outside' | 'boundary' {
  let inside = false;
  for (const [a, b] of edges(tessellate(r))) {
    const c = cross(a, b, p);
    if (
      c === 0 &&
      Math.min(a.x, b.x) <= p.x &&
      p.x <= Math.max(a.x, b.x) &&
      Math.min(a.y, b.y) <= p.y &&
      p.y <= Math.max(a.y, b.y)
    ) {
      return 'boundary';
    }
    if (a.y > p.y !== b.y > p.y && (b.y > a.y ? c > 0 : c < 0)) inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}
