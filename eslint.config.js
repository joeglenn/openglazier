import { createConfig } from '@openglazier/eslint-config';

const FLOAT_MONEY =
  'Money is integer cents: use Money and bigint, never float parsing or rounding.';

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // no-restricted-syntax, so the pure-package globals/properties bans in eslint-config still apply.
    files: ['packages/pricing/src/**/*.ts', 'apps/api/src/modules/billing/**/*.ts'],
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
];
