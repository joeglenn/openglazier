import type { ImportedPiece } from '@openglazier/core/design-modules';
import {
  MAX_COORD_TICKS,
  bbox,
  difference,
  normalise,
  pointInRing,
  ringArea,
  union,
  type BBox,
  type Diagnostic,
  type Ring,
} from '@openglazier/core/geometry';
import { formatMeasured, toTicks, type UnitSystem } from '@openglazier/core/units';
import type { Loop } from './loops.js';
import type { LayerRole } from './profile.js';

/** flat-glass RingInput's vertex cap; core's bbox also spreads vertices into Math.min. */
const MAX_RING_VERTICES = 5000;
/** Nesting is O(n²) in outlines; far past the 50-piece cap. */
const MAX_OUTLINES = 500;
const MAX_PIECES = 50;

interface Item {
  readonly role: Exclude<LayerRole, 'ignore'>;
  readonly loop: Loop;
  readonly ring: Ring;
  readonly area: number;
  readonly box: BBox;
  readonly circle: ImportedPiece['holes'][number] | undefined;
}

/** A 2-vertex loop whose two arcs are half circles (a CIRCLE, or a polyline drawn as one). */
function circleOf({ vertices: [a, b, ...rest] }: Ring): Item['circle'] {
  if (
    !a ||
    !b ||
    rest.length > 0 ||
    Math.abs(Math.abs(a.bulge) - 1) > 1e-9 ||
    a.bulge !== b.bulge
  ) {
    return undefined;
  }
  const center = { x: toTicks((a.x + b.x) / 2, 'nearest'), y: toTicks((a.y + b.y) / 2, 'nearest') };
  return {
    center,
    diameterTicks: toTicks(Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2), 'nearest'),
  };
}

/** `a` holds `b`: bigger, and b's first vertex is strictly inside (the box test is the cheap part). */
const holds = (a: Item, b: Item) => {
  const v = b.ring.vertices[0] ?? { x: 0, y: 0 };
  const { minX, minY, maxX, maxY } = a.box;
  return (
    a.area > b.area &&
    v.x > minX &&
    v.x < maxX &&
    v.y > minY &&
    v.y < maxY &&
    pointInRing(v, a.ring) === 'inside'
  );
};

/**
 * Loops (ticks) → pieces by containment. An outline-role loop inside an even number of outlines is a
 * piece (2+ deep: DXF_ISLAND); inside an odd number it is a cut-out, or a drilled hole if it's a
 * circle. Cut-out- and hole-role loops go to the smallest piece around them. Pieces are re-origined
 * to (0,0) and sorted by their place in the drawing.
 */
