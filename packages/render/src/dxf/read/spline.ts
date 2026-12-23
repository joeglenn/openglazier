import type { Vec2 } from '@openglazier/core/geometry';
import { DXF_LIMITS } from './errors.js';

export interface SplineDef {
  readonly degree: number;
  readonly knots: readonly number[];
  readonly control: readonly Vec2[];
  readonly weights?: readonly number[];
  readonly closed: boolean;
}

/** Callers check: degree ≥ 1, knots.length = control.length + degree + 1, non-decreasing. */
export function splineIsValid(s: SplineDef): boolean {
  const { degree: p, knots: U, control: P } = s;
  return (
    Number.isInteger(p) &&
    p >= 1 &&
    p <= 25 && // bounds de Boor's p² work per point; CAD writes far lower degrees
    P.length > p &&
    U.length === P.length + p + 1 &&
    U.every((u, i) => i === 0 || u >= (U[i - 1] ?? u)) &&
    (U[p] ?? 0) < (U[P.length] ?? 0) &&
    (s.weights === undefined || s.weights.length === 0 || s.weights.length === P.length) &&
    (s.weights ?? []).every((w) => w > 0)
  );
}

/** Distance from `m` to the chord a–b. */
function sag(m: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) return Math.sqrt((m.x - a.x) ** 2 + (m.y - a.y) ** 2);
  return Math.abs(dx * (m.y - a.y) - dy * (m.x - a.x)) / len;
}

/**
 * A NURBS curve as a polyline whose chords sag at most `tolerance` (drawing units): de Boor on
 * homogeneous points, 4 samples per knot span (so an S inside a span isn't skipped), then bisection
 * to depth 20. `'TOO_COMPLEX'` past DXF_LIMITS.splinePoints. Assumes `splineIsValid(s)`.
 */
export function flattenSpline(s: SplineDef, tolerance: number): Vec2[] | 'TOO_COMPLEX' {
  const { degree: p, control: P } = s;
  const u = (i: number) => s.knots[i] ?? 0;
  const w = (i: number) => s.weights?.[i] ?? 1;
  const n = P.length;
  const spans: number[] = [];
  for (let j = p; j < n; j++) if (u(j) < u(j + 1)) spans.push(j);
  // 4 samples per span: fail before evaluating a spline with more spans than the cap allows.
  if (4 * spans.length >= DXF_LIMITS.splinePoints) return 'TOO_COMPLEX';

  const at = (t: number): Vec2 => {
    const k = spans.findLast((j) => u(j) <= t) ?? p;
    const d = Array.from({ length: p + 1 }, (_, j) => {
      const i = k - p + j;
      const c = P[i] ?? { x: 0, y: 0 };
      return [c.x * w(i), c.y * w(i), w(i)] as const;
    });
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = k - p + j;
        const a = (t - u(i)) / (u(i + p - r + 1) - u(i));
        const lo = d[j - 1] ?? d[0];
        const hi = d[j] ?? d[0];
        if (lo && hi)
          d[j] = [
            (1 - a) * lo[0] + a * hi[0],
            (1 - a) * lo[1] + a * hi[1],
            (1 - a) * lo[2] + a * hi[2],
          ];
      }
    }
    const [x, y, h] = d[p] ?? [0, 0, 1];
    return { x: x / h, y: y / h };
  };

  const ts = spans.flatMap((j) => [0, 1, 2, 3].map((q) => u(j) + ((u(j + 1) - u(j)) * q) / 4));
  ts.push(u(n));
  const out = [at(u(p))];
  const refine = (t0: number, p0: Vec2, t1: number, p1: Vec2, depth: number): boolean => {
    const tm = (t0 + t1) / 2;
    const pm = at(tm);
    if (depth < 20 && sag(pm, p0, p1) > tolerance) {
      return refine(t0, p0, tm, pm, depth + 1) && refine(tm, pm, t1, p1, depth + 1);
    }
    out.push(p1);
    return out.length <= DXF_LIMITS.splinePoints;
  };
  for (let i = 1; i < ts.length; i++) {
    const t0 = ts[i - 1] ?? 0;
    const t1 = ts[i] ?? 0;
    if (!refine(t0, out.at(-1) ?? at(t0), t1, at(t1), 0)) return 'TOO_COMPLEX';
  }
  return out;
}
