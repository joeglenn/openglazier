import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { BomLine, HardwareSpec, SceneFitting, SolveContext } from '../../design-engine/spi.js';
import type { Panel } from '../../design-engine/validation.js';
import { applyFeatures, type Feature } from '../../geometry/features.js';
import type { Vec2 } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { doorWeightGrams } from '../../design-engine/weight.js';
import { paramTicks, placementFor, ruleMissing } from './rules.js';
import type { FittingOverride } from './schema.js';
import type { Topology } from './topology.js';

type Role = HardwareSpec['role'];

/** One-click hardware: role → SKU (spec D12). */
export interface HardwareStyle {
  readonly id: string;
  readonly name: string;
  readonly byRole: Readonly<Partial<Record<Role, string>>>;
}

type Edge = 'left' | 'right' | 'bottom' | 'top';
const ROTATION = { left: 0, right: 180, bottom: 90, top: 270 } as const;
/** cos, sin of ROTATION: the unit vector in off each edge. */
const INWARD = { left: [1, 0], right: [-1, 0], bottom: [0, 1], top: [0, -1] } as const;
/** The outline edge each side is: [bl, br, tr, tl] runs bottom 0, right 1, top 2, left 3. */
const EDGE_INDEX = { bottom: 0, right: 1, top: 2, left: 3 } as const;
const inches = (t: number) => `${(t / 8128).toFixed(3)}"`;

/** Edge end points of the [bottom-left, bottom-right, top-right, top-left] outline. */
function ends(p: Panel, edge: Edge): readonly [Vec2, Vec2] {
  const [bl, br, tr, tl] = p.shape.outer.vertices;
  const o = { x: 0, y: 0 };
  if (edge === 'left') return [bl ?? o, tl ?? o];
  if (edge === 'right') return [br ?? o, tr ?? o];
  if (edge === 'top') return [tl ?? o, tr ?? o];
  return [bl ?? o, br ?? o];
}

/**
 * The longest stretch of an outline edge that the panel's notches leave standing, in the edge's own
 * direction; null when the notches cut the whole edge away.
 */
function standing(p: Panel, edge: Edge): readonly [Vec2, Vec2] | null {
  const [a, b] = ends(p, edge);
  const notches = p.features.filter((f) => f.kind === 'notch');
  if (notches.length === 0) return [a, b];
  const cut = applyFeatures(p.shape, notches, new Map()).shape.outer.vertices;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const along = (v: Vec2) => ((v.x - a.x) * dx + (v.y - a.y) * dy) / (len * len);
  // Within a tick of the edge line and between its ends.
  const on = (v: Vec2) =>
    Math.abs((v.x - a.x) * dy - (v.y - a.y) * dx) / len <= 1 &&
    along(v) > -1 / len &&
    along(v) < 1 + 1 / len;
  let best: [number, number] | null = null;
  for (const [i, v] of cut.entries()) {
    const w = cut[(i + 1) % cut.length];
    if (!w || !on(v) || !on(w)) continue;
    const s: [number, number] = [Math.min(along(v), along(w)), Math.max(along(v), along(w))];
    if (!best || s[1] - s[0] > best[1] - best[0]) best = s;
  }
  if (!best) return null;
  const [s0, s1] = best;
  const at = (s: number): Vec2 => ({ x: a.x + dx * s, y: a.y + dy * s });
  return [at(s0), at(s1)];
}

/**
 * Fittings along an edge: `start` in from its bottom (left) end and `end` from its top (right) end,
 * measured up a side edge or across the bottom, or one midway. Points snap to ticks so the result
 * stays integer.
 */
