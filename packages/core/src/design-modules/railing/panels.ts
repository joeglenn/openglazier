import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { Panel } from '../../design-engine/validation.js';
import type { Shape, Vec2 } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import { SYSTEM_KEY, type RunSlot } from './layout.js';
import type { RailingInput } from './schema.js';

export interface PlacedPanel extends Panel {
  readonly runId: string;
  /** The glass's start edge from its run's start, ticks. */
  readonly along: number;
  /** Elevation of the outline's local y = 0 (its lower bottom corner), ticks. */
  readonly bottomElevTicks: number;
}

/** Glass bottom above the walking surface and glass height (no rake) for the input's system. */
export function glassHeights(
  input: RailingInput,
  rules: RuleSet,
  sink: Diagnostic[],
): { readonly bottom: number; readonly height: number; readonly capDrop: number } {
  const p = (key: string) => paramTicks(rules, `railing.${key}`, sink);
  const capDrop = input.cap === 'none' ? 0 : p('capDropTicks');
  const bottom = p(`${SYSTEM_KEY[input.system]}.glassBottomTicks`);
  return { bottom, capDrop, height: input.height.valueTicks - capDrop - bottom };
}

export function rakeOf(input: RailingInput, runId: string) {
  const r = input.runs.find((x) => x.id === runId);
  return r?.kind === 'panels' ? r.rake : undefined;
}

/** The rake's elevation change over `s` ticks along the run, rounded to the nearest tick. */
export function elevAt(input: RailingInput, runId: string, s: number): number {
  const r = rakeOf(input, runId);
  if (!r) return 0;
  const e = toTicks((s * r.riseTicks) / r.goingTicks, 'nearest');
  return r.direction === 'up' ? e : -e;
}

const polygon = (pts: readonly Vec2[]): Shape => ({
  outer: { vertices: pts.map((v) => ({ ...v, bulge: 0 })) },
  holes: [],
});

/**
 * Glass per slot: a rectangle on a level run, a parallelogram on a rake whose top and bottom edges
 * climb `dy = ⌊w × rise / going⌋` (× ÷ only, no trig). The cut size is the bounding box.
 */
export function sizePanels(
  input: RailingInput,
  runs: readonly RunSlot[],
  rules: RuleSet,
): { readonly panels: readonly PlacedPanel[]; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const { bottom, height: gh } = glassHeights(input, rules, diagnostics);
  if (gh <= 0) {
    diagnostics.push({
      severity: 'error',
      code: 'PANEL_TOO_SMALL',
      message: 'The cap and the glass bottom leave no glass height under this guard height',
    });
    return { panels: [], diagnostics };
  }
  const glass = { type: input.glass.type, thicknessTicks: input.glass.thicknessTicks };
  const panels: PlacedPanel[] = [];
  for (const run of runs) {
    for (const slot of run.panels) {
      const w = slot.widthTicks;
      const r = rakeOf(input, run.runId);
      const d = r ? toTicks((w * r.riseTicks) / r.goingTicks, 'down') : 0;
      const up = r?.direction !== 'down';
      const shape = polygon(
        up
          ? [
              { x: 0, y: 0 },
              { x: w, y: d },
              { x: w, y: d + gh },
              { x: 0, y: gh },
            ]
          : [
              { x: 0, y: d },
              { x: w, y: 0 },
              { x: w, y: gh },
              { x: 0, y: d + gh },
            ],
      );
      panels.push({
        id: slot.id,
        role: run.kind === 'gate' ? 'door' : 'fixed',
        runId: run.runId,
        along: slot.along,
        bottomElevTicks:
          run.startElevTicks + elevAt(input, run.runId, up ? slot.along : slot.along + w) + bottom,
        shape,
        glass,
        edgework: [input.edgework, input.edgework, input.edgework, input.edgework],
        features: [],
        cutSize: { widthTicks: w, heightTicks: gh + d },
      });
    }
  }
  return { panels, diagnostics };
}
