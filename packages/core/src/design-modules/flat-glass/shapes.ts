import type { BBox } from '../../geometry/measure.js';
import { normalise } from '../../geometry/normalise.js';
import { arcOf, cross, edges, rect } from '../../geometry/ring.js';
import type { Ring, Shape } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import type { PieceShape } from './schema.js';

const QUARTER_BULGE = Math.SQRT2 - 1; // tan(90° / 4)

/** CCW from the bottom-left; r = 0 → 4 vertices, else 8 with quarter-circle corners. */
export function roundedRect(x: number, y: number, w: number, h: number, r: number): Ring {
  if (r === 0) return rect(w, h, { x, y }).outer;
  const b = QUARTER_BULGE;
  const v = (px: number, py: number, bulge = 0) => ({ x: px, y: py, bulge });
  return {
    vertices: [
      v(x + r, y),
      v(x + w - r, y, b),
      v(x + w, y + r),
      v(x + w, y + h - r, b),
      v(x + w - r, y + h),
      v(x + r, y + h, b),
      v(x, y + h - r),
      v(x, y + r, b),
    ],
  };
}

/** The designed outline from the measures' valueTicks (no holes yet). */
export function pieceShape(s: PieceShape): Shape {
  switch (s.kind) {
    case 'rect':
      return rect(s.width.valueTicks, s.height.valueTicks);
    case 'circle': {
      const d = s.diameter.valueTicks - (s.diameter.valueTicks % 2); // even, so the centre is on a tick
      const vertices = [
        { x: 0, y: d / 2, bulge: 1 },
        { x: d, y: d / 2, bulge: 1 },
      ];
      return { outer: { vertices }, holes: [] };
    }
    case 'arch-top': {
      const [w, h] = [s.width.valueTicks, s.height.valueTicks];
      const outer = rect(w, h).outer.vertices.map((p, i) =>
        i === 2 ? { ...p, bulge: (2 * s.rise.valueTicks) / w || 0 } : p,
      );
      return { outer: { vertices: outer }, holes: [] };
    }
    case 'radius-corners': {
      const [w, h] = [s.width.valueTicks, s.height.valueTicks];
      // An opening deduction can leave the radius over half the short side.
      const r = Math.min(s.radiusTicks, Math.floor(Math.min(w, h) / 2));
      return { outer: roundedRect(0, 0, w, h, r), holes: [] };
    }
    case 'custom':
      return normalise({ outer: s.outer, holes: [] });
  }
}

// Arc centres carry float noise of a few ulps; don't let it push a whole tick onto a cut size.
const snap = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v);

/** Straight-edge and arc extremes with + − × ÷ and Math.sqrt only; min rounds down, max rounds up. */
export function exactBbox(r: Ring): BBox {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [a, b] of edges(r.vertices)) {
    xs.push(a.x);
    ys.push(a.y);
    if (a.bulge === 0) continue;
    const { cx, cy } = arcOf(a, b, a.bulge); // the centre uses divisions only
    const [dx, dy] = [a.x - cx, a.y - cy];
    const rad = Math.sqrt(dx * dx + dy * dy); // multiply, not exponentiate: the same bits in every engine
    for (const p of [
      { x: cx + rad, y: cy },
      { x: cx - rad, y: cy },
      { x: cx, y: cy + rad },
      { x: cx, y: cy - rad },
    ]) {
      // The arc is the part of its circle on the bulge's side of the chord.
      if (cross(a, b, p) * a.bulge < 0) {
        xs.push(p.x);
        ys.push(p.y);
      }
    }
  }
  return {
    minX: toTicks(snap(Math.min(...xs)), 'down'),
    minY: toTicks(snap(Math.min(...ys)), 'down'),
    maxX: toTicks(snap(Math.max(...xs)), 'up'),
    maxY: toTicks(snap(Math.max(...ys)), 'up'),
  };
}
