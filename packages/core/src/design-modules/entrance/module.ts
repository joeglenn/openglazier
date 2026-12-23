import type {
  DesignModule,
  DesignResult,
  LabourLine,
  SolveContext,
} from '../../design-engine/spi.js';
import { validate } from '../../design-engine/validation.js';
import { dedupe, withFinish } from '../shower/module.js';
import { fitHardware } from './fittings.js';
import { layoutRun } from './layout.js';
import { sizePanels, type PlacedPanel } from './panels.js';
import { entranceScene } from './scene.js';
import { EntranceInput } from './schema.js';
import { ENTRANCE_TEMPLATES } from './templates.js';

/** SYNTHETIC install minutes per panel. TODO(real-data): the owner's labour table. */
const LABOUR_MINUTES: Readonly<Record<PlacedPanel['kind'], number>> = {
  door: 120,
  fixed: 60,
  transom: 60,
  fin: 45,
  slider: 90,
};

function labour(panels: readonly PlacedPanel[]): LabourLine[] {
  const minutes = new Map<string, number>();
  for (const p of panels) {
    const code = `entrance.install.${p.kind}`;
    minutes.set(code, (minutes.get(code) ?? 0) + LABOUR_MINUTES[p.kind]);
  }
  return [...minutes].map(([code, m]) => ({ code, minutes: m }));
}

export function solveEntrance(input: EntranceInput, { rules }: SolveContext): DesignResult {
  const run = layoutRun(input, rules);
  const sized = sizePanels(input, run.slots, rules);
  const hw = fitHardware(input, sized.panels, rules);
  const { scene, plan } = entranceScene(hw.panels, input, hw.fittings, rules);
  return withFinish(
    {
      panels: hw.panels,
      hardware: hw.bom,
      labour: labour(hw.panels),
      diagnostics: dedupe([
        ...run.diagnostics,
        ...sized.diagnostics,
        ...hw.diagnostics,
        // Measures were checked in layoutRun.
        ...validate(hw.panels, {
          rules,
          hingeRatingGrams: hw.ratings,
          requiredMeasures: [],
          measures: [],
        }),
      ]),
      scene,
      plan,
    },
    input.finish,
  );
}

export const entranceModule: DesignModule<EntranceInput> = {
  id: 'entrance',
  version: 1,
  inputSchema: EntranceInput,
  templates: () => ENTRANCE_TEMPLATES,
  solve: solveEntrance,
};
