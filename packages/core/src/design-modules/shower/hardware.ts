import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { BomLine, HardwareSpec, SceneFitting, SolveContext } from '../../design-engine/spi.js';
import type { Panel } from '../../design-engine/validation.js';
import { applyFeatures, type Feature } from '../../geometry/features.js';
import type { Vec2 } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { ruleMissing } from './rules.js';
import type { Topology } from './topology.js';

type Role = HardwareSpec['role'];

/** One-click hardware: role → SKU (spec D12). */
export interface HardwareStyle {
  readonly id: string;
  readonly name: string;
  readonly byRole: Readonly<Partial<Record<Role, string>>>;
}

type Edge = 'left' | 'right' | 'bottom';
const ROTATION = { left: 0, right: 180, bottom: 90 } as const;

/** Edge end points of the [bottom-left, bottom-right, top-right, top-left] outline. */
function ends(p: Panel, edge: Edge): readonly [Vec2, Vec2] {
  const [bl, br, tr, tl] = p.shape.outer.vertices;
  const o = { x: 0, y: 0 };
  if (edge === 'left') return [bl ?? o, tl ?? o];
  if (edge === 'right') return [br ?? o, tr ?? o];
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
 * Fittings along an edge: `offset` in from each end (measured up a side edge, across the bottom), or
 * one in the middle. Points snap to ticks so the result stays integer.
 */
function positions(edge: Edge, [a, b]: readonly [Vec2, Vec2], n: number, offset: number): Vec2[] {
  const span = edge === 'bottom' ? b.x - a.x : b.y - a.y;
  const at = (s: number): Vec2 => ({
    x: toTicks(a.x + ((b.x - a.x) * s) / span, 'nearest'),
    y: toTicks(a.y + ((b.y - a.y) * s) / span, 'nearest'),
  });
  if (n === 1) return [at(span / 2)];
  return Array.from({ length: n }, (_, i) => at(offset + (i * (span - 2 * offset)) / (n - 1)));
}

/**
 * Hinges and a pull on each door, clamps on each fixed panel's curb, wall and glass-to-glass edges
 * (a glass joint is clamped once, on its right-hand panel). `ratings` feeds
 * ValidationContext.hingeRatingGrams: n hinges are rated n × the single-hinge rating.
 */
export function placeHardware(
  panels: readonly Panel[],
  topo: Topology,
  style: HardwareStyle,
  ctx: SolveContext,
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
  /** Fits `role` along an edge; returns how many. */
  const fit = (p: Panel, role: 'hinge' | 'clamp' | 'handle', edge: Edge): number => {
    const spec = specFor(role);
    const rule = ctx.rules.placements.find((r) => r.role === role);
    if (!rule) return ruleMissing(diagnostics, `${role} placement rule`);
    const seg = standing(p, edge);
    if (!seg) return 0;
    const [a, b] = seg;
    const length = edge === 'bottom' ? b.x - a.x : b.y - a.y;
    const n =
      (rule.bands.find((band) => length <= band.upToTicks) ?? rule.bands.at(-1))?.count ?? 0;
    if (!spec) return n;
    const key = `${p.id}|${spec.sku}`;
    qty.set(key, { sku: spec.sku, panelId: p.id, qty: (qty.get(key)?.qty ?? 0) + n });
    const points = positions(edge, seg, n, rule.edgeOffsetTicks);
    fittings.set(p.id, [...(fittings.get(p.id) ?? []), ...points.map((at) => ({ role, at }))]);
    const { cutoutDefId } = spec;
    if (cutoutDefId !== undefined) {
      const list = cutouts.get(p.id) ?? [];
      const prior = list.filter((f) => f.id.startsWith(`${role}-`)).length;
      points.forEach((at, i) => {
        list.push({
          kind: 'cutout',
          id: `${role}-${String(prior + i + 1)}`,
          defId: cutoutDefId,
          at,
          rotation: ROTATION[edge],
        });
      });
      cutouts.set(p.id, list);
    }
    return n;
  };

  for (const p of panels) {
    const element = topo.elements.find((e) => e.id === p.id);
    if (element?.kind === 'door') {
      const n = fit(p, 'hinge', element.hingeSide);
      const rating = specFor('hinge')?.ratingGrams;
      ratings.set(p.id, rating === undefined ? undefined : n * rating);
      fit(p, 'handle', element.hingeSide === 'left' ? 'right' : 'left');
    } else if (element?.kind === 'fixed' || element?.kind === 'return') {
      const left = topo.junctions.find((j) => j.rightId === p.id)?.kind;
      const right = topo.junctions.find((j) => j.leftId === p.id)?.kind;
      fit(p, 'clamp', 'bottom');
      if (left === 'wall-glass' || left?.startsWith('glass-glass')) fit(p, 'clamp', 'left');
      if (right === 'wall-glass') fit(p, 'clamp', 'right');
    }
    // shortcut: no fittings for sliders and transoms here (sliders.ts adds the track); add per job type.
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
