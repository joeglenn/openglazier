import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import { rect } from '../../geometry/ring.js';
import type { Shape } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from './rules.js';
import type { ShowerInput } from './schema.js';
import { glassHeight, openingWidth, type SizedPanel } from './size-panels.js';
import { measuresOf, runOf } from './topology.js';

export interface ShapedPanel extends SizedPanel {
  /** Edge 0 is the bottom and edge 2 the top; y = 0 is the lowest curb point under the run. */
  readonly shape: Shape;
}

interface Lean {
  readonly id: string;
  readonly wall: 'left' | 'right';
  readonly extraTop: number;
  readonly extraBottom: number;
}

/** The wall-side fixed panel that follows an out-of-square wall, if the bow is over tolerance. */
function leanOf(
  input: ShowerInput,
  panels: readonly SizedPanel[],
  rules: RuleSet,
  diagnostics: Diagnostic[],
): Lean | undefined {
  const min = openingWidth(input);
  const { widthTop, widthMid, widthBottom } = input.opening;
  const given = [widthTop, widthMid, widthBottom].flatMap((w) => (w ? [w.valueTicks] : []));
  const tolerance = paramTicks(rules, 'shower.outOfSquareToleranceTicks', diagnostics);
  if (min === undefined || Math.max(...given) - min <= tolerance) return undefined;
  const run = runOf(input.elements);
  const ends = [
    { e: run[0], wall: 'left' as const },
    { e: run.at(-1), wall: 'right' as const },
  ];
  const end = ends.find(({ e }) => e?.kind === 'fixed' && panels.some((p) => p.id === e.id));
  if (!end?.e) {
    diagnostics.push({
      severity: 'warning',
      code: 'OUT_OF_SQUARE_NO_FIXED_PANEL',
      message:
        'The opening is out of square but no fixed panel meets a wall; the glass is cut straight to the narrowest width, so the wall gap will vary',
    });
    return undefined;
  }
  let extraTop = (widthTop?.valueTicks ?? min) - min;
  let extraBottom = (widthBottom?.valueTicks ?? min) - min;
  // A straight wall edge must not run past the mid measure either.
  const over = widthMid ? (extraTop + extraBottom) / 2 - (widthMid.valueTicks - min) : 0;
  if (over > 0) {
    extraTop -= toTicks(over, 'up');
    extraBottom -= toTicks(over, 'up');
  }
  return { id: end.e.id, wall: end.wall, extraTop, extraBottom };
}

/** How far the curb under x sits above its lowest point, rounded up so the glass only gets shorter. */
function curbRise(input: ShowerInput): (x: number) => number {
  const { heightLeft: l, heightRight: r } = input.opening;
  const span = openingWidth(input);
  if (!l || !r || l.valueTicks === r.valueTicks || !span) return () => 0;
  const hl = l.valueTicks;
  const hr = r.valueTicks;
  const max = Math.max(hl, hr);
  // The height at x is hl + (hr − hl)·x / span; the rise is max − that, clamped where it extrapolates.
  return (x) => Math.max(0, toTicks(((max - hl) * span - (hr - hl) * x) / span, 'up'));
}

/**
 * Straight cut vs shaped panel, and top-line levelling (spec D15). Only the wall-side fixed panel
 * changes shape: a door must swing true, so it stays a rectangle clear of the highest curb under it.
 */
export function fitToOpening(
  input: ShowerInput,
  panels: readonly SizedPanel[],
  rules: RuleSet,
): { readonly panels: readonly ShapedPanel[]; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const front = new Set(
    runOf(input.elements)
      .filter((e) => e.kind !== 'return')
      .map((e) => e.id),
  );
  const lean = leanOf(input, panels, rules, diagnostics);
  const rise = curbRise(input);
  const top = glassHeight(input, rules, []); // the sizing stage reports a missing header rule
  // Doors and sliders move, so they stay rectangles.
  const moving = new Set(
    input.elements.filter((e) => e.kind === 'door' || e.kind === 'slider').map((e) => e.id),
  );
  // A door with a transom stacked over it stops the head gap + the transom's height lower.
  const drop = new Map<string, number>();
  for (const e of input.elements) {
    if (e.kind !== 'transom' || e.overId === undefined) continue;
    const headGap = paramTicks(rules, 'shower.transomHeadGapTicks', diagnostics);
    drop.set(e.overId, headGap + e.height.valueTicks);
  }

  const shaped = panels.map((p): ShapedPanel | undefined => {
    if (!front.has(p.id)) {
      // A transom's y is within its slot; the scene lifts it there.
      const y = p.role === 'transom' ? 0 : p.yTicks;
      return { ...p, shape: rect(p.widthTicks, p.heightTicks, { x: 0, y }) };
    }
    const l = lean?.id === p.id ? lean : undefined;
    const wTop = p.widthTicks + (l?.extraTop ?? 0);
    const wBottom = p.widthTicks + (l?.extraBottom ?? 0);
    const wMax = Math.max(wTop, wBottom);
    const leftLean = l?.wall === 'left';
    const [bl, br, tr, tl] = leftLean
      ? [wMax - wBottom, wMax, wMax, wMax - wTop]
      : [0, wBottom, wTop, 0];
    const x0 = leftLean ? p.xTicks + p.widthTicks - wMax : p.xTicks; // global x of local 0
    const base = p.yTicks;
    const door = moving.has(p.id);
    const highest = Math.max(rise(x0 + bl), rise(x0 + br));
    const yl = base + (door ? highest : rise(x0 + bl));
    const yr = base + (door ? highest : rise(x0 + br));
    // A transom's head gap replaces the door's own top gap.
    const ptop = Math.min(base + p.heightTicks, top - (drop.get(p.id) ?? 0));
    if (Math.max(yl, yr) >= ptop || Math.min(wTop, wBottom) <= 0) {
      diagnostics.push({
        severity: 'error',
        code: 'PANEL_TOO_SMALL',
        message: `Panel ${p.id} has no glass left once it follows the walls and curb`,
        target: { panelId: p.id },
      });
      return undefined;
    }
    return {
      ...p,
      xTicks: x0,
      widthTicks: wMax,
      heightTicks: ptop - Math.min(yl, yr),
      shape: {
        outer: {
          vertices: [
            { x: bl, y: yl, bulge: 0 },
            { x: br, y: yr, bulge: 0 },
            { x: tr, y: ptop, bulge: 0 },
            { x: tl, y: ptop, bulge: 0 },
          ],
        },
        holes: [],
      },
    };
  });

  for (const { id, measure } of measuresOf(input)) {
    if (measure.accuracy === 'approximate') {
      diagnostics.push({
        severity: 'warning',
        code: 'MEASURE_APPROXIMATE',
        message: `${id} is approximate; re-measure before ordering glass`,
        target: { measureId: id },
      });
    }
  }
  return { panels: shaped.filter((p) => p !== undefined), diagnostics };
}