export function nestPieces(
  loops: readonly { readonly role: Item['role']; readonly loop: Loop }[],
  opts: { readonly minHoleDiameterTicks: number; readonly units: UnitSystem },
) {
  const diagnostics: Diagnostic[] = [];
  const fail = (code: string, message: string) => {
    diagnostics.push({ severity: 'error', code, message });
  };
  const at = (loop: Loop) => `${loop.source} on layer "${loop.layer}"`;

  const items: Item[] = [];
  for (const { role, loop } of loops) {
    const ring = normalise({ outer: loop.ring, holes: [] }).outer;
    if (ring.vertices.length < 2) continue;
    if (ring.vertices.length > MAX_RING_VERTICES) {
      fail(
        'DXF_TOO_MANY_VERTICES',
        `${at(loop)} has more than ${String(MAX_RING_VERTICES)} vertices.`,
      );
      continue;
    }
    const circle = circleOf(ring);
    if (circle && role !== 'cutouts' && circle.diameterTicks < opts.minHoleDiameterTicks) {
      diagnostics.push({
        severity: 'info',
        code: 'DXF_TINY_CIRCLE_IGNORED',
        message: `${at(loop)} is a ${formatMeasured(circle.diameterTicks, 16, opts.units)} circle, too small to be a hole (a measured point?); ignored.`,
      });
      continue;
    }
    const box = bbox({ outer: ring, holes: [] });
    // Before any containment test: tessellating a 100 ft+ arc (a huge bulge) would never end.
    if (box.maxX - box.minX > MAX_COORD_TICKS || box.maxY - box.minY > MAX_COORD_TICKS) {
      fail('DXF_TOO_LARGE', `${at(loop)} is more than 100 ft across.`);
      continue;
    }
    items.push({ role, loop, ring, area: Math.abs(ringArea(ring)), box, circle });
  }

  const outlines = items.filter((i) => i.role === 'outline');
  if (outlines.length > MAX_OUTLINES) {
    fail(
      'DXF_TOO_MANY_PIECES',
      `The file has ${String(outlines.length)} closed outlines; at most ${String(MAX_PIECES)} pieces are read.`,
    );
    return { pieces: [], diagnostics };
  }
  const depth = new Map(outlines.map((o) => [o, outlines.filter((p) => holds(p, o)).length]));
  const pieces = outlines.filter((o) => (depth.get(o) ?? 0) % 2 === 0);
  if (pieces.length > MAX_PIECES) {
    fail(
      'DXF_TOO_MANY_PIECES',
      `The file has ${String(pieces.length)} pieces; at most ${String(MAX_PIECES)} are read.`,
    );
    return { pieces: [], diagnostics };
  }
  const parts = new Map(
    pieces.map((p) => [
      p,
      { cutouts: [] as Ring[], holes: [] as ImportedPiece['holes'][number][] },
    ]),
  );
  for (const p of pieces) {
    if ((depth.get(p) ?? 0) >= 2) {
      diagnostics.push({
        severity: 'warning',
        code: 'DXF_ISLAND',
        message: `${at(p.loop)} sits inside a cut-out of another piece; it is read as a piece of its own.`,
      });
    }
  }

  for (const item of items) {
    if (parts.has(item)) continue;
    const container = pieces.filter((p) => holds(p, item)).sort((a, b) => a.area - b.area)[0];
    const hole = item.role === 'cutouts' ? undefined : item.circle;
    const into = container && parts.get(container);
    if (!container || !into) {
      diagnostics.push({
        severity: 'warning',
        code: hole ? 'DXF_HOLE_OUTSIDE_PANEL' : 'DXF_CUTOUT_OUTSIDE_PANEL',
        message: `${at(item.loop)} is not inside any piece; dropped.`,
      });
    } else if (hole) {
      into.holes.push(hole);
    } else if (
      difference([{ outer: item.ring, holes: [] }], [{ outer: container.ring, holes: [] }]).length >
      0
    ) {
      fail('DXF_CUTOUT_CROSSES_EDGE', `${at(item.loop)} crosses the edge of the piece around it.`);
    } else {
      into.cutouts.push(item.ring);
    }
  }

  if (pieces.length === 0)
    fail('DXF_NO_OUTLINE', 'The file has no closed outline on an outline layer.');
  const out: ImportedPiece[] = [];
  for (const p of [...pieces].sort((a, b) => a.box.minX - b.box.minX || a.box.minY - b.box.minY)) {
    const { minX, minY } = p.box;
    if (union([{ outer: p.ring, holes: [] }], []).length !== 1) {
      fail('DXF_SELF_INTERSECTING', `${at(p.loop)} crosses itself.`);
    }
    const move = (r: Ring): Ring => ({
      vertices: r.vertices.map((v) => ({ x: v.x - minX, y: v.y - minY, bulge: v.bulge })),
    });
    const { cutouts = [], holes = [] } = parts.get(p) ?? {};
    const shape = normalise({ outer: move(p.ring), holes: cutouts.map(move) });
    out.push({
      outer: shape.outer,
      cutouts: shape.holes,
      holes: holes.map((h) => ({ ...h, center: { x: h.center.x - minX, y: h.center.y - minY } })),
    });
  }
  return { pieces: out, diagnostics };
}
