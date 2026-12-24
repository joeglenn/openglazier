import { defineConfig, devices } from '@playwright/test';

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } };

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
  },
  // e2e-real.sh's second pass (OG_NO_SMTP=1: the instance rebooted without SMTP_URL) runs only that.
  projects:
    process.env['OG_NO_SMTP'] === '1'
      ? [{ name: 'no-smtp', testMatch: 'phase9-no-smtp.spec.ts', use: desktop }]
      : [
          {
            name: 'desktop',
            testIgnore: ['phase8.spec.ts', 'phase9-no-smtp.spec.ts', 'phase10.spec.ts'],
            use: desktop,
          },
          {
            // The field app on a phone, after phase1.spec.ts has signed the owner in.
            name: 'phone',
            testMatch: 'phase8.spec.ts',
            dependencies: ['desktop'],
            use: {
              ...devices['Pixel 7'],
              viewport: { width: 390, height: 844 },
              // The compose hostname is plain HTTP: treated as secure, the service worker, Web Locks and
              // navigator.storage run as they do over HTTPS on the domain. Full Chromium (new headless):
              // the default headless shell ignores this flag.
              channel: 'chromium',
              launchOptions: {
                args: ['--unsafely-treat-insecure-origin-as-secure=http://openglazier'],
              },
            },
          },
          // Last: the SYNTHETIC report fixture would show in the earlier specs' dashboards and aging.
          { name: 'reports', testMatch: 'phase10.spec.ts', dependencies: ['phone'], use: desktop },
        ],
});
