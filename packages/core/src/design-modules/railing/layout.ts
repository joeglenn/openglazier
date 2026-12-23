import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import { validate } from '../../design-engine/validation.js';
import type { Vec2 } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import { along, headingOf, type Heading } from '../shower/scene.js';
import type { RailingInput, RailingRun } from './schema.js';

/** `corner`: another run with a turn; `joint`: another run straight on; `gate`: a gate run. */
export type JunctionEnd = 'wall' | 'free' | 'corner' | 'joint' | 'gate';

export interface RunSlot {
  readonly runId: string;
  readonly kind: 'panels' | 'gate';
  readonly start: Vec2;
  readonly end: Vec2;
  /** Plan heading, from the shower's snapped headingOf. */
  readonly heading: Heading;
  readonly lengthTicks: number;
  readonly startElevTicks: number;
  /** Rise over this run: 0 when level, negative going down. */
  readonly riseTicks: number;
  /** `along` = the glass's start edge from the run start. */
  readonly panels: readonly {
    readonly id: string;
    readonly along: number;
    readonly widthTicks: number;
  }[];
  readonly ends: readonly [JunctionEnd, JunctionEnd];
}

/** The rule-param namespace of each system. */
export const SYSTEM_KEY = {
  'base-shoe': 'baseShoe',
  standoff: 'standoff',
  spigot: 'spigot',
  'post-clamp': 'post',
} as const;

const runLength = (r: RailingRun) => (r.kind === 'gate' ? r.opening : r.length);

/** `toTicks(L × rise / going, 'down')` on the magnitude, signed by the rake's direction. */
export function riseOver(lengthTicks: number, r: RailingRun | undefined): number {
  if (r?.kind !== 'panels' || !r.rake) return 0;
  const rise = toTicks((lengthTicks * r.rake.riseTicks) / r.rake.goingTicks, 'down');
  return r.rake.direction === 'up' ? rise : -rise;
}

function measureDiagnostics(input: RailingInput, rules: RuleSet): readonly Diagnostic[] {
  const all = [
    { id: 'height', label: 'Guard height', ...input.height },
    ...input.runs.map((r) =>
      r.kind === 'gate'
        ? { id: `${r.id}.opening`, label: `Gate ${r.id} opening`, ...r.opening }
        : { id: `${r.id}.length`, label: `Run ${r.id} length`, ...r.length },
    ),
  ];
  return validate([], {
    rules,
    requiredMeasures: all.map((x) => x.id),
    measures: all.filter((x) => x.valueTicks > 0),
  });
}

/**
 * Lays the runs out in plan from (0, 0) along +x, turning by each run's `turnDeg`, and splits each
 * panels run into equal panels no wider than the system's max. Only the panel share divides
 * (rounded down, never oversize); every gap is an exact subtraction. A gate owns its hinge and
 * latch gaps, so its neighbours end at the junction; with posts, a post stands at every end that
 * is not a wall (wholly on the panels side at a gate) and between panels.
 */
export function layoutRuns(
  input: RailingInput,
  rules: RuleSet,
): { readonly runs: readonly RunSlot[]; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `railing.${key}`, diagnostics);
  const sys = SYSTEM_KEY[input.system];
  const posts = input.system === 'post-clamp';
  const [wallGap, cornerGap, maxPanel] = [
    p('wallGapTicks'),
    p('cornerGapTicks'),
    p(`${sys}.maxPanelTicks`),
  ];
  const [postW, postGap] = posts ? [p('post.widthTicks'), p('post.gapTicks')] : [0, 0];
  const joint = posts ? postW + 2 * postGap : p(`${sys}.jointGapTicks`);
  const gates = input.runs.some((r) => r.kind === 'gate');
  const [hingeGap, latchGap] = gates ? [p('gate.hingeGapTicks'), p('gate.latchGapTicks')] : [0, 0];

  const runs = input.runs;
  const endOf = (i: number, side: 0 | 1): JunctionEnd => {
    const self = runs[i];
    const other = runs[side === 0 ? i - 1 : i + 1];
    if (!self || !other) return input.ends[side === 0 ? 'start' : 'end'];
    if (other.kind === 'gate') return 'gate';
    return (side === 0 ? other : self).turnDeg === 0 ? 'joint' : 'corner';
  };
  const half = toTicks(postW / 2, 'up') + postGap;
  const gapAt = (e: JunctionEnd) =>
    e === 'wall'
      ? wallGap
      : e === 'gate'
        ? posts
          ? postW + postGap
          : 0
        : posts
          ? half
          : e === 'free'
            ? 0
            : cornerGap;
  const tooShort = (id: string) => {
    diagnostics.push({
      severity: 'error',
      code: 'RUN_TOO_SHORT',
      message: `Run ${id} is too short for its end gaps; it has no glass`,
    });
  };

  const out: RunSlot[] = [];
  let start: Vec2 = { x: 0, y: 0 };
  let elev = 0;
  let deg = 0;
  runs.forEach((r, i) => {
    const heading = headingOf(deg);
    const L = runLength(r).valueTicks;
    const ends = [endOf(i, 0), endOf(i, 1)] as const;
    const panels: RunSlot['panels'][number][] = [];
    if (r.kind === 'gate') {
      const w = L - hingeGap - latchGap;
      if (w > 0)
        panels.push({ id: r.id, along: r.hinge === 'start' ? hingeGap : latchGap, widthTicks: w });
      else tooShort(r.id);
    } else {
      const [g0, g1] = [gapAt(ends[0]), gapAt(ends[1])];
      const avail = L - g0 - g1;
      if (avail > 0) {
        const n = maxPanel > 0 ? Math.ceil((avail + joint) / (maxPanel + joint)) : 1;
        const w = toTicks((avail - (n - 1) * joint) / n, 'down');
        for (let k = 0; k < n; k++) {
          panels.push({
            id: `${r.id}-${String(k + 1)}`,
            along: g0 + k * (w + joint),
            widthTicks: w,
          });
        }
      } else tooShort(r.id);
    }
    const end = along(start, heading, L);
    const rise = riseOver(L, r);
    out.push({
      runId: r.id,
      kind: r.kind,
      start,
      end,
      heading,
      lengthTicks: L,
      startElevTicks: elev,
      riseTicks: rise,
      panels,
      ends,
    });
    start = end;
    elev += rise;
    deg += r.turnDeg;
  });
  diagnostics.push(...measureDiagnostics(input, rules));
  return { runs: out, diagnostics };
}