function positions(
  edge: Edge,
  [a, b]: readonly [Vec2, Vec2],
  n: number,
  start: number,
  end: number,
): Vec2[] {
  const span = edge === 'bottom' || edge === 'top' ? b.x - a.x : b.y - a.y;
  const at = (s: number): Vec2 => ({
    x: toTicks(a.x + ((b.x - a.x) * s) / span, 'nearest'),
    y: toTicks(a.y + ((b.y - a.y) * s) / span, 'nearest'),
  });
  if (n === 1) return [at((start + span - end) / 2)];
  return Array.from({ length: n }, (_, i) => at(start + (i * (span - start - end)) / (n - 1)));
}

type Notch = Extract<Feature, { kind: 'notch' }>;

/** A `w` × `depth` notch centred on each point, on the outline edge `edge`. */
function notchesAt(
  p: Panel,
  edge: Edge,
  points: readonly Vec2[],
  ids: readonly string[],
  size: NonNullable<FittingOverride['notch']>,
  radiusTicks: number,
): Notch[] {
  const i = EDGE_INDEX[edge];
  const from = p.shape.outer.vertices[i] ?? { x: 0, y: 0 };
  return points.map((at, k) => ({
    kind: 'notch',
    id: ids[k] ?? '',
    edge: i,
    offsetTicks: toTicks(Math.hypot(at.x - from.x, at.y - from.y) - size.widthTicks / 2, 'nearest'),
    widthTicks: size.widthTicks,
    depthTicks: size.depthTicks,
    radiusTicks,
  }));
}

/** Glass left between each notch and the edge's ends, and between neighbours, below `min`. */
function tooClose(p: Panel, edge: Edge, notches: readonly Notch[], min: number): string[] {
  const v = p.shape.outer.vertices;
  const i = EDGE_INDEX[edge];
  const [a, b] = [v[i], v[(i + 1) % v.length]];
  const len = a && b ? toTicks(Math.hypot(b.x - a.x, b.y - a.y), 'nearest') : 0;
  const sorted = [...notches].sort((x, y) => x.offsetTicks - y.offsetTicks);
  return sorted.flatMap((n, k) => {
    const before = n.offsetTicks - (k === 0 ? 0 : (sorted[k - 1]?.offsetTicks ?? 0) + n.widthTicks);
    const after = k === sorted.length - 1 ? len - n.offsetTicks - n.widthTicks : Infinity;
    return Math.min(before, after) < min ? [n.id] : [];
  });
}

/**
 * Hinges and a pull on each door (with the mating fabrication on the glass it hinges off), clamps on
 * each fixed panel's curb, wall and glass-to-glass edges (a glass joint is clamped once, on its
 * right-hand panel), and a side pivot each side of an operable transom. `ratings` feeds
 * ValidationContext.hingeRatingGrams: the capacity row the hinge count was picked from, else n × the
 * single-hinge rating.
 */
