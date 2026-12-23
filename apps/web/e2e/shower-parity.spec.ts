import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type * as Core from '@openglazier/core/design-modules';
import type * as Client from '../src/features/design/useLiveSolve.js';

const MODULES = new URL('../../../packages/core/src/design-modules/', import.meta.url);
// The Node-computed goldens that each module's module.test.ts pins.
const golden = (path: string) =>
  (
    JSON.parse(readFileSync(new URL(path, MODULES), 'utf8')) as {
      readonly hashes: Readonly<Record<string, string>>;
    }
  ).hashes;
const GOLDEN = {
  shower: golden('shower/__golden__/shower.json'),
  'flat-glass': golden('flat-glass/__golden__/flat-glass.json'),
  entrance: golden('entrance/__golden__/entrance.json'),
  railing: golden('railing/__golden__/railing.json'),
};

/**
 * Solves every template in this engine's design worker (the app's real design.worker.ts over
 * Comlink). It runs on a page outside the app: under the MSW mock service worker, Firefox never
 * delivers the dedicated worker's module scripts, so the app page cannot start a worker there.
 */
test('every shower, flat-glass, entrance and railing template solves in the browser worker to the Node resultHash', async ({
  page,
}) => {
  await page.goto('/icon.svg');
  const hashes = await page.evaluate(
    async (core) => {
      const client = '/src/features/design/useLiveSolve.ts';
      const { wrapWorker } = (await import(client)) as typeof Client;
      const m = (await import(core)) as typeof Core;
      const worker = wrapWorker(new Worker('/src/workers/design.worker.ts', { type: 'module' }));
      // The api's one active rule set; it gives each module the hash of its own defaults.
      const ctx = {
        rules: m.DESIGN_DEFAULT_RULES,
        catalog: m.GENERIC_SHOWER_CATALOG,
        units: 'imperial' as const,
      };
      const out = {
        shower: {} as Record<string, string>,
        'flat-glass': {} as Record<string, string>,
        entrance: {} as Record<string, string>,
        railing: {} as Record<string, string>,
      };
      for (const id of ['shower', 'flat-glass', 'entrance', 'railing'] as const) {
        for (const t of m.DESIGN_MODULES[id].templates()) {
          out[id][t.id] = (await worker.solve(1, id, t.input, ctx)).hash;
        }
      }
      worker.terminate();
      return out;
    },
    `/@fs${fileURLToPath(new URL('index.ts', MODULES))}`,
  );
  expect(Object.values(hashes).map((h) => Object.keys(h).length)).toEqual([8, 9, 6, 5]);
  expect(hashes).toEqual(GOLDEN);
});
