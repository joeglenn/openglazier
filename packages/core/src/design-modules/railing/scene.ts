import type { PlanView, SceneFitting, SceneGraph } from '../../design-engine/spi.js';
import { TICKS_PER_INCH, toTicks } from '../../units/length.js';
import { along } from '../shower/scene.js';
import type { RunSlot } from './layout.js';
import type { PlacedPanel } from './panels.js';
import type { RailingInput } from './schema.js';

const inch = (t: number) => t / TICKS_PER_INCH;
/** Run marks sit 3" to the left of the glass line. */
const LABEL_OFFSET_TICKS = 3 * TICKS_PER_INCH;

/** Column-major 4×4 in inches: a turn about the vertical (snapped cos/sin), then a move. */
// prettier-ignore
const place = (x: number, y: number, z: number, cos: number, sin: number) => [
  cos, 0, -sin || 0, 0,
  0, 1, 0, 0,
  sin, 0, cos, 0,
  inch(x), inch(y), inch(z), 1,
];

/**
 * The 3D scene and the plan. Each panel turns about the vertical by its run's heading and stands
 * at its plan point and rake elevation; plan y is world −z (as in the shower). A gate swings about
 * its hinge edge toward plan −y (away from the pool side; TODO(real-data): the swing direction).
 * The plan has a segment per panel and a mark per run, the same text as the cap and shoe cut marks.
 */
export function railingScene(
  panels: readonly PlacedPanel[],
  runs: readonly RunSlot[],
  fittings: ReadonlyMap<string, readonly SceneFitting[]>,
  rails: NonNullable<SceneGraph['rails']>,
  input: RailingInput,
): { readonly scene: SceneGraph; readonly plan: PlanView } {
  const byRun = new Map(runs.map((r) => [r.runId, r]));
  const gates = new Map(input.runs.flatMap((r) => (r.kind === 'gate' ? [[r.id, r]] : [])));
  const scenePanels: SceneGraph['panels'][number][] = [];
  const segments: PlanView['segments'][number][] = [];
  for (const pp of panels) {
    const run = byRun.get(pp.runId);
    if (!run) continue;
    const { heading: h } = run;
    const w = pp.cutSize.widthTicks;
    const origin = along(run.start, h, pp.along);
    const gate = gates.get(pp.id);
    const x = gate?.hinge === 'end' ? w : 0;
    const fitted = fittings.get(pp.id);
    scenePanels.push({
      panelId: pp.id,
      transform: place(origin.x, pp.bottomElevTicks, -origin.y || 0, h.cos, h.sin),
      ...(gate
        ? {
            hinge: {
              axis: [
                { x, y: 0 },
                { x, y: pp.cutSize.heightTicks },
              ] as const,
              swingDeg: gate.hinge === 'end' ? 90 : -90,
            },
          }
        : {}),
      ...(fitted?.length ? { fittings: fitted } : {}),
    });
    segments.push({ panelId: pp.id, from: origin, to: along(run.start, h, pp.along + w) });
  }
  const labels = runs.map((r) => {
    const mid = along(r.start, r.heading, toTicks(r.lengthTicks / 2, 'nearest'));
    return {
      text: r.runId,
      at: {
        x: toTicks(mid.x - LABEL_OFFSET_TICKS * r.heading.sin, 'nearest'),
        y: toTicks(mid.y + LABEL_OFFSET_TICKS * r.heading.cos, 'nearest'),
      },
    };
  });
  return {
    scene: { panels: scenePanels, ...(rails.length ? { rails } : {}) },
    plan: { segments, labels },
  };
}
