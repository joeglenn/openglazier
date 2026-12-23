import { defineConfig, devices } from '@playwright/test';

/** e2e against the real api behind real Caddy; run by `pnpm e2e:real` (infra/scripts/e2e-real.sh). */
export default defineConfig({
  testDir: 'e2e-real',
  outputDir: 'node_modules/.playwright/results-real',
  // One instance, one owner: the tests share its state and run in order.
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://127.0.0.1:8640',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
});
