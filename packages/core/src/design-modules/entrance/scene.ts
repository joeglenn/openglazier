import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { PlanView, SceneFitting, SceneGraph } from '../../design-engine/spi.js';
import { TICKS_PER_INCH } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import type { PlacedPanel } from './panels.js';
import type { EntranceInput } from './schema.js';

const inch = (t: number) => t / TICKS_PER_INCH;

/** Column-major 4×4 in inches: a turn about the vertical (exact cos/sin), then a move. */
// prettier-ignore
const place = (x: number, y: number, z: number, cos: number, sin: number) => [
  cos, 0, -sin || 0, 0,
  0, 1, 0, 0,
  sin, 0, cos, 0,
  inch(x), inch(y), inch(z), 1,
];

/**
 * The 3D scene and the plan. Panels stand on the z = 0 glass line at their run position (x, y),
 * seen from outside; inside is +z, and plan y is −z (as in the shower plan). Doors swing about
 * their pivot, `pivotSetback` in from the pivot edge; fins turn a quarter about the vertical at
 * their joint; sliders hang `sliderOffset` inside on a track. The transom is not in the plan.
 */
export function entranceScene(
  panels: readonly PlacedPanel[],
  input: EntranceInput,
  fittings: ReadonlyMap<string, readonly SceneFitting[]>,
  rules: RuleSet,
): { readonly scene: SceneGraph; readonly plan: PlanView } {
  const sink: Diagnostic[] = []; // missing params were already reported by the earlier stages
  const p = (key: string) => paramTicks(rules, `entrance.${key}`, sink);
  const [setback, offset, joint] = [
    p('pivotSetbackTicks'),
    p('sliderOffsetTicks'),
    p('jointGapTicks'),
  ];
  const elements = new Map(input.elements.map((e) => [e.id, e]));
  const fins = new Map(input.fins.map((f) => [f.id, f]));
  const scenePanels: SceneGraph['panels'][number][] = [];
  const segments: PlanView['segments'][number][] = [];
  const rails: NonNullable<SceneGraph['rails']>[number][] = [];

  for (const pp of panels) {
    const { widthTicks: w, heightTicks: h } = pp.cutSize;
    const e = elements.get(pp.id);
    const fitted = fittings.get(pp.id);
    const extra = fitted?.length ? { fittings: fitted } : {};
    if (pp.kind === 'fin') {
      const inside = fins.get(pp.id)?.side !== 'outside';
      const z = inside ? joint : -joint; // the fin's glass edge stands a joint gap off the lites
      // Local x turns onto ±z: inside (0, 0, 1), outside (0, 0, −1).
      scenePanels.push({
        panelId: pp.id,
        transform: place(pp.x, pp.y, z, 0, inside ? -1 : 1),
        ...extra,
      });
      const dir = inside ? -1 : 1;
      segments.push({
        panelId: pp.id,
        from: { x: pp.x, y: dir * joint },
        to: { x: pp.x, y: dir * (joint + w) },
      });
    } else if (pp.kind === 'slider') {
      scenePanels.push({ panelId: pp.id, transform: place(pp.x, 0, offset, 1, 0), ...extra });
      segments.push({
        panelId: pp.id,
        from: { x: pp.x, y: -offset },
        to: { x: pp.x + w, y: -offset },
      });
      const from = e?.kind === 'slider' && e.parkSide === 'left' ? pp.x - w : pp.x;
      rails.push({
        role: 'track',
        from: { x: from, y: -offset },
        to: { x: from + 2 * w, y: -offset },
        heightTicks: h,
      });
    } else {
      const s = e?.kind === 'door' ? (e.pivotSide === 'left' ? setback : w - setback) : 0;
      const hinge =
        e?.kind === 'door'
          ? {
              axis: [
                { x: s, y: 0 },
                { x: s, y: h },
              ] as const,
              swingDeg: e.pivotSide === 'left' ? -90 : 90,
            }
          : undefined;
      scenePanels.push({
        panelId: pp.id,
        transform: place(pp.x, pp.y, 0, 1, 0),
        ...(hinge ? { hinge } : {}),
        ...extra,
      });
      if (pp.kind !== 'transom')
        segments.push({ panelId: pp.id, from: { x: pp.x, y: 0 }, to: { x: pp.x + w, y: 0 } });
    }
  }
  return {
    scene: { panels: scenePanels, ...(rails.length ? { rails } : {}) },
    plan: { segments },
  };
}
