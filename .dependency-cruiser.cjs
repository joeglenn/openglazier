/** Layering rules from plan §2.1. */

const PURE_PACKAGES = '^packages/(core|pricing|documents)/';
// Full layering only in these contexts; CRUD contexts are routes.ts + service.ts (spec §2.1).
const API_DOMAIN = '^apps/api/src/modules/(sales|billing|procurement|design)/domain/';

/**
 * Restricts which workspace packages a package may import.
 * @param {string} pkg
 * @param {string[]} allowed
 */
function onlyImports(pkg, allowed) {
  const permitted = [pkg, ...allowed].join('|');
  return {
    name: `${pkg}-layering`,
    comment: `packages/${pkg} may only import: ${allowed.length ? allowed.join(', ') : '(no workspace packages)'}`,
    severity: 'error',
    from: { path: `^packages/${pkg}/` },
    to: { path: `^packages/(?!(${permitted})/)` },
  };
}

/**
 * Restricts which packages/core/src folders `fromPath` may import.
 * @param {string} name
 * @param {string} fromPath
 * @param {string[]} allowed
 */
function coreFolders(name, fromPath, allowed) {
  return {
    name: `${name}-core-folders`,
    comment: `${fromPath} may only import core folders: ${allowed.join(', ')}`,
    severity: 'error',
    from: { path: fromPath },
    to: { path: `^packages/core/src/(?!(${allowed.join('|')})/)` },
  };
}

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'packages-not-to-apps',
      comment: 'packages/* never import from apps/*',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-not-to-other-apps',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    onlyImports('core', []),
    onlyImports('pricing', ['core', 'contracts']),
    onlyImports('contracts', ['core']),
    onlyImports('render', ['core']),
    onlyImports('documents', ['core', 'pricing', 'render', 'contracts']),
    coreFolders('units', '^packages/core/src/units/', ['units']),
    coreFolders('geometry', '^packages/core/src/geometry/', ['geometry', 'units']),
    coreFolders('design-engine', '^packages/core/src/design-engine/', [
      'design-engine',
      'geometry',
      'units',
    ]),
    coreFolders('design-modules', '^packages/core/src/design-modules/', [
      'design-modules',
      'design-engine',
      'geometry',
      'units',
    ]),
    coreFolders('pricing', '^packages/pricing/', ['units', 'geometry', 'design-engine']),
    coreFolders('contracts', '^packages/contracts/', ['units']),
    {
      name: 'pure-packages-no-io',
      comment: 'core and pricing are pure: no Node core modules (fs, net, child_process, …)',
      severity: 'error',
      from: { path: PURE_PACKAGES, pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'no-undeclared-deps',
      comment:
        'every npm import must be declared in the importing package.json (tests may use root dev tools)',
      severity: 'error',
      from: { pathNot: '\\.test\\.tsx?$' },
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'api-domain-framework-free',
      comment: 'modules/<context>/domain imports nothing framework-specific or infrastructural',
      severity: 'error',
      from: { path: API_DOMAIN },
      to: {
        path: [
          '^apps/api/src/modules/[^/]+/(application|infrastructure|interface)/',
          '^apps/api/src/shared/infrastructure/',
          'node_modules/(@prisma|prisma|pg-boss|pino|fastify|@fastify)',
        ],
      },
    },
    {
      name: 'api-domain-no-node',
      comment: 'modules/<context>/domain is pure: no Node core modules',
      severity: 'error',
      from: { path: API_DOMAIN },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'routes-no-solve',
      comment: 'routes and interface code never import design modules; solving runs in the CpuPool',
      severity: 'error',
      from: { path: '^apps/api/src/modules/[^/]+/([^/]*routes\\.ts$|interface/)' },
      to: { path: '^packages/core/src/design-modules/' },
    },
    {
      name: 'field-no-3d',
      comment:
        'the field app shows SVG drawings only: no three.js or designer code on a crew phone',
      severity: 'error',
      from: { path: '^apps/web/src/features/field/', pathNot: '[.]test[.]tsx?$' },
      to: {
        path: [
          '^apps/web/src/features/design/',
          'node_modules/three/',
          'node_modules/[.]pnpm/three@',
        ],
      },
    },
    {
      name: 'api-contexts-isolated',
      comment: 'contexts talk only through application facades or domain events',
      severity: 'error',
      from: { path: '^apps/api/src/modules/([^/]+)/' },
      to: {
        path: '^apps/api/src/modules/[^/]+/(domain|infrastructure|interface)/',
        pathNot: '^apps/api/src/modules/$1/',
      },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Anchored: an unanchored `dist/` also hid every npm package that ships from dist/.
    exclude: { path: '^(apps|packages)/[^/]+/(dist|coverage)/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['@openglazier/source', 'import', 'types', 'default'],
      mainFields: ['module', 'main', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
