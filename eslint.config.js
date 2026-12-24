import { createConfig } from '@openglazier/eslint-config';

const FLOAT_MONEY =
  'Money is integer cents: use Money and bigint, never float parsing or rounding.';

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // no-restricted-syntax, so the pure-package globals/properties bans in eslint-config still apply.
    files: [
      'packages/pricing/src/**/*.ts',
      'apps/api/src/modules/billing/**/*.ts',
      'apps/api/src/modules/reporting/**/*.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.name='parseFloat']", message: FLOAT_MONEY },
        {
          selector: 'MemberExpression[property.name=/^(parseFloat|toFixed)$/]',
          message: FLOAT_MONEY,
        },
        {
          selector: "MemberExpression[object.name='Math'][property.name='round']",
          message: FLOAT_MONEY,
        },
      ],
    },
  },
  {
    // The owner reaches the app over plain HTTP on the LAN before a domain is set: not a secure
    // context, so crypto.randomUUID is undefined there (the e2e-real stack is plain HTTP too).
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/**/*.test.{ts,tsx}', 'apps/web/src/test/**', 'apps/web/src/mocks/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'crypto',
          property: 'randomUUID',
          message: 'Use uuid() from features/field/uuid.ts: it works outside secure contexts.',
        },
      ],
    },
  },
];
