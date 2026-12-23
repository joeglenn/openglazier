import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function createConfig({ tsconfigRootDir }) {
  return defineConfig(
    { ignores: ['**/dist/**', '**/coverage/**', '**/node_modules/**'] },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/switch-exhaustiveness-check': 'error',
        '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
        eqeqeq: ['error', 'always'],
      },
    },
    {
      // Pure packages: no I/O or ambient state (plan §2.1). Imports are policed by dependency-cruiser.
      files: ['packages/core/src/**/*.ts', 'packages/pricing/src/**/*.ts'],
      ignores: ['**/*.test.ts'],
      rules: {
        'no-restricted-globals': [
          'error',
          ...['fetch', 'process', 'globalThis', 'XMLHttpRequest', 'WebSocket', 'require'].map(
            (name) => ({
              name,
              message: 'core and pricing are pure: pass I/O in from the caller.',
            }),
          ),
        ],
        'no-restricted-properties': [
          'error',
          { object: 'Date', property: 'now', message: 'Pass the time in from the caller.' },
          { object: 'Math', property: 'random', message: 'Pass randomness in from the caller.' },
        ],
      },
    },
    {
      files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
      extends: [tseslint.configs.disableTypeChecked],
    },
    {
      files: ['**/*.cjs'],
      languageOptions: {
        sourceType: 'commonjs',
        globals: { module: 'writable', require: 'readonly' },
      },
    },
    prettier,
  );
}
