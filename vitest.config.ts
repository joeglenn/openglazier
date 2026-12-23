import { readdirSync } from 'node:fs';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

const SOURCE_CONDITION = '@openglazier/source';
const NON_CODE_PACKAGES = new Set(['tsconfig', 'eslint-config']);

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
    maxWorkers: 8,
    projects: workspaces.map(({ name, root }) => ({
      extends: true,
      test: { name, root, include: ['src/**/*.test.ts'] },
    })),
    coverage: {
      provider: 'v8',
      include: ['apps/*/src/**/*.ts', 'packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
      reporter: ['text-summary', 'lcov'],
      thresholds: {
        'packages/units/src/**': DOMAIN_THRESHOLD,
        'packages/pricing/src/**': DOMAIN_THRESHOLD,
      },
    },
  },
});
