import { difference, intersect } from './clip.js';
import type { Diagnostic } from './diagnostic.js';
import { area } from './measure.js';
import type { Shape, Vec2, Vertex } from './types.js';

export const EDGEWORK_KINDS = [
  'none',
  'flat-polish',
  'pencil',
  'bevel',
  'seamed',
  'mitre',
] as const;
export type EdgeworkKind = (typeof EDGEWORK_KINDS)[number];

export type Feature =
  | {
      readonly kind: 'hole';
      readonly id: string;
      readonly center: Vec2;
      readonly diameterTicks: number;
    }
  | {
      readonly kind: 'notch';
      readonly id: string;
      readonly edge: number;
      readonly offsetTicks: number;
      readonly widthTicks: number;
      readonly depthTicks: number;
      readonly radiusTicks: number;
    }
  | {
      readonly kind: 'corner-clip';
      readonly id: string;
      readonly corner: number;
      readonly legTicks: number;
    }
  | {
      readonly kind: 'cutout';
      readonly id: string;
      readonly defId: string;
      readonly at: Vec2;
      readonly rotation: 0 | 90 | 180 | 270;
    };

/** Origin at its reference point. */
export interface CutoutDef {
  readonly id: string;
  readonly name: string;
  readonly shape: Shape;
}

/** How far a notch cutter reaches past its edge, so the cut is clean however the corners round. */
const NOTCH_OVERCUT_TICKS = 8128;
const FILLET_90_BULGE = Math.tan(Math.PI / 8);

type Cutter =
  | {
      readonly ok: true;
      readonly shape: Shape;
      readonly mustBeInside: boolean;
      /** Corner notches with the same key nest into a stair-step instead of overlapping. */
      readonly corner?: string;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

const fail = (code: string, message: string): Cutter => ({ ok: false, code, message });
const pt = (x: number, y: number, bulge = 0): Vertex => ({
  x: Math.round(x),
  y: Math.round(y),
  bulge,
});

function circle(c: Vec2, d: number): Shape {
  const left = c.x - Math.floor(d / 2);
  return { outer: { vertices: [pt(left, c.y, 1), pt(left + d, c.y, 1)] }, holes: [] };
}

function straightEdge(base: Shape, i: number): { a: Vertex; b: Vertex; len: number } | undefined {
  const v = base.outer.vertices;
  const a = v[i];
  const b = v[(i + 1) % v.length];
  if (!Number.isInteger(i) || !a || !b || a.bulge !== 0) return undefined;
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y) };
}

function notchCutter(base: Shape, f: Extract<Feature, { kind: 'notch' }>): Cutter {
  const e = straightEdge(base, f.edge);
  if (!e) return fail('FEATURE_INVALID', `Notch ${f.id}: edge ${f.edge} is not a straight edge`);
  const { offsetTicks: o, widthTicks: w, depthTicks: d, radiusTicks: r } = f;
  if (2 * r > w || r > d) {
    return fail('FEATURE_INVALID', `Notch ${f.id}: radius is too big for its width or depth`);
  }
  // A side flush with an end of the edge is open: it runs past the corner, with no fillet, so no
  // sliver of glass is left standing at the panel edge (a knee-wall notch, a nib).
  const openStart = o === 0;
  const openEnd = Math.abs(o + w - e.len) < 1;
  if (o < 0 || (o + w > e.len && !openEnd)) {
    return fail('FEATURE_OUTSIDE_PANEL', `Notch ${f.id} runs past the end of edge ${f.edge}`);
  }
  const ux = (e.b.x - e.a.x) / e.len;
  const uy = (e.b.y - e.a.y) / e.len;
  // (s, t) = s along the edge from its start, t inward (the interior is left of a CCW edge).
  const at = (s: number, t: number, bulge = 0) =>
    pt(e.a.x + ux * s - uy * t, e.a.y + uy * s + ux * t, bulge);
  const m = NOTCH_OVERCUT_TICKS;
  const reach = m + d; // past a corner, far enough for a neighbouring edge leaning up to 45°
  const start = openStart
    ? [at(o - reach, d)]
    : r === 0
      ? [at(o, d)]
      : [at(o + r, d, FILLET_90_BULGE), at(o, d - r)];
  const end = openEnd
    ? [at(o + w + reach, d)]
    : r === 0
      ? [at(o + w, d)]
      : [at(o + w, d - r, FILLET_90_BULGE), at(o + w - r, d)];
  const vertices = [
    at(openStart ? o - reach : o, -m),
    at(openEnd ? o + w + reach : o + w, -m),
    ...end,
    ...start,
  ];
  const corner =
    openStart !== openEnd ? `${String(f.edge)}:${openStart ? 'start' : 'end'}` : undefined;
  return {
    ok: true,
    shape: { outer: { vertices }, holes: [] },
    mustBeInside: false,
    ...(corner ? { corner } : {}),
  };
}

