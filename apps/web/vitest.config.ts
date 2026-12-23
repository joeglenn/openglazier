import react from '@vitejs/plugin-react';
import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { conditions: ['@openglazier/source', ...defaultClientConditions] },
  test: {
    name: 'apps/web',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    maxWorkers: process.env['CI'] ? 3 : 8,
    // jsdom + user-event flows are slow on shared CI runners.
    testTimeout: 15_000,
  },
});
