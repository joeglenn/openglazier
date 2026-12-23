import type {
  DesignModule,
  DesignResult,
  LabourLine,
  SolveContext,
} from '../../design-engine/spi.js';
import { validate } from '../../design-engine/validation.js';
import { dedupe } from '../shower/module.js';
import { codeChecks } from './checks.js';
import { fitHardware } from './hardware.js';
import { layoutRuns } from './layout.js';
import { sizePanels } from './panels.js';
import { railingScene } from './scene.js';
import { RailingInput } from './schema.js';
import { RAILING_TEMPLATES } from './templates.js';

/** SYNTHETIC install minutes. TODO(real-data): the owner's labour table. */
const LABOUR_MINUTES = { panel: 45, gate: 90, post: 20 } as const;

export function solveRailing(input: RailingInput, { rules, units }: SolveContext): DesignResult {
  const layout = layoutRuns(input, rules);
  const sized = sizePanels(input, layout.runs, rules);
  const hw = fitHardware(input, layout.runs, sized.panels, rules);
  const { scene, plan } = railingScene(hw.panels, layout.runs, hw.fittings, hw.rails, input);
  const count = {
    panel: hw.panels.filter((p) => p.role === 'fixed').length,
    gate: hw.panels.filter((p) => p.role === 'door').length,
    post: hw.rails.filter((r) => r.role === 'post').length,
  };
  const labour: LabourLine[] = (['panel', 'gate', 'post'] as const)
    .filter((k) => count[k] > 0)
    .map((k) => ({ code: `railing.install.${k}`, minutes: count[k] * LABOUR_MINUTES[k] }));
  return {
    panels: hw.panels,
    hardware: hw.bom,
    labour,
    diagnostics: dedupe([
      ...layout.diagnostics,
      ...sized.diagnostics,
      ...hw.diagnostics,
      ...codeChecks(input, layout.runs, hw.panels, rules, units),
      // Measures were checked in layoutRuns.
      ...validate(hw.panels, {
        rules,
        hingeRatingGrams: hw.ratings,
        requiredMeasures: [],
        measures: [],
      }),
    ]),
    scene,
    plan,
  };
}

export const railingModule: DesignModule<RailingInput> = {
  id: 'railing',
  version: 1,
  inputSchema: RailingInput,
  templates: () => RAILING_TEMPLATES,
  solve: solveRailing,
};
