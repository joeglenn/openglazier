import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type * as Core from '@openglazier/core/design-modules';
import type * as Client from '../src/features/design/useLiveSolve.js';

const MODULES = new URL('../../../packages/core/src/design-modules/', import.meta.url);
// The Node-computed goldens that packages/core/src/design-modules/shower/module.test.ts pins.
const GOLDEN = JSON.parse(
  readFileSync(new URL('shower/__golden__/shower.json', MODULES), 'utf8'),
) as {
  readonly hashes: Readonly<Record<string, string>>;
};

/**
 * Solves every template in this engine's design worker (the app's real design.worker.ts over
 * Comlink). It runs on a page outside the app: under the MSW mock service worker, Firefox never
 * delivers the dedicated worker's module scripts, so the app page cannot start a worker there.
 */
test('every shower template solves in the browser worker to the Node resultHash', async ({
  page,
}) => {
  await page.goto('/icon.svg');
  const hashes = await page.evaluate(
    async (core) => {
      const client = '/src/features/design/useLiveSolve.ts';
      const { wrapWorker } = (await import(client)) as typeof Client;
      const m = (await import(core)) as typeof Core;
      const worker = wrapWorker(new Worker('/src/workers/design.worker.ts', { type: 'module' }));
      const ctx = {
        rules: m.SHOWER_DEFAULT_RULES,
        catalog: m.GENERIC_SHOWER_CATALOG,
        units: 'imperial' as const,
      };
      const out: Record<string, string> = {};
      for (const t of m.DESIGN_MODULES.shower.templates()) {
        out[t.id] = (await worker.solve(1, 'shower', t.input, ctx)).hash;
      }
      worker.terminate();
      return out;
    },
    `/@fs${fileURLToPath(new URL('index.ts', MODULES))}`,
  );
  expect(Object.keys(hashes)).toHaveLength(8);
  expect(hashes).toEqual(GOLDEN.hashes);
});