export function placeHardware(
  panels: readonly Panel[],
  topo: Topology,
  style: HardwareStyle,
  ctx: SolveContext,
  overrides: readonly FittingOverride[] = [],
): {
  readonly bom: readonly BomLine[];
  readonly panels: readonly Panel[];
  readonly ratings: ReadonlyMap<string, number | undefined>;
  /** panelId → where each fitting sits, for the 3D scene. */
  readonly fittings: ReadonlyMap<string, readonly SceneFitting[]>;
  readonly diagnostics: readonly Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const ratings = new Map<string, number | undefined>();
  const qty = new Map<string, BomLine>();
  const resolved = new Map<Role, HardwareSpec | undefined>();
  const error = (code: string, message: string) => {
    diagnostics.push({ severity: 'error', code, message });
  };

  const specFor = (role: Role): HardwareSpec | undefined => {
    if (resolved.has(role)) return resolved.get(role);
    const sku = style.byRole[role];
    const spec = sku === undefined ? undefined : ctx.catalog.hardware.get(sku);
    if (sku === undefined)
      error('STYLE_MISSING_ROLE', `Hardware style ${style.name} has no ${role}`);
    else if (!spec) error('HARDWARE_UNKNOWN', `${sku} is not in the hardware catalogue`);
    else if (spec.role !== role)
      error('HARDWARE_ROLE_MISMATCH', `${sku} is a ${spec.role}, not a ${role}`);
    const ok = spec?.role === role ? spec : undefined;
    resolved.set(role, ok);
    return ok;
  };

  const cutouts = new Map<string, Feature[]>();
  const fittings = new Map<string, SceneFitting[]>();
  const used = new Set<FittingOverride>();
  const add = (panelId: string, features: readonly Feature[]) => {
    cutouts.set(panelId, [...(cutouts.get(panelId) ?? []), ...features]);
  };
  const outOfRange = new Set<string>();
  const checkGlass = (p: Panel, spec: HardwareSpec) => {
    const range = spec.glassTicks;
    const t = p.glass.thicknessTicks;
    if (!range || (t >= range.min && t <= range.max) || outOfRange.has(spec.sku)) return;
    outOfRange.add(spec.sku);
    diagnostics.push({
      severity: 'error',
      code: 'HARDWARE_GLASS_RANGE',
      message: `${spec.sku} takes ${inches(range.min)} to ${inches(range.max)} glass, not ${inches(t)}`,
      target: { panelId: p.id },
    });
  };
  /** A cutout and holes at each point, in the cutout frame of `edge` (x in from it). */
  const fabricate = (
    p: Panel,
    edge: Edge,
    points: readonly Vec2[],
    ids: readonly string[],
    defId: string | undefined,
    holes: HardwareSpec['holes'] = [],
  ) => {
    const r = ROTATION[edge];
    const [cos, sin] = INWARD[edge];
    add(
      p.id,
      points.flatMap((at, i): Feature[] => [
        ...(defId === undefined
          ? []
          : [{ kind: 'cutout' as const, id: ids[i] ?? '', defId, at, rotation: r }]),
        ...holes.map((h, k) => ({
          kind: 'hole' as const,
          id: `${ids[i] ?? ''}-hole-${String(k + 1)}`,
          center: {
            x: at.x + h.xTicks * cos - h.yTicks * sin,
            y: at.y + h.xTicks * sin + h.yTicks * cos,
          },
          diameterTicks: h.diameterTicks,
        })),
      ]),
    );
  };
  /**
   * Fits `role` along an edge; returns where. Hinges are set in from the curb, not the glass bottom,
   * so a door and the glass it hinges off line up. `count` overrides the band's; `fromCurb` puts one
   * fitting that high, `inset` moves them in off the edge.
   */
  const fit = (
    p: Panel,
    role: 'hinge' | 'clamp' | 'handle' | 'pivot',
    edge: Edge,
    opts: { count?: number | undefined; fromCurb?: number; inset?: number } = {},
  ): readonly Vec2[] => {
    const spec = specFor(role);
    const rule = placementFor(ctx.rules, role);
    if (!rule) {
      ruleMissing(diagnostics, `${role} placement rule`);
      return [];
    }
    const seg = standing(p, edge);
    if (!seg || !spec) return [];
    const [a, b] = seg;
    const length = edge === 'bottom' || edge === 'top' ? b.x - a.x : b.y - a.y;
    const band = rule.bands.find((x) => length <= x.upToTicks) ?? rule.bands.at(-1);
    const n = opts.count ?? band?.count ?? 0;
    checkGlass(p, spec);
    const key = `${p.id}|${spec.sku}`;
    qty.set(key, { sku: spec.sku, panelId: p.id, qty: (qty.get(key)?.qty ?? 0) + n });
    const o = overrides.find((x) => x.panelId === p.id && x.role === role);
    if (o) used.add(o);
    const offset = band?.edgeOffsetTicks ?? rule.edgeOffsetTicks;
    const curb = role === 'hinge' && (edge === 'left' || edge === 'right') ? a.y : 0;
    const single =
      opts.fromCurb === undefined ? undefined : Math.min(length, Math.max(0, opts.fromCurb - a.y));
    let start = single ?? o?.fromBottomTicks ?? offset - curb;
    let end = single === undefined ? (o?.fromTopTicks ?? offset) : length - single;
    if (n > 1 && start + end >= length) {
      error(
        'FITTING_OFFSET_TOO_LARGE',
        `The ${role}s on panel ${p.id} sit ${inches(start)} and ${inches(end)} from the ends of a ${inches(length)} edge; the rule positions are used`,
      );
      start = offset - curb;
      end = offset;
    }
    const [dx, dy] = INWARD[edge];
    const inset = opts.inset ?? 0;
    const points = positions(edge, seg, n, start, end).map((v) => ({
      x: v.x + dx * inset,
      y: v.y + dy * inset,
    }));
    // A pivot clamp draws as a clamp.
    const shown = role === 'pivot' ? 'clamp' : role;
    fittings.set(p.id, [
      ...(fittings.get(p.id) ?? []),
      ...points.map((at) => ({ role: shown, at })),
    ]);
    const prior = (cutouts.get(p.id) ?? []).filter((f) => f.id.startsWith(`${role}-`)).length;
    const ids = points.map((_, i) => `${role}-${String(prior + i + 1)}`);
    const notch = o?.notch ?? spec.notch;
    if (notch) {
      const radius = paramTicks(ctx.rules, 'shower.notchRadiusTicks', diagnostics);
      const notches = notchesAt(p, edge, points, ids, notch, radius);
      const v = ctx.rules.validation;
      const min = Math.max(v.holeEdgeMinTicks, v.holeEdgeThicknessFactor * p.glass.thicknessTicks);
      const close = tooClose(p, edge, notches, min);
      if (close.length) {
        diagnostics.push({
          severity: 'error',
          code: 'NOTCH_TOO_CLOSE_TO_EDGE',
          message: `Notches ${close.join(', ')} on panel ${p.id} leave less than ${inches(min)} of glass to a corner or the next notch`,
          target: { panelId: p.id, featureIds: close },
        });
      }
      add(p.id, notches);
    }
    // The owner's notch replaces the item's own cutout there.
    fabricate(p, edge, points, ids, o?.notch ? undefined : spec.cutoutDefId, spec.holes);
    return points;
  };

  /** The fewest hinges (never over 3) whose capacity carries the door's weight and width. */
  const capacityFor = (p: Panel): { count: number; grams: number } | undefined => {
    const spec = specFor('hinge');
    if (!spec?.capacities) return undefined;
    const t = p.glass.thicknessTicks;
    const rows = spec.capacities.filter((c) => c.glassTicks === undefined || c.glassTicks === t);
    const grams = doorWeightGrams(p, ctx.rules.validation.densityMgPerCm3);
    const width = p.cutSize.widthTicks;
    const [best] = rows
      .filter((c) => grams <= BigInt(c.maxGrams) && width <= c.maxWidthTicks)
      .toSorted((x, y) => x.count - y.count);
    if (best) return { count: best.count, grams: best.maxGrams };
    diagnostics.push({
      severity: 'error',
      code: 'HINGE_CAPACITY_EXCEEDED',
      message: rows.length
        ? `Door ${p.id} (${String(grams)} g, ${inches(width)} wide) is more than any count of ${spec.sku} carries`
        : `${spec.sku} has no capacity for ${inches(t)} glass`,
      target: { panelId: p.id },
    });
    return undefined;
  };

  /** The glass a door hinges off gets the item's mating cutout and holes opposite each hinge. */
  const mate = (door: Panel, side: 'left' | 'right', hinges: readonly Vec2[]) => {
    const spec = specFor('hinge');
    const j = topo.junctions.find(
      (x) => x.kind === 'hinge-glass' && (side === 'left' ? x.rightId : x.leftId) === door.id,
    );
    const glass = panels.find((x) => x.id === (side === 'left' ? j?.leftId : j?.rightId));
    if (!spec || !glass || hinges.length === 0) return;
    const edge = side === 'left' ? 'right' : 'left';
    const [a, b] = ends(glass, edge);
    const at = hinges.map((h) => ({
      x: toTicks(a.x + ((b.x - a.x) * (h.y - a.y)) / (b.y - a.y || 1), 'nearest'),
      y: h.y,
    }));
    checkGlass(glass, spec);
    fabricate(
      glass,
      edge,
      at,
      at.map((_, i) => `hinge-mate-${String(i + 1)}`),
      spec.panelCutoutDefId ?? spec.cutoutDefId,
      spec.panelHoles ?? spec.holes,
    );
  };

  for (const p of panels) {
    const element = topo.elements.find((e) => e.id === p.id);
    if (element?.kind === 'door') {
      const capacity = capacityFor(p);
      const hinges = fit(p, 'hinge', element.hingeSide, { count: capacity?.count });
      const each = specFor('hinge')?.ratingGrams;
      ratings.set(p.id, capacity?.grams ?? (each === undefined ? undefined : hinges.length * each));
      fit(p, 'handle', element.hingeSide === 'left' ? 'right' : 'left', {
        count: 1,
        fromCurb: paramTicks(ctx.rules, 'shower.handleHeightTicks', diagnostics),
        inset: paramTicks(ctx.rules, 'shower.handleInsetTicks', diagnostics),
      });
      mate(p, element.hingeSide, hinges);
    } else if (element?.kind === 'fixed' || element?.kind === 'return') {
      const left = topo.junctions.find((j) => j.rightId === p.id)?.kind;
      const right = topo.junctions.find((j) => j.leftId === p.id)?.kind;
      fit(p, 'clamp', 'bottom');
      if (left === 'wall-glass' || left?.startsWith('glass-glass')) fit(p, 'clamp', 'left');
      if (right === 'wall-glass') fit(p, 'clamp', 'right');
    }
    if (element?.kind === 'transom' && element.operable) {
      fit(p, 'pivot', 'left');
      fit(p, 'pivot', 'right');
      const { transomMaxWidthTicks: w, transomMaxHeightTicks: h } = ctx.rules.validation;
      if (
        (w !== undefined && p.cutSize.widthTicks > w) ||
        (h !== undefined && p.cutSize.heightTicks > h)
      ) {
        diagnostics.push({
          severity: 'error',
          code: 'TRANSOM_TOO_LARGE',
          message: `Transom ${p.id} is larger than a pivoting transom may be (${inches(w ?? 0)} × ${inches(h ?? 0)})`,
          target: { panelId: p.id },
        });
      }
    }
    // shortcut: no fittings for sliders or fixed transoms here (sliders.ts adds the track); add per job type.
  }

  for (const o of overrides) {
    if (used.has(o)) continue;
    const known = panels.some((p) => p.id === o.panelId);
    diagnostics.push({
      severity: known ? 'warning' : 'error',
      code: known ? 'FITTING_OVERRIDE_UNUSED' : 'FITTING_PANEL_UNKNOWN',
      message: known
        ? `Panel ${o.panelId} has no ${o.role}s, so its ${o.role} positions are not used`
        : `The ${o.role} positions are for panel ${o.panelId}, which is not in this shower`,
    });
  }

  const out = panels.map((p) => {
    const added = cutouts.get(p.id);
    if (!added) return p;
    const ids = new Set(added.map((f) => f.id));
    const features = [...p.features, ...added];
    for (const d of applyFeatures(p.shape, features, ctx.catalog.cutouts).diagnostics) {
      if (d.target?.featureIds?.some((id) => ids.has(id))) {
        diagnostics.push({ ...d, target: { panelId: p.id, ...d.target } });
      }
    }
    return { ...p, features };
  });
  return { bom: [...qty.values()], panels: out, ratings, fittings, diagnostics };
}
