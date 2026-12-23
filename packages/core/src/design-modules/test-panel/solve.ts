import type { DesignResult, SolveContext } from '../../design-engine/spi.js';
import { validate, type Panel } from '../../design-engine/validation.js';
import { applyFeatures } from '../../geometry/features.js';
import { rect } from '../../geometry/ring.js';
import type { TestPanelInput } from './schema.js';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

/** One rectangular lite with features: the smallest module that exercises the whole engine. */
export function solve(input: TestPanelInput, ctx: SolveContext): DesignResult {
  const { widthTicks, heightTicks } = input;
  const shape = rect(widthTicks, heightTicks);
  const panel: Panel = {
    id: 'p1',
    role: 'lite',
    shape,
    glass: input.glass,
    edgework: input.edgework,
    features: input.features,
    cutSize: { widthTicks, heightTicks },
  };
  const applied = applyFeatures(shape, input.features, ctx.catalog.cutouts);
  return {
    panels: [panel],
    hardware: [],
    labour: [],
    diagnostics: [
      ...applied.diagnostics.map((d) => ({ ...d, target: { panelId: panel.id, ...d.target } })),
      ...validate([panel], { rules: ctx.rules, requiredMeasures: [], measures: input.measures }),
    ],
    scene: { panels: [{ panelId: panel.id, transform: IDENTITY }] },
    plan: { segments: [{ panelId: panel.id, from: { x: 0, y: 0 }, to: { x: widthTicks, y: 0 } }] },
  };
}
