import type { Diagnostic } from '../design-engine/diagnostics.js';
import type { DesignModule, DesignResult, ModuleId, SolveContext } from '../design-engine/spi.js';
import { entranceModule } from './entrance/module.js';
import type { EntranceInput } from './entrance/schema.js';
import { flatGlassModule } from './flat-glass/module.js';
import type { FlatGlassInput } from './flat-glass/schema.js';
import { showerModule } from './shower/module.js';
import type { ShowerInput } from './shower/schema.js';
import { TestPanelInput } from './test-panel/schema.js';
import { solve } from './test-panel/solve.js';
import { templates } from './test-panel/templates.js';

/** Railing is added in Phase 7. */
export const DESIGN_MODULES: {
  readonly 'test-panel': DesignModule<TestPanelInput>;
  readonly shower: DesignModule<ShowerInput>;
  readonly 'flat-glass': DesignModule<FlatGlassInput>;
  readonly entrance: DesignModule<EntranceInput>;
} = {
  'test-panel': { id: 'test-panel', version: 1, inputSchema: TestPanelInput, templates, solve },
  shower: showerModule,
  'flat-glass': flatGlassModule,
  entrance: entranceModule,
};

function failed(diagnostics: readonly Diagnostic[]): DesignResult {
  return {
    panels: [],
    hardware: [],
    labour: [],
    diagnostics,
    scene: { panels: [] },
    plan: { segments: [] },
  };
}

/** Parses `rawInput` with the module's schema; bad input becomes INPUT_INVALID errors, never a throw. */
export function solveById(id: ModuleId, rawInput: unknown, ctx: SolveContext): DesignResult {
  const modules: Partial<Record<ModuleId, DesignModule<unknown>>> = DESIGN_MODULES;
  const module = modules[id];
  if (!module) {
    return failed([
      { severity: 'error', code: 'MODULE_UNKNOWN', message: `No design module ${id}` },
    ]);
  }
  const parsed = module.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return failed(
      parsed.error.issues.map((i) => ({
        severity: 'error',
        code: 'INPUT_INVALID',
        message: `${i.path.join('.') || 'input'}: ${i.message}`,
      })),
    );
  }
  return module.solve(parsed.data, ctx);
}
