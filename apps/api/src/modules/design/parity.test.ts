import { DEFAULT_RULES, resultHash } from '@openglazier/core/design-engine';
import { solveById, TEMPLATE_20x30 } from '@openglazier/core/design-modules';
import { afterAll, describe, expect, it } from 'vitest';
import { createCpuPool } from '../../shared/cpu/cpu-pool.js';

const pool = createCpuPool({ maxThreads: 1, execArgv: ['--import', import.meta.resolve('tsx')] });
afterAll(() => pool.destroy());

const ctx = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
} as const;

describe('hash parity', () => {
  it('the server CpuPool and the browser worker code give the same hash', async () => {
    const server = await pool.run('design.solve', {
      moduleId: 'test-panel',
      input: TEMPLATE_20x30,
      ctx,
    });
    // apps/web's designWorkerApi.solve is exactly this; apps may not import each other.
    const browser = resultHash(solveById('test-panel', TEMPLATE_20x30, ctx));
    expect([server.hash, server.moduleVersion]).toEqual([browser, 1]);
  });
});
