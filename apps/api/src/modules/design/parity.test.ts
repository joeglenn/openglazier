import { readFileSync } from 'node:fs';
import { DEFAULT_RULES, resultHash } from '@openglazier/core/design-engine';
import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  ENTRANCE_DEFAULT_RULES,
  FLAT_DEFAULT_RULES,
  GENERIC_SHOWER_CATALOG,
  RAILING_DEFAULT_RULES,
  SHOWER_DEFAULT_RULES,
  solveById,
  TEMPLATE_20x30,
} from '@openglazier/core/design-modules';
import { afterAll, describe, expect, it } from 'vitest';
import { createCpuPool } from '../../shared/cpu/cpu-pool.js';

const pool = createCpuPool({ maxThreads: 1, execArgv: ['--import', import.meta.resolve('tsx')] });
afterAll(() => pool.destroy());

const ctx = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
} as const;
// What a new design solves with on the server (app.ts and save-design.ts).
const serverCtx = {
  rules: DESIGN_DEFAULT_RULES,
  catalog: GENERIC_SHOWER_CATALOG,
  units: 'imperial',
} as const;
/** The core module tests' pinned hashes: the server must reproduce them. */
const golden = (file: string) =>
  (
    JSON.parse(
      readFileSync(
        new URL(`../../../../../packages/core/src/design-modules/${file}`, import.meta.url),
        'utf8',
      ),
    ) as { hashes: Record<string, string> }
  ).hashes;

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

  const showerGolden = golden('shower/__golden__/shower.json');
  it.each(DESIGN_MODULES.shower.templates().map((t) => [t.id, t.input] as const))(
    'shower template %s: the server (merged rules) gives the browser hash (shower rules) and the golden',
    async (id, input) => {
      const server = await pool.run('design.solve', { moduleId: 'shower', input, ctx: serverCtx });
      const browser = resultHash(
        solveById('shower', input, { ...serverCtx, rules: SHOWER_DEFAULT_RULES }),
      );
      expect([server.hash, server.moduleVersion]).toEqual([browser, DESIGN_MODULES.shower.version]);
      expect(server.hash).toBe(showerGolden[id]);
      expect(server.result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    },
  );

  const flatGolden = golden('flat-glass/__golden__/flat-glass.json');
  it.each(DESIGN_MODULES['flat-glass'].templates().map((t) => [t.id, t.input] as const))(
    'flat-glass template %s: the server (merged rules) gives the browser hash (flat rules) and the golden',
    async (id, input) => {
      const server = await pool.run('design.solve', {
        moduleId: 'flat-glass',
        input,
        ctx: serverCtx,
      });
      const browser = resultHash(
        solveById('flat-glass', input, { ...serverCtx, rules: FLAT_DEFAULT_RULES }),
      );
      expect([server.hash, server.moduleVersion]).toEqual([browser, 1]);
      expect(server.hash).toBe(flatGolden[id]);
      expect(server.result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    },
  );
  const entranceGolden = golden('entrance/__golden__/entrance.json');
  it.each(DESIGN_MODULES.entrance.templates().map((t) => [t.id, t.input] as const))(
    'entrance template %s: the server (merged rules) gives the browser hash (entrance rules) and the golden',
    async (id, input) => {
      const server = await pool.run('design.solve', {
        moduleId: 'entrance',
        input,
        ctx: serverCtx,
      });
      const browser = resultHash(
        solveById('entrance', input, { ...serverCtx, rules: ENTRANCE_DEFAULT_RULES }),
      );
      expect([server.hash, server.moduleVersion]).toEqual([browser, 1]);
      expect(server.hash).toBe(entranceGolden[id]);
      expect(server.result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    },
  );
  const railingGolden = golden('railing/__golden__/railing.json');
  it.each(DESIGN_MODULES.railing.templates().map((t) => [t.id, t.input] as const))(
    'railing template %s: the server (merged rules) gives the browser hash (railing rules) and the golden',
    async (id, input) => {
      const server = await pool.run('design.solve', { moduleId: 'railing', input, ctx: serverCtx });
      const browser = resultHash(
        solveById('railing', input, { ...serverCtx, rules: RAILING_DEFAULT_RULES }),
      );
      expect([server.hash, server.moduleVersion]).toEqual([browser, 1]);
      expect(server.hash).toBe(railingGolden[id]);
      expect(server.result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    },
  );
});
