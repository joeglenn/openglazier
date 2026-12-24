/**
 * The image tests: `OG_IMAGE=<tag> pnpm --filter @openglazier/api test:image` (docker on the host, one file at a time).
 * A plain object, so the api declares no vitest/vite dependency; the conditions are vite's defaults plus the
 * workspace source condition, as in the root config.
 */
const conditions = ['@openglazier/source', 'module', 'node', 'development|production'];

export default {
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['image-test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 900_000,
  },
};
