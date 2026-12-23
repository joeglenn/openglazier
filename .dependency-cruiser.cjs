/** Layering rules from plan §2.1. */

const PURE_PACKAGES = '^packages/(units|geometry|design-engine|design-modules|pricing)/';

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
    onlyImports('units', []),
    onlyImports('geometry', ['units']),
    onlyImports('design-engine', ['geometry', 'units']),
    onlyImports('design-modules', ['design-engine']),
    onlyImports('pricing', ['units', 'contracts']),
    onlyImports('contracts', ['units']),
    {
      name: 'pure-packages-no-io',
      comment: 'Domain packages are pure: no Node core modules (fs, net, child_process, …)',
      severity: 'error',
      from: { path: PURE_PACKAGES, pathNot: '\\.test\\.ts$' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'api-domain-framework-free',
      comment: 'modules/<context>/domain imports nothing framework-specific',
      severity: 'error',
      from: { path: '^apps/api/src/modules/[^/]+/domain/' },
      to: {
        path: [
          '^apps/api/src/modules/[^/]+/(application|infrastructure|interface)/',
          'node_modules/(@nestjs|@prisma|prisma|bullmq|ioredis|pino|express|fastify)',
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
    exclude: { path: '(^|/)(dist|coverage|\\.turbo)/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['@openglazier/source', 'import', 'types', 'default'],
      mainFields: ['module', 'main', 'types'],
      extensions: ['.ts', '.js', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
