import { readdirSync } from 'node:fs';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

const SOURCE_CONDITION = '@openglazier/source';
// apps/web has its own vitest.config.ts (jsdom, React).
const NON_CODE_PACKAGES = new Set(['tsconfig', 'eslint-config', 'web']);

const workspaces = ['apps', 'packages'].flatMap((group) =>
  readdirSync(group, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NON_CODE_PACKAGES.has(entry.name))
    .map((entry) => ({ name: `${group}/${entry.name}`, root: `${group}/${entry.name}` })),
);

const DOMAIN_THRESHOLD = { lines: 90, branches: 90 };

export default defineConfig({
  resolve: { conditions: [SOURCE_CONDITION, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [SOURCE_CONDITION, ...defaultServerConditions] } },
  test: {
    // GitHub runners have 2–4 cores; 8 workers there starve the Postgres containers and worker threads.
    maxWorkers: process.env['CI'] ? 3 : 8,
    projects: [
      ...workspaces.map(({ name, root }) => ({
        extends: true,
        test: {
          name,
          root,
          include: ['src/**/*.test.ts'],
          // Testcontainers: a cold CI runner pulls postgres in beforeAll.
          hookTimeout: 120_000,
          // DB-backed tests and cold CpuPool threads (tsx compiling) exceed 5 s on CI runners.
          testTimeout: 30_000,
        },
      })),
      'apps/web',
    ],
    coverage: {
      provider: 'v8',
      include: ['apps/*/src/**/*.ts', 'packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
      reporter: ['text-summary', 'lcov'],
      thresholds: {
        'packages/core/src/**': DOMAIN_THRESHOLD,
        'packages/pricing/src/**': DOMAIN_THRESHOLD,
      },
    },
  },
});
