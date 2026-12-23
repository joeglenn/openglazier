import { MAX_COORD_TICKS, type Diagnostic, type Ring } from '@openglazier/core/geometry';
import { formatMeasured, toTicks, type UnitSystem } from '@openglazier/core/units';
import type { Path } from './entities.js';

export interface Loop {
  readonly layer: string;
  readonly source: string;
  readonly ring: Ring;
}

export interface LoopOptions {
  readonly joinToleranceTicks: number;
  readonly extendCornersTicks: number;
  readonly units: UnitSystem;
}

interface Pt {
  x: number;
  y: number;
  bulge: number;
}

/** Past this many open ends, report one summary and skip corner extension (both are O(n²)). */
const MAX_OPEN_ENDS = 100;
/** flat-glass RingInput's bulge cap. */
const MAX_BULGE = 100;

const dist = (a: Pt, b: Pt) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);

/** The path walked backwards: each segment keeps its arc, so bulges move one back and flip. */
const reversed = (pts: readonly Pt[]): Pt[] =>
  pts.map((_, j) => {
    const v = pts[pts.length - 1 - j] ?? { x: 0, y: 0, bulge: 0 };
    const before = pts[pts.length - 2 - j];
    return { x: v.x, y: v.y, bulge: before ? -before.bulge || 0 : 0 };
  });

/**
 * Paths (drawing units) → closed loops in ticks. Closed paths are loops; open paths' ends within
 * `joinToleranceTicks` are joined at the first end's point; with `extendCornersTicks`, two dangling
 * straight ends whose lines meet within that distance of both move to the intersection. Everything
 * else is a diagnostic: DXF_OPEN_LOOP, DXF_BRANCHING, DXF_CORNER_EXTENDED, DXF_TOO_LARGE.
 */
