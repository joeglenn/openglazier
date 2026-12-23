import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  solveById,
} from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import { cpuTaskImpls } from './tasks.js';

describe('cpu tasks', () => {
  it('svg.views returns a plan and an elevation SVG', async () => {
    const template = DESIGN_MODULES.shower.templates().find((x) => x.id === 'door-panel');
    const result = solveById('shower', template?.input, {
      rules: DESIGN_DEFAULT_RULES,
      catalog: GENERIC_SHOWER_CATALOG,
      units: 'imperial',
    });
    const { plan, elevation } = await cpuTaskImpls['svg.views']({ result, units: 'imperial' });
    expect(plan).toMatch(/^<svg /);
    expect(elevation).toMatch(/^<svg /);
    expect(elevation).toContain('71 1/2');
  });
});
