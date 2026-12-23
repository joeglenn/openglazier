import type { PlanView, SceneFitting, SceneGraph } from '../../design-engine/spi.js';
import { bbox } from '../../geometry/measure.js';
import type { Vec2 } from '../../geometry/types.js';
import { TICKS_PER_INCH, toTicks } from '../../units/length.js';
import type { ShapedPanel } from './out-of-square.js';
import { runOf, type Topology } from './topology.js';

// shortcut: Math.cos/sin may differ by an ulp between JS engines; snapping to 2^-20 keeps the
// resultHash equal in every browser (exact at multiples of 90°). Revisit if a hash ever differs.
const snap = (v: number) => Math.round(v * 2 ** 20) / 2 ** 20;

export interface Heading {
  readonly cos: number;
  readonly sin: number;
}
interface Placed extends Heading {
  /** Where the panel's local x = 0 sits in plan. */
  readonly origin: Vec2;
}

export const headingOf = (deg: number): Heading => {
  const a = (deg * Math.PI) / 180;
  return { cos: snap(Math.cos(a)), sin: snap(Math.sin(a)) };
};
export const along = (o: Vec2, h: Heading, d: number): Vec2 => ({
  x: toTicks(o.x + d * h.cos, 'nearest'),
  y: toTicks(o.y + d * h.sin, 'nearest'),
});

/**
 * Plan positions. Plan x runs left to right facing the shower and y runs back into it. The front
 * run lies along x from its left end; returns chain off either end, the walk turning toward the
 * back by 180° − the return's angle at each junction with a return (topology's choice of return).
 */
function layout(panels: readonly ShapedPanel[], topo: Topology): Map<string, Placed> {
  const run = runOf(topo.elements);
  const byId = new Map(panels.map((p) => [p.id, p]));
  const out = new Map<string, Placed>();
  const flat = headingOf(0);
  const first = run.findIndex((e) => e.kind !== 'return');
  const turn = (i: number) => {
    const [l, r] = [run[i - 1], run[i]];
    const ret = r?.kind === 'return' ? r : l?.kind === 'return' ? l : undefined;
    return ret ? 180 - ret.angleDeg : 0;
  };
  const span = (p: ShapedPanel) => 2 * p.xTicks + p.widthTicks; // its run, gaps both ends

  let frontEnd = 0;
  let slider = 0;
  for (const e of run) {
    const p = byId.get(e.id);
    if (!p || e.kind === 'return') continue;
    const back = e.kind === 'slider' ? TICKS_PER_INCH * slider++ : 0; // bypass panels on 2 tracks
    out.set(e.id, { origin: { x: p.xTicks, y: back }, ...flat });
    frontEnd = Math.max(frontEnd, p.xTicks + p.widthTicks);
  }

  let cursor: Vec2 = { x: frontEnd, y: 0 };
  let deg = first === -1 ? -turn(0) : 0; // no front run: the first return lies along x
  for (let i = first + 1; i < run.length; i++) {
    deg += turn(i);
    const p = byId.get(run[i]?.id ?? '');
    if (run[i]?.kind !== 'return' || !p) continue;
    const h = headingOf(deg);
    out.set(p.id, { origin: along(cursor, h, p.xTicks), ...h });
    cursor = along(cursor, h, span(p));
  }

  cursor = { x: 0, y: 0 };
  deg = 0;
  for (let i = first - 1; i >= 0; i--) {
    deg -= turn(i + 1);
    const p = byId.get(run[i]?.id ?? '');
    if (!p) continue;
    const h = headingOf(deg);
    const start = along(cursor, h, -span(p));
    out.set(p.id, { origin: along(start, h, p.xTicks), ...h });
    cursor = start;
  }
  return out;
}

/**
 * The 3D scene (a transform per panel in inches, a hinge axis per door, fittings and rails) and
 * the plan view (a segment per panel, in ticks).
 */
export function showerScene(
  panels: readonly ShapedPanel[],
  topo: Topology,
  fittings: ReadonlyMap<string, readonly SceneFitting[]>,
  rails: readonly { readonly role: 'header' | 'track'; readonly lengthTicks: number }[],
): { readonly scene: SceneGraph; readonly plan: PlanView } {
  const placed = layout(panels, topo);
  const front = panels.filter((p) => placed.get(p.id)?.sin === 0 && p.role !== 'return');
  const top = Math.max(0, ...front.map((p) => bbox(p.shape).maxY));
  const left = Math.min(...front.map((p) => p.xTicks), Infinity);
  const minX = left === Infinity ? 0 : left;

  const scenePanels: SceneGraph['panels'][number][] = [];
  const segments: PlanView['segments'][number][] = [];
  for (const p of panels) {
    const element = topo.elements.find((e) => e.id === p.id);
    const transom = element?.kind === 'transom';
    const at = transom ? { origin: { x: p.xTicks, y: 0 }, ...headingOf(0) } : placed.get(p.id);
    if (!at) continue;
    const { origin, cos: c, sin: s } = at;
    // A stacked transom's slot top is flush with the run's; a full-width one sits on top of it.
    const y = transom
      ? (element.overId === undefined ? top : top - element.height.valueTicks) + p.yTicks
      : 0;
    const v = p.shape.outer.vertices;
    const hung = element?.kind === 'transom' && element.operable === true;
    const mid = (m: Vec2 | undefined, n: Vec2 | undefined) =>
      m && n
        ? { x: toTicks((m.x + n.x) / 2, 'nearest'), y: toTicks((m.y + n.y) / 2, 'nearest') }
        : m;
    const [a, b] = hung
      ? [mid(v[0], v[3]), mid(v[1], v[2])]
      : element?.kind === 'door' && element.hingeSide === 'right'
        ? [v[1], v[2]]
        : [v[0], v[3]];
    // Out, toward the room: a door about its side, a pivoting transom's bottom tipping out.
    const swingDeg = hung
      ? -30
      : element?.kind === 'door' && element.hingeSide === 'right'
        ? 90
        : -90;
    const hinge =
      (element?.kind === 'door' || hung) && a && b
        ? {
            axis: [
              { x: a.x, y: a.y },
              { x: b.x, y: b.y },
            ] as const,
            swingDeg,
          }
        : undefined;
    const fitted = fittings.get(p.id);
    scenePanels.push({
      panelId: p.id,
      // prettier-ignore
      transform: [
        c, 0, -s, 0,
        0, 1, 0, 0,
        s, 0, c, 0,
        origin.x / TICKS_PER_INCH, y / TICKS_PER_INCH, -origin.y / TICKS_PER_INCH, 1,
      ],
      ...(hinge ? { hinge } : {}),
      ...(fitted?.length ? { fittings: fitted } : {}),
    });
    segments.push({ panelId: p.id, from: origin, to: along(origin, at, p.widthTicks) });
  }
  return {
    scene: {
      panels: scenePanels,
      ...(rails.length
        ? {
            rails: rails.map((r) => ({
              role: r.role,
              from: { x: minX, y: 0 },
              to: { x: minX + r.lengthTicks, y: 0 },
              heightTicks: top,
            })),
          }
        : {}),
    },
    plan: { segments },
  };
}
