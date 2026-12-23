import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { Panel } from '../../design-engine/validation.js';
import { applyFeatures, type Feature } from '../../geometry/features.js';
import type { Shape } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import type { ShapedPanel } from './out-of-square.js';
import { paramTicks } from './rules.js';
import type { NIB_CORNERS, ShowerInput } from './schema.js';
import { runOf } from './topology.js';

type Notch = Extract<Feature, { kind: 'notch' }>;
type Corner = (typeof NIB_CORNERS)[number];

/** Rounded to the nearest tick; the notch geometry treats a side within 1 tick of a corner as flush. */
function edgeLength(s: Shape, edge: number): number {
  const v = s.outer.vertices;
  const a = v[edge];
  const b = v[(edge + 1) % v.length];
  return a && b ? toTicks(Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2), 'nearest') : 0;
}

/** A notch at a corner; edge 0 is the bottom (left to right) and edge 2 the top (right to left). */
function cornerNotch(
  id: string,
  shape: Shape,
  corner: Corner,
  widthTicks: number,
  depthTicks: number,
  radiusTicks: number,
): Notch {
  const edge = corner.startsWith('bottom') ? 0 : 2;
  const atStart = corner === 'bottom-left' || corner === 'top-right';
  const offsetTicks = atStart ? 0 : edgeLength(shape, edge) - widthTicks;
  return { kind: 'notch', id, edge, offsetTicks, widthTicks, depthTicks, radiusTicks };
}

const error = (code: string, message: string, panelId?: string): Diagnostic => ({
  severity: 'error',
  code,
  message,
  ...(panelId ? { target: { panelId } } : {}),
});

/** Knee-wall notches (single, or a double/triple stair round a bench) on the panel at that side. */
function kneeWallNotches(
  input: ShowerInput,
  panels: readonly ShapedPanel[],
  rules: RuleSet,
  diagnostics: Diagnostic[],
): ReadonlyMap<string, readonly Notch[]> {
  const k = input.kneeWall;
  if (!k) return new Map();
  const run = runOf(input.elements);
  const element = k.side === 'left' ? run[0] : run.at(-1);
  const panel = panels.find((p) => p.id === element?.id);
  if (!element || !panel) return new Map(); // that panel was already rejected upstream
  if (element.kind === 'door') {
    diagnostics.push(
      error(
        'KNEE_WALL_ON_DOOR',
        `Door ${element.id} cannot be notched round a knee wall`,
        element.id,
      ),
    );
    return new Map();
  }
  const gap = paramTicks(rules, 'shower.kneeWallGapTicks', diagnostics);
  const radius = paramTicks(rules, 'shower.notchRadiusTicks', diagnostics);
  const profile = [{ height: k.height, thickness: k.thickness }, ...k.steps];
  // Knee-wall heights are from the curb; the glass bottom sits its panel-bottom gap above it.
  if (k.height.valueTicks + gap >= panel.yTicks + panel.heightTicks) {
    diagnostics.push(
      error(
        'KNEE_WALL_ABOVE_GLASS',
        `The knee wall reaches the top of panel ${panel.id}`,
        panel.id,
      ),
    );
    return new Map();
  }
  const ordered = profile.every(
    (s, i) =>
      i === 0 ||
      (s.height.valueTicks < (profile[i - 1]?.height.valueTicks ?? 0) &&
        s.thickness.valueTicks > (profile[i - 1]?.thickness.valueTicks ?? 0)),
  );
  if (!ordered) {
    diagnostics.push(
      error(
        'KNEE_WALL_STEPS_OUT_OF_ORDER',
        'Each knee-wall step must be lower and deeper than the one above it; only the top notch is cut',
        panel.id,
      ),
    );
  }
  const corner: Corner = k.side === 'left' ? 'bottom-left' : 'bottom-right';
  const notches = (ordered ? profile : profile.slice(0, 1)).map((s, i) =>
    cornerNotch(
      `knee-wall-${String(i + 1)}`,
      panel.shape,
      corner,
      s.thickness.valueTicks + gap, // clearance at the knee wall's face; the wall side is open
      s.height.valueTicks + gap - panel.yTicks,
      radius,
    ),
  );
  return new Map([[panel.id, notches]]);
}

/**
 * Notches as features on the designed outline (Panel.shape stays the outline; see Phase 3
 * Deviations). Geometry errors (a notch past the glass, cuts that split it) come back per panel.
 */
export function addNotches(
  input: ShowerInput,
  panels: readonly ShapedPanel[],
  rules: RuleSet,
): { readonly panels: readonly Panel[]; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const knee = kneeWallNotches(input, panels, rules, diagnostics);
  const radius = input.nibs.length ? paramTicks(rules, 'shower.notchRadiusTicks', diagnostics) : 0;
  for (const nib of input.nibs) {
    if (!panels.some((p) => p.id === nib.panelId)) {
      diagnostics.push(
        error(
          'NIB_PANEL_UNKNOWN',
          `Nib ${nib.id} is on panel ${nib.panelId}, which is not in this shower`,
        ),
      );
    }
  }
  // A mitred return joint bevels the left element's right edge (1) and the right one's left edge (3).
  const run = runOf(input.elements);
  const mitred = new Set(
    run.slice(1).flatMap((r, i) => {
      const l = run[i];
      const joint = [l, r].find((e) => e?.kind === 'return');
      return joint?.kind === 'return' && joint.joint === 'mitre' && l
        ? [`${l.id}|1`, `${r.id}|3`]
        : [];
    }),
  );
  const out = panels.map((p): Panel => {
    const nibs = input.nibs
      .filter((n) => n.panelId === p.id)
      .map((n) => cornerNotch(n.id, p.shape, n.corner, n.width, n.height, radius));
    const features = [...(knee.get(p.id) ?? []), ...nibs];
    if (features.length) {
      for (const d of applyFeatures(p.shape, features, new Map()).diagnostics) {
        diagnostics.push({ ...d, target: { panelId: p.id, ...d.target } });
      }
    }
    return {
      id: p.id,
      role: p.role,
      shape: p.shape,
      glass: input.glass,
      edgework: p.shape.outer.vertices.map((_, i) =>
        mitred.has(`${p.id}|${String(i)}`) ? 'mitre' : input.edgework,
      ),
      features,
      cutSize: { widthTicks: p.widthTicks, heightTicks: p.heightTicks },
    };
  });
  return { panels: out, diagnostics };
}