export function buildLoops(paths: readonly Path[], ticksPerUnit: number, opts: LoopOptions) {
  const diagnostics: Diagnostic[] = [];
  const loops: Loop[] = [];
  const open: { pts: Pt[]; path: Path }[] = [];
  const len = (ticks: number) => formatMeasured(Math.round(ticks), 16, opts.units);
  const fmt = (p: Pt) => `${len(p.x)}, ${len(p.y)}`;

  for (const path of paths) {
    const pts: Pt[] = [];
    for (const p of path.points) {
      const [x, y] = [p.x * ticksPerUnit, p.y * ticksPerUnit];
      if (!(Math.abs(x) <= MAX_COORD_TICKS && Math.abs(y) <= MAX_COORD_TICKS)) break;
      pts.push({ x: toTicks(x, 'nearest'), y: toTicks(y, 'nearest'), bulge: p.bulge });
    }
    // |bulge| > 100 is an arc within 1.2° of a full circle; past ~1e154 its centre overflows to NaN.
    const wild = path.points.some((p) => Math.abs(p.bulge) > MAX_BULGE);
    if (pts.length < path.points.length || wild) {
      const why = wild
        ? 'has an arc of almost a full circle'
        : 'lies more than 100 ft from the origin';
      diagnostics.push({
        severity: 'error',
        code: 'DXF_TOO_LARGE',
        message: `${path.source} on layer "${path.layer}" ${why}.`,
      });
    } else if (path.closed) {
      loops.push({ layer: path.layer, source: path.source, ring: { vertices: pts } });
    } else if (pts.length >= 2) {
      open.push({ pts, path });
    }
  }

  // End i is open[i >> 1]'s start (i even) or end (i odd).
  const end = (i: number): Pt => {
    const pts = open[i >> 1]?.pts ?? [];
    return (i & 1 ? pts.at(-1) : pts[0]) ?? { x: 0, y: 0, bulge: 0 };
  };
  const tol = opts.joinToleranceTicks;
  const parent = Array.from({ length: 2 * open.length }, (_, i) => i);
  const root = (i: number): number => {
    let r = i;
    for (;;) {
      const p = parent[r] ?? r;
      if (p === r) return r;
      const grand = parent[p] ?? p;
      parent[r] = grand; // path halving keeps later lookups short
      r = grand;
    }
  };
  /** Appends to a Map of lists without copying (crowded cells must stay linear). */
  const push = <K>(m: Map<K, number[]>, k: K, v: number) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  const grid = new Map<string, number[]>();
  for (let i = 0; i < parent.length; i++) {
    const p = end(i);
    const [cx, cy] = [Math.floor(p.x / tol), Math.floor(p.y / tol)];
    let found = 0;
    // Two matches already make a branch, so stop there: a pile of ends on one spot stays linear.
    for (let dx = -1; dx <= 1 && found < 2; dx++) {
      for (let dy = -1; dy <= 1 && found < 2; dy++) {
        for (const j of grid.get(`${String(cx + dx)},${String(cy + dy)}`) ?? []) {
          if (dist(p, end(j)) > tol) continue;
          parent[root(j)] = root(i);
          if (++found === 2) break;
        }
      }
    }
    push(grid, `${String(cx)},${String(cy)}`, i);
  }
  const clusters = new Map<number, number[]>();
  for (let i = 0; i < parent.length; i++) push(clusters, root(i), i);

  const partner = new Map<number, number>();
  const link = (a: number, b: number, at: Pt) => {
    for (const i of [a, b]) Object.assign(end(i), { x: at.x, y: at.y });
    partner.set(a, b);
    partner.set(b, a);
  };
  let dangling: number[] = [];
  for (const ends of clusters.values()) {
    const [a, b] = ends;
    if (a === undefined) continue;
    if (ends.length === 1) dangling.push(a);
    else if (ends.length === 2 && b !== undefined) link(a, b, end(a));
    else {
      diagnostics.push({
        severity: 'error',
        code: 'DXF_BRANCHING',
        message: `${String(ends.length)} lines meet at ${fmt(end(a))} on layer "${open[a >> 1]?.path.layer ?? ''}"; an outline can only join two.`,
      });
    }
  }

  if (opts.extendCornersTicks > 0 && dangling.length <= MAX_OPEN_ENDS) {
    /** The end's point and the direction of its last segment, when that segment is straight. */
    const ray = (i: number) => {
      const pts = open[i >> 1]?.pts ?? [];
      const [e, a, bulge] =
        i & 1 ? [pts.at(-1), pts.at(-2), pts.at(-2)?.bulge] : [pts[0], pts[1], pts[0]?.bulge];
      return e && a && bulge === 0 ? { e, dx: e.x - a.x, dy: e.y - a.y } : undefined;
    };
    const candidates: { a: number; b: number; at: Pt; cost: number }[] = [];
    dangling.forEach((a, k) => {
      const r = ray(a);
      for (const b of dangling.slice(k + 1)) {
        const s = ray(b);
        const den = r && s ? r.dx * s.dy - r.dy * s.dx : 0;
        if (!r || !s || den === 0) continue;
        const t = ((s.e.x - r.e.x) * s.dy - (s.e.y - r.e.y) * s.dx) / den;
        const at = { x: Math.round(r.e.x + t * r.dx), y: Math.round(r.e.y + t * r.dy), bulge: 0 };
        const cost = Math.max(dist(r.e, at), dist(s.e, at));
        if (cost <= opts.extendCornersTicks) candidates.push({ a, b, at, cost });
      }
    });
    const used = new Set<number>();
    for (const { a, b, at } of candidates.sort((p, q) => p.cost - q.cost)) {
      if (used.has(a) || used.has(b)) continue;
      used.add(a).add(b);
      const moved = [dist(end(a), at), dist(end(b), at)].map((d) => len(d));
      diagnostics.push({
        severity: 'warning',
        code: 'DXF_CORNER_EXTENDED',
        message: `Corner at ${fmt(at)}: two edges that didn't meet were extended by ${moved.join(' and ')}.`,
      });
      link(a, b, at);
    }
    dangling = dangling.filter((i) => !used.has(i));
  }

  if (dangling.length > MAX_OPEN_ENDS) {
    diagnostics.push({
      severity: 'error',
      code: 'DXF_OPEN_LOOP',
      message: `${String(dangling.length)} line ends join nothing; the first is at ${fmt(end(dangling[0] ?? 0))}.`,
    });
  } else {
    for (const i of dangling) {
      const p = end(i);
      let near = Infinity;
      for (let j = 0; j < parent.length; j++) if (j !== i) near = Math.min(near, dist(p, end(j)));
      const nearest = Number.isFinite(near)
        ? `the nearest other end is ${len(near)} away`
        : 'there is no other end';
      diagnostics.push({
        severity: 'error',
        code: 'DXF_OPEN_LOOP',
        message: `The outline on layer "${open[i >> 1]?.path.layer ?? ''}" is open at ${fmt(p)}; ${nearest}.`,
      });
    }
  }

  const visited = new Set<number>();
  for (let start = 0; start < open.length; start++) {
    if (visited.has(start)) continue;
    const vertices: Pt[] = [];
    let [cur, forward, closed] = [start, true, false];
    for (;;) {
      visited.add(cur);
      const pts = open[cur]?.pts ?? [];
      const walked = forward ? pts : reversed(pts);
      for (const v of walked.slice(0, -1)) vertices.push(v);
      const next = partner.get(2 * cur + (forward ? 1 : 0));
      if (next === 2 * start) closed = true;
      if (next === undefined || closed || visited.has(next >> 1)) break;
      [cur, forward] = [next >> 1, (next & 1) === 0];
    }
    const first = open[start]?.path;
    if (closed && first)
      loops.push({ layer: first.layer, source: first.source, ring: { vertices } });
  }
  return { loops, diagnostics };
}