function clipCutter(base: Shape, f: Extract<Feature, { kind: 'corner-clip' }>): Cutter {
  const n = base.outer.vertices.length;
  const prev = straightEdge(base, (f.corner - 1 + n) % n);
  const next = straightEdge(base, f.corner);
  if (f.corner < 0 || f.corner >= n || !prev || !next) {
    return fail(
      'FEATURE_INVALID',
      `Corner clip ${f.id}: corner ${f.corner} is not between straight edges`,
    );
  }
  if (f.legTicks > prev.len || f.legTicks > next.len) {
    return fail('FEATURE_OUTSIDE_PANEL', `Corner clip ${f.id} is longer than its edges`);
  }
  const c = next.a;
  const toward = (p: Vec2, len: number) =>
    pt(c.x + ((p.x - c.x) * f.legTicks) / len, c.y + ((p.y - c.y) * f.legTicks) / len);
  const shape = {
    outer: { vertices: [c, toward(next.b, next.len), toward(prev.a, prev.len)] },
    holes: [],
  };
  return { ok: true, shape, mustBeInside: true };
}

/** The cutout's shape moved to `f.at` and turned by `f.rotation` (exact: 90° steps only). */
export function placeCutout(f: Extract<Feature, { kind: 'cutout' }>, def: CutoutDef): Shape {
  const [cos, sin] = ({ 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] } as const)[f.rotation];
  const place = ({ x, y, bulge }: Vertex): Vertex => ({
    x: f.at.x + x * cos - y * sin || 0,
    y: f.at.y + x * sin + y * cos || 0,
    bulge,
  });
  return {
    outer: { vertices: def.shape.outer.vertices.map(place) },
    holes: def.shape.holes.map((h) => ({ vertices: h.vertices.map(place) })),
  };
}

function cutoutCutter(
  f: Extract<Feature, { kind: 'cutout' }>,
  defs: ReadonlyMap<string, CutoutDef>,
): Cutter {
  const def = defs.get(f.defId);
  if (!def) return fail('CUTOUT_DEF_MISSING', `Cutout ${f.id}: no cutout named ${f.defId}`);
  return { ok: true, shape: placeCutout(f, def), mustBeInside: true };
}

function cutterFor(base: Shape, f: Feature, defs: ReadonlyMap<string, CutoutDef>): Cutter {
  switch (f.kind) {
    case 'hole':
      return { ok: true, shape: circle(f.center, f.diameterTicks), mustBeInside: true };
    case 'notch':
      return notchCutter(base, f);
    case 'corner-clip':
      return clipCutter(base, f);
    case 'cutout':
      return cutoutCutter(f, defs);
  }
}

const error = (code: string, message: string, featureIds: readonly string[]): Diagnostic => ({
  severity: 'error',
  code,
  message,
  target: { featureIds },
});

/**
 * Cuts each feature out of `base`. A feature that is invalid, missing or outside the panel is
 * skipped with an error; overlapping features are both cut, with a FEATURES_OVERLAP error.
 */
export function applyFeatures(
  base: Shape,
  features: readonly Feature[],
  defs: ReadonlyMap<string, CutoutDef>,
): { readonly shape: Shape; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const cuts: {
    readonly id: string;
    readonly inPanel: readonly Shape[];
    readonly corner: string | undefined;
  }[] = [];
  for (const f of features) {
    const c = cutterFor(base, f, defs);
    if (!c.ok) {
      diagnostics.push(error(c.code, c.message, [f.id]));
    } else if (c.mustBeInside && difference([c.shape], [base]).length > 0) {
      diagnostics.push(
        error('FEATURE_OUTSIDE_PANEL', `Feature ${f.id} is not inside the panel`, [f.id]),
      );
    } else {
      cuts.push({ id: f.id, inPanel: intersect([c.shape], [base]), corner: c.corner });
    }
  }
  cuts.forEach((a, i) => {
    for (const b of cuts.slice(i + 1)) {
      if (a.corner !== undefined && a.corner === b.corner) continue;
      if (intersect(a.inPanel, b.inPanel).some((s) => area(s) > 0)) {
        diagnostics.push(
          error('FEATURES_OVERLAP', `Features ${a.id} and ${b.id} overlap`, [a.id, b.id]),
        );
      }
    }
  });
  if (cuts.length === 0) return { shape: base, diagnostics };
  const pieces = difference(
    [base],
    cuts.flatMap((c) => c.inPanel),
  );
  const [shape] = pieces;
  if (pieces.length !== 1 || !shape) {
    diagnostics.push(
      error(
        'FEATURES_SPLIT_PANEL',
        'These features cut the panel apart',
        cuts.map((c) => c.id),
      ),
    );
    return { shape: base, diagnostics };
  }
  return { shape, diagnostics };
}
