import { ARC_TOLERANCE_TICKS, type Diagnostic } from '@openglazier/core/geometry';
import { TICKS_PER_INCH } from '@openglazier/core/units';
import { DXF_LIMITS, DxfReadError } from './errors.js';
import { num, numAt, str, type DxfFile, type RawEntity } from './groups.js';
import { flattenSpline, splineIsValid } from './spline.js';

export interface PathPoint {
  readonly x: number;
  readonly y: number;
  readonly bulge: number;
}

/** A WCS path in drawing units. `source` is the entity type and line, e.g. "LINE line 42". */
export interface Path {
  readonly layer: string;
  readonly source: string;
  readonly points: readonly PathPoint[];
  readonly closed: boolean;
  readonly circle?: { readonly cx: number; readonly cy: number; readonly r: number };
}

/** A diagnostic plus the layer it came from, so the importer can drop ignored layers' findings. */
export type EntityDiagnostic = Diagnostic & { readonly layer: string };

/** $INSUNITS → ticks per drawing unit (in, ft, mm, cm, m). */
export const INSUNITS_TICKS: ReadonlyMap<number, number> = new Map([
  [1, 8128],
  [2, 97536],
  [4, 320],
  [5, 3200],
  [6, 320_000],
]);

/** Counted and skipped: annotation, not glass. */
const SKIPPED = new Set(['POINT', 'TEXT', 'MTEXT', 'DIMENSION', 'HATCH', 'ATTRIB', 'ATTDEF']);
const NOT_FLAT =
  'is not flat (not in the XY plane); export it again from FlexiCAD with "Turn all elements to horizontal" and "Project elements to Z=0"';

/** x' = a·x + b·y + e, y' = c·x + d·y + f. */
type M = readonly [number, number, number, number, number, number];
const IDENTITY: M = [1, 0, 0, 1, 0, 0];
const apply = ([a, b, c, d, e, f]: M, x: number, y: number) => ({
  x: a * x + b * y + e,
  y: c * x + d * y + f,
});
/** `m` after `n`. */
const compose = (m: M, [a, b, c, d, e, f]: M): M => [
  m[0] * a + m[1] * c,
  m[0] * b + m[1] * d,
  m[2] * a + m[3] * c,
  m[2] * b + m[3] * d,
  m[0] * e + m[1] * f + m[4],
  m[2] * e + m[3] * f + m[5],
];
const det = (m: M) => m[0] * m[3] - m[1] * m[2];
/** Equal-length orthogonal columns: arcs stay circular. */
const similar = ([a, b, c, d]: M) => {
  const tol = 1e-9 * (a * a + b * b + c * c + d * d);
  return Math.abs(a * a + c * c - b * b - d * d) <= tol && Math.abs(a * b + c * d) <= tol;
};

/**
 * OCS → WCS for the entity's normal (210/220/230): (0,0,1) is identity and (0,0,−1) maps x → −x
 * (Proliner "Reverse Extrusion Direction"); any other normal is a tilted plane.
 */
function ocs(e: RawEntity): M | undefined {
  const [x, y, z] = [num(e, 210), num(e, 220), num(e, 230, 1)];
  const len = Math.sqrt(x * x + y * y + z * z);
  if (len === 0 || Math.abs(x / len) > 1e-9 || Math.abs(y / len) > 1e-9) return undefined;
  return z > 0 ? IDENTITY : [-1, 0, 0, 1, 0, 0];
}

const all = (e: RawEntity, code: number) =>
  e.groups.flatMap(([c], i) => (c === code ? [numAt(e, i)] : []));

/** Repeated 10/20/30 (or 11/21/31) groups as points; 42 is the bulge of the point just read. */
function vertices(e: RawEntity, xCode: number, withBulge: boolean) {
  const out: { x: number; y: number; z: number; bulge: number }[] = [];
  e.groups.forEach(([c], i) => {
    const last = out.at(-1);
    const v = () => numAt(e, i);
    if (c === xCode) out.push({ x: v(), y: 0, z: 0, bulge: 0 });
    else if (last && c === xCode + 10) last.y = v();
    else if (last && c === xCode + 20) last.z = v();
    else if (last && withBulge && c === 42) last.bulge = v();
  });
  return out;
}

interface Ctx {
  readonly m: M;
  /** Layer of the INSERT, which block entities on layer 0 take. */
  readonly layer0: string;
  readonly stack: readonly string[];
}

/**
 * Explodes INSERTs and turns LINE, ARC, CIRCLE, LWPOLYLINE, POLYLINE and SPLINE into WCS paths in
 * drawing units. Throws DxfReadError for caps and block recursion; everything else is a diagnostic.
 * `ticksPerUnit` sets the spline and flatness tolerances (1/64").
 */
