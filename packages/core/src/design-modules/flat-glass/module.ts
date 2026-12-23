import type { DesignModule, DesignResult, SolveContext } from '../../design-engine/spi.js';
import { dedupe } from '../shower/module.js';
import { solvePieces } from './pieces.js';
import { flatScene } from './scene.js';
import { FlatGlassInput } from './schema.js';
import { FLAT_TEMPLATES } from './templates.js';
import { solveWall } from './wall.js';

export function solveFlatGlass(input: FlatGlassInput, { rules }: SolveContext): DesignResult {
  const r =
    input.mode === 'pieces'
      ? { ...solvePieces(input, rules), placements: undefined }
      : solveWall(input, rules);
  const { scene, plan } = flatScene(r.panels, r.placements);
  return {
    panels: r.panels,
    hardware: r.hardware,
    labour: r.labour,
    diagnostics: dedupe(r.diagnostics),
    scene,
    plan,
  };
}

export const flatGlassModule: DesignModule<FlatGlassInput> = {
  id: 'flat-glass',
  version: 1,
  inputSchema: FlatGlassInput,
  templates: () => FLAT_TEMPLATES,
  solve: solveFlatGlass,
};
