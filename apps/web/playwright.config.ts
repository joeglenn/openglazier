import { defineConfig, devices } from '@playwright/test';

const PORT = 5179;
// Measures main-thread stalls, so it runs alone after every other project (4 workers of software WebGL beside it stall the page).
const TIMING = /a long solve in the worker leaves the main thread free for input/;

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } };
const phone = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } };

/** e2e against the Vite dev server with the MSW mock api. */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'node_modules/.playwright/results',
  fullyParallel: true,
  workers: 4,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    // Headless Chromium has no GPU: WebGL (the 3D viewer) runs on SwiftShader through ANGLE.
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  projects: [
    { name: 'desktop', grepInvert: TIMING, use: desktop },
    { name: 'phone', grepInvert: TIMING, use: phone },
    {
      name: 'desktop-timing',
      grep: TIMING,
      use: desktop,
      dependencies: ['desktop', 'phone', 'firefox', 'webkit'],
    },
    { name: 'phone-timing', grep: TIMING, use: phone, dependencies: ['desktop-timing'] },
    // Cross-engine resultHash parity only: the solve runs in each engine's worker, no screenshots.
    ...(['firefox', 'webkit'] as const).map((name) => ({
      name,
      testMatch: 'shower-parity.spec.ts',
      use: {
        ...devices[name === 'firefox' ? 'Desktop Firefox' : 'Desktop Safari'],
        launchOptions: {}, // the SwiftShader flags are Chromium's
      },
    })),
  ],
  webServer: {
    command: `./node_modules/.bin/vite --port ${PORT} --strictPort --host 127.0.0.1`,
    env: { VITE_API_MOCK: '1' },
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env['CI'],
  },
});