export function toPaths(
  file: DxfFile,
  ticksPerUnit = INSUNITS_TICKS.get(file.insUnits ?? 0) ?? TICKS_PER_INCH,
) {
  const paths: Path[] = [];
  const diagnostics = new Map<string, EntityDiagnostic>();
  const counts = new Map<string, Map<string, number>>();
  let entityCount = 0;
  let vertexCount = 0;
  // Laser measures write noisy z; within 1/64" counts as flat.
  const zTolerance = ARC_TOLERANCE_TICKS / ticksPerUnit;
  const uneven = (zs: readonly number[]) => zs.some((z) => Math.abs(z - (zs[0] ?? z)) > zTolerance);

  const report = (
    layer: string,
    severity: Diagnostic['severity'],
    code: string,
    message: string,
    type = '',
  ) => {
    // One finding per layer and code, so a 3D drawing doesn't produce thousands.
    const key = `${layer}\u0000${code}\u0000${type}`;
    if (!diagnostics.has(key)) diagnostics.set(key, { severity, code, message, layer });
  };
  const at = (e: RawEntity) => `${e.type} at line ${String(e.line)}`;

  const add = (
    e: RawEntity,
    layer: string,
    m: M,
    pts: readonly { x: number; y: number; bulge: number }[],
    closed: boolean,
    circle?: { cx: number; cy: number; r: number },
  ) => {
    vertexCount += pts.length;
    if (vertexCount > DXF_LIMITS.vertices) {
      throw new DxfReadError(
        'DXF_TOO_BIG',
        `The file has more than ${String(DXF_LIMITS.vertices)} vertices.`,
      );
    }
    const flip = det(m) < 0 ? -1 : 1;
    // `+ 0` turns −0 into 0.
    const points = pts.map((p) => ({ ...apply(m, p.x, p.y), bulge: p.bulge * flip + 0 }));
    const source = `${e.type} line ${String(e.line)}`;
    if (!circle) return void paths.push({ layer, source, points, closed });
    const c = apply(m, circle.cx, circle.cy);
    paths.push({
      layer,
      source,
      points,
      closed,
      circle: { cx: c.x, cy: c.y, r: circle.r * Math.sqrt(Math.abs(det(m))) },
    });
  };

  const arcLike = (e: RawEntity, layer: string, m: M): boolean => {
    if (similar(m)) return true;
    report(
      layer,
      'error',
      'DXF_NONUNIFORM_SCALE',
      `${at(e)} on layer "${layer}" is in a block inserted with different x and y scales, which makes its arcs ellipses; it was not read.`,
    );
    return false;
  };

  const entity = (e: RawEntity, ctx: Ctx, vertexRecords: readonly RawEntity[]) => {
    const own = str(e, 8) || '0';
    const layer = own === '0' ? ctx.layer0 : own;
    // INSERTs count too, so nested blocks of nothing but INSERTs can't fan out forever.
    if (!SKIPPED.has(e.type) && ++entityCount > DXF_LIMITS.entities) {
      throw new DxfReadError(
        'DXF_TOO_BIG',
        `The file has more than ${String(DXF_LIMITS.entities)} entities.`,
      );
    }
    if (e.type === 'INSERT') {
      insert(e, ctx, layer);
      return;
    }
    const byType = counts.get(layer) ?? new Map<string, number>();
    counts.set(layer, byType);
    byType.set(e.type, (byType.get(e.type) ?? 0) + 1);
    if (SKIPPED.has(e.type)) return;
    const notFlat = () => {
      report(layer, 'error', 'DXF_NOT_FLAT', `${at(e)} on layer "${layer}" ${NOT_FLAT}.`);
    };
    const degenerate = () => {
      report(
        layer,
        'warning',
        'DXF_DEGENERATE_ENTITY',
        `${at(e)} on layer "${layer}" has no length or radius; skipped.`,
      );
    };
    const planar = e.type === 'LINE' || e.type === 'SPLINE' ? IDENTITY : ocs(e);
    if (!planar) {
      notFlat();
      return;
    }
    const m = compose(ctx.m, planar);

    switch (e.type) {
      case 'LINE': {
        if (uneven([num(e, 30), num(e, 31)])) {
          notFlat();
          return;
        }
        const pts = [
          { x: num(e, 10), y: num(e, 20), bulge: 0 },
          { x: num(e, 11), y: num(e, 21), bulge: 0 },
        ];
        add(e, layer, m, pts, false);
        return;
      }
      case 'CIRCLE':
      case 'ARC': {
        const [cx, cy, r] = [num(e, 10), num(e, 20), num(e, 40)];
        if (r <= 0) {
          degenerate();
          return;
        }
        if (!arcLike(e, layer, m)) return;
        if (e.type === 'CIRCLE') {
          const pts = [
            { x: cx + r, y: cy, bulge: 1 },
            { x: cx - r, y: cy, bulge: 1 },
          ];
          add(e, layer, m, pts, true, { cx, cy, r });
          return;
        }
        const [a0, a1] = [num(e, 50), num(e, 51)].map((d) => (d * Math.PI) / 180) as [
          number,
          number,
        ];
        const sweep = (((a1 - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (sweep === 0) {
          degenerate();
          return;
        }
        const pts = [
          { x: cx + r * Math.cos(a0), y: cy + r * Math.sin(a0), bulge: Math.tan(sweep / 4) },
          { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1), bulge: 0 },
        ];
        add(e, layer, m, pts, false);
        return;
      }
      case 'LWPOLYLINE': {
        add(e, layer, m, vertices(e, 10, true), (num(e, 70) & 1) === 1);
        return;
      }
      case 'POLYLINE': {
        const flags = num(e, 70);
        if (flags & (16 | 64)) {
          report(
            layer,
            'warning',
            'DXF_ENTITY_UNSUPPORTED',
            `${at(e)} on layer "${layer}" is a mesh; not read.`,
          );
          return;
        }
        const is3d = (flags & 8) === 8;
        // VERTEX flag 16 is a spline frame control point, not on the curve.
        const vs = vertexRecords
          .filter((v) => (num(v, 70) & 16) === 0)
          .flatMap((v) => vertices(v, 10, !is3d));
        if (is3d && uneven(vs.map((v) => v.z))) {
          notFlat();
          return;
        }
        add(e, layer, is3d ? ctx.m : m, vs, (flags & 1) === 1);
        return;
      }
      case 'SPLINE': {
        const control = vertices(e, 10, false);
        const s = {
          degree: num(e, 71),
          knots: all(e, 40),
          control,
          weights: all(e, 41),
          closed: (num(e, 70) & 1) === 1,
        };
        if (control.length === 0 || !splineIsValid(s)) {
          const why = control.length === 0 ? 'has fit points only' : 'has an invalid knot vector';
          report(
            layer,
            'error',
            'DXF_SPLINE_UNSUPPORTED',
            `${at(e)} on layer "${layer}" ${why}; explode it into lines and arcs before export.`,
          );
          return;
        }
        if (uneven(control.map((v) => v.z))) {
          notFlat();
          return;
        }
        const pts = flattenSpline(s, ARC_TOLERANCE_TICKS / ticksPerUnit);
        if (pts === 'TOO_COMPLEX') {
          throw new DxfReadError(
            'DXF_TOO_BIG',
            `${at(e)} needs more than ${String(DXF_LIMITS.splinePoints)} points; explode it before export.`,
          );
        }
        if (s.closed && pts.length > 1) pts.pop();
        report(
          layer,
          'warning',
          'DXF_SPLINE_APPROXIMATED',
          `Splines on layer "${layer}" were approximated within 1/64"; use spline explode on export for exact arcs.`,
        );
        add(
          e,
          layer,
          m,
          pts.map((p) => ({ ...p, bulge: 0 })),
          s.closed,
        );
        return;
      }
      default:
        report(
          layer,
          'warning',
          'DXF_ENTITY_UNSUPPORTED',
          `${e.type} entities on layer "${layer}" are not read.`,
          e.type,
        );
    }
  };

  const insert = (e: RawEntity, ctx: Ctx, layer: string) => {
    const name = str(e, 2);
    if (ctx.stack.includes(name)) {
      throw new DxfReadError('DXF_BLOCK_RECURSION', `Block "${name}" inserts itself (${at(e)}).`);
    }
    if (ctx.stack.length >= DXF_LIMITS.blockDepth) {
      throw new DxfReadError(
        'DXF_TOO_BIG',
        `Blocks are nested deeper than ${String(DXF_LIMITS.blockDepth)}.`,
      );
    }
    const block = file.blocks.get(name);
    if (!block) {
      report(
        layer,
        'warning',
        'DXF_BLOCK_MISSING',
        `${at(e)} inserts block "${name}", which is not in the file.`,
      );
      return;
    }
    if (num(e, 70, 1) > 1 || num(e, 71, 1) > 1) {
      report(
        layer,
        'warning',
        'DXF_ENTITY_UNSUPPORTED',
        `${at(e)} on layer "${layer}" is an array insert; not read.`,
      );
      return;
    }
    const planar = ocs(e);
    if (!planar) {
      report(layer, 'error', 'DXF_NOT_FLAT', `${at(e)} on layer "${layer}" ${NOT_FLAT}.`);
      return;
    }
    const [sx, sy, rot] = [num(e, 41, 1), num(e, 42, 1), (num(e, 50) * Math.PI) / 180];
    const [cos, sin] = [Math.cos(rot), Math.sin(rot)];
    const [a, b, c, d] = [cos * sx, -sin * sy, sin * sx, cos * sy];
    const { x: bx, y: by } = block.base;
    const local: M = [a, b, c, d, num(e, 10) - (a * bx + b * by), num(e, 20) - (c * bx + d * by)];
    walk(block.entities, {
      m: compose(compose(ctx.m, planar), local),
      layer0: layer,
      stack: [...ctx.stack, name],
    });
  };

  const walk = (list: readonly RawEntity[], ctx: Ctx) => {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || e.type === 'SEQEND' || e.type === 'VERTEX' || num(e, 67) === 1) continue;
      let j = i + 1;
      if (e.type === 'POLYLINE') while (list[j]?.type === 'VERTEX') j++;
      entity(e, ctx, list.slice(i + 1, j));
      i = j - 1;
    }
  };

  walk(file.entities, { m: IDENTITY, layer0: '0', stack: [] });
  return { paths, diagnostics: [...diagnostics.values()], counts };
}
