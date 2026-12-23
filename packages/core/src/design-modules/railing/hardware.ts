import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { BomLine, SceneFitting, SceneGraph } from '../../design-engine/spi.js';
import { applyFeatures, type Feature } from '../../geometry/features.js';
import type { Vec2 } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import { along } from '../shower/scene.js';
import type { RunSlot } from './layout.js';
import { elevAt, glassHeights, rakeOf, type PlacedPanel } from './panels.js';
import type { RailingInput } from './schema.js';

type Rails = NonNullable<SceneGraph['rails']>;
type Rake = ReturnType<typeof rakeOf>;

/** SYNTHETIC: pool hinges 6" in from the gate glass's top and bottom. TODO(real-data). */
const HINGE_INSET_TICKS = 48768;

const sameRake = (a: Rake, b: Rake) =>
  a && b
    ? a.direction === b.direction && a.riseTicks * b.goingTicks === b.riseTicks * a.goingTicks
    : a === b;

/**
 * Fixings per system, caps and shoes cut per run with their mitres, posts, and pool gate hinges
 * and latches, all SYNTHETIC generic SKUs (TODO(real-data): the owner's railing lines). Only
 * standoffs drill the glass; spigots, clamps and pool hardware clamp on
 * (`shortcut: clamp-on pool hardware, add holes when the owner's hinge needs them`).
 * `ratings` (gate id → its hinge pair) feeds validate()'s hingeRatingGrams.
 */
export function fitHardware(
  input: RailingInput,
  runs: readonly RunSlot[],
  panels: readonly PlacedPanel[],
  rules: RuleSet,
): {
  readonly panels: readonly PlacedPanel[];
  readonly bom: readonly BomLine[];
  readonly ratings: ReadonlyMap<string, number>;
  readonly fittings: ReadonlyMap<string, readonly SceneFitting[]>;
  readonly rails: Rails;
  readonly diagnostics: readonly Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `railing.${key}`, diagnostics);
  const { height: gh, capDrop } = glassHeights(input, rules, diagnostics);
  const H = input.height.valueTicks;
  const posts = input.system === 'post-clamp';
  const bom: BomLine[] = [];
  const ratings = new Map<string, number>();
  const fittings = new Map<string, SceneFitting[]>();
  const rails: Rails[number][] = [];
  const buy = (sku: string, qty: number, extra: Omit<BomLine, 'sku' | 'qty'> = {}) => {
    if (qty > 0) bom.push({ sku, qty, ...extra });
  };
  const show = (panelId: string, role: SceneFitting['role'], at: Vec2) => {
    fittings.set(panelId, [...(fittings.get(panelId) ?? []), { role, at }]);
  };
  /** The bottom edge's height at x (a rake's bottom edge climbs or falls). */
  const bottomAt = (pp: PlacedPanel, x: number) => {
    const [a, b] = pp.shape.outer.vertices;
    const [y0, y1] = [a?.y ?? 0, b?.y ?? 0];
    return y0 + toTicks((x * (y1 - y0)) / pp.cutSize.widthTicks, 'nearest');
  };

  const out = panels.map((pp) => {
    if (pp.role === 'door') return pp;
    const w = pp.cutSize.widthTicks;
    const at = (x: number, y: number) => ({ x, y: y + bottomAt(pp, x) });
    const features: Feature[] = [];
    if (input.system === 'base-shoe') {
      if (input.glazing === 'dry') {
        const spacing = Math.max(p('baseShoe.shimSpacingTicks'), 1);
        buy('GENERIC-SHOE-DRY-SHIMS', Math.ceil(w / spacing), { panelId: pp.id });
      }
    } else if (input.system === 'standoff') {
      const [edge, row1, row2, d] = [
        p('standoff.edgeTicks'),
        p('standoff.row1Ticks'),
        p('standoff.row2Ticks'),
        p('standoff.holeTicks'),
      ];
      for (const [x, y] of [
        [edge, row1],
        [edge, row2],
        [w - edge, row1],
        [w - edge, row2],
      ] as const) {
        const center = at(x, y);
        features.push({
          kind: 'hole',
          id: `h${String(features.length + 1)}`,
          center,
          diameterTicks: d,
        });
        show(pp.id, 'standoff', center);
      }
      buy('GENERIC-STANDOFF', 4, { panelId: pp.id });
    } else if (input.system === 'spigot') {
      const s = toTicks(w / 4, 'down');
      show(pp.id, 'spigot', at(s, 0));
      show(pp.id, 'spigot', at(w - s, 0));
      buy('GENERIC-SPIGOT', 2, { panelId: pp.id });
    } else {
      const y = toTicks(gh / 4, 'down');
      for (const x of [0, w]) for (const yy of [y, gh - y]) show(pp.id, 'clamp', at(x, yy));
      buy('GENERIC-RAIL-CLAMP', 4, { panelId: pp.id });
    }
    if (!features.length) return pp;
    for (const d of applyFeatures(pp.shape, features, new Map()).diagnostics) {
      diagnostics.push({ ...d, target: { panelId: pp.id, ...d.target } });
    }
    return { ...pp, features };
  });

  const wallGap = p('wallGapTicks');
  const [postW, postGap] = posts ? [p('post.widthTicks'), p('post.gapTicks')] : [0, 0];
  const halfPost = toTicks(postW / 2, 'up');
  let shoeTotal = 0;
  let postCount = 0;
  const elev = (run: RunSlot, s: number) => run.startElevTicks + elevAt(input, run.runId, s);

  runs.forEach((run, i) => {
    if (run.kind === 'gate' || !run.panels.length) return;
    const [e0, e1] = run.ends;
    const [w0, w1] = [e0 === 'wall' ? wallGap : 0, e1 === 'wall' ? wallGap : 0];
    const L = run.lengthTicks;
    const Lc = L - w0 - w1;
    const rake = rakeOf(input, run.runId);
    const riseC = rake ? toTicks((Lc * rake.riseTicks) / rake.goingTicks, 'down') : 0;
    const len = rake ? toTicks(Math.sqrt(Lc * Lc + riseC * riseC), 'down') : Lc;
    const turnBefore = e0 === 'corner' ? (input.runs[i - 1]?.turnDeg ?? 0) : 0;
    const turnAfter = e1 === 'corner' ? (input.runs[i]?.turnDeg ?? 0) : 0;
    const cut = {
      mark: run.runId,
      mitreDeciDeg: [Math.abs(turnBefore) * 5, Math.abs(turnAfter) * 5] as const,
    };
    const ends = [e0, e1];
    const free = ends.filter((e) => e === 'free' || e === 'gate').length;
    const piece = (role: 'cap' | 'shoe', base: number): Rails[number] => ({
      role,
      from: along(run.start, run.heading, w0),
      to: along(run.start, run.heading, L - w1),
      heightTicks: elev(run, w0) + base,
      ...(rake ? { toHeightTicks: elev(run, L - w1) + base } : {}),
    });
    if (input.cap !== 'none') {
      const sku = input.cap === 'square-cap' ? 'GENERIC-CAP-SQUARE' : 'GENERIC-HANDRAIL-ROUND';
      buy(sku, 1, { lengthTicks: len, cut });
      buy('GENERIC-CAP-WALL-BRACKET', ends.filter((e) => e === 'wall').length);
      buy('GENERIC-CAP-END', free);
      if (e1 === 'joint' && !sameRake(rake, rakeOf(input, runs[i + 1]?.runId ?? ''))) {
        buy('GENERIC-CAP-RAKE-CONNECTOR', 1);
      }
      rails.push(piece('cap', H - capDrop));
    }
    if (input.system === 'base-shoe') {
      buy('GENERIC-BASE-SHOE', 1, { lengthTicks: len, cut });
      buy('GENERIC-SHOE-END-CAP', free);
      shoeTotal += len;
      rails.push(piece('shoe', 0));
    }
    if (posts) {
      const at: number[] = [];
      if (e0 === 'free') at.push(0);
      if (e0 === 'gate') at.push(halfPost);
      for (const s of run.panels.slice(0, -1)) at.push(s.along + s.widthTicks + postGap + halfPost);
      if (e1 === 'gate') at.push(L - halfPost);
      else if (e1 !== 'wall') at.push(L); // a corner or joint post is the next run's start post too
      for (const s of at) {
        const pt = along(run.start, run.heading, s);
        rails.push({
          role: 'post',
          from: pt,
          to: pt,
          heightTicks: elev(run, s),
          toHeightTicks: elev(run, s) + H,
        });
      }
      postCount += at.length;
    }
  });
  buy('GENERIC-POST', postCount, { lengthTicks: H });
  if (input.system === 'base-shoe' && input.glazing === 'wet') {
    buy('GENERIC-GLAZING-CEMENT', Math.ceil(shoeTotal / Math.max(p('baseShoe.cementPerTicks'), 1)));
  }

  /** What a gate's side hangs on: a wall (or a post), the neighbour's glass, or nothing. */
  const support = (i: number, side: 0 | 1): 'wall' | 'glass' | undefined => {
    const e = runs[i]?.ends[side];
    if (e === 'wall') return 'wall';
    if (e !== 'corner' && e !== 'joint') return undefined;
    return runs[side === 0 ? i - 1 : i + 1]?.panels.length ? (posts ? 'wall' : 'glass') : undefined;
  };
  input.runs.forEach((g, i) => {
    const pp = out.find((x) => x.id === g.id);
    if (g.kind !== 'gate' || !pp) return;
    const w = pp.cutSize.widthTicks;
    const [hingeSide, hx] = g.hinge === 'start' ? ([0, 0] as const) : ([1, w] as const);
    const error = (code: string, message: string) => {
      diagnostics.push({ severity: 'error', code, message, target: { panelId: g.id } });
    };
    const hangs = support(i, hingeSide);
    if (hangs) {
      buy(hangs === 'glass' ? 'GENERIC-POOL-HINGE-G2G' : 'GENERIC-POOL-HINGE-W2G', 2, {
        panelId: g.id,
      });
      ratings.set(g.id, p('gate.hingePairRatingGrams'));
      show(g.id, 'hinge', { x: hx, y: HINGE_INSET_TICKS });
      show(g.id, 'hinge', { x: hx, y: gh - HINGE_INSET_TICKS });
    } else {
      error(
        'GATE_HINGE_UNSUPPORTED',
        `Gate ${g.id} has nothing to hang on; put a wall, post or glass on its hinge side`,
      );
    }
    if (support(i, hingeSide === 0 ? 1 : 0)) {
      buy('GENERIC-POOL-LATCH', 1, { panelId: g.id });
      show(g.id, 'handle', { x: w - hx, y: gh - p('gate.latchDropTicks') });
    } else {
      error(
        'GATE_LATCH_UNSUPPORTED',
        `Gate ${g.id} has nothing to latch to; put a wall, post or glass on its latch side`,
      );
    }
  });
  return { panels: out, bom, ratings, fittings, rails, diagnostics };
}
