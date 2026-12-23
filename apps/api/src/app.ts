import { randomUUID } from 'node:crypto';
import { SHOWER_DEFAULT_RULES } from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import type { PriceOptions } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { healthRoutes } from './health.routes.js';
import { authRoutes } from './modules/account/auth.routes.js';
import { createAuthService } from './modules/account/auth.service.js';
import type { DnsLookup } from './modules/account/domain-name.js';
import { createSessionStore } from './modules/account/sessions.js';
import { settingsRoutes } from './modules/account/settings.routes.js';
import { createSettingsService } from './modules/account/settings.service.js';
import { setupRoutes } from './modules/account/setup.routes.js';
import { createSetupService } from './modules/account/setup.service.js';
import { createDesignRepo, createDesignService, designRoutes } from './modules/design/index.js';
import { importRoutes } from './modules/catalog/import.routes.js';
import { createImportService } from './modules/catalog/import.service.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { createCatalogService } from './modules/catalog/service.js';
import { createJobService, salesRoutes } from './modules/sales/index.js';
import type { CpuPool } from './shared/cpu/cpu-pool.js';
import { NotFoundError } from './shared/errors.js';
import { registerAuth } from './shared/http/auth-hook.js';
import { registerErrorHandler } from './shared/http/error-handler.js';
import { registerRateLimit } from './shared/http/rate-limit.js';
import type { JobQueue } from './shared/jobs/job-queue.js';
import type { PdfRenderer } from './shared/pdf/pdf-renderer.js';
import { filesRoutes } from './shared/storage/files.routes.js';
import type { ObjectStorage } from './shared/storage/object-storage.js';

const PRICE_OPTIONS: PriceOptions = {
  strategy: { kind: 'cost-plus', markupBp: 5_000n },
  minMarginBp: 2_500n,
  labourRatePerHour: Money.cents(8_500n),
};

export interface AppDeps {
  readonly config: Config;
  readonly log: Logger;
  readonly prisma: PrismaClient;
  readonly clock: () => Date;
  readonly storage: ObjectStorage;
  readonly dns: DnsLookup;
  readonly cpu: CpuPool;
  readonly jobs: JobQueue;
  readonly pdf: PdfRenderer;
}

/** Fastify with zod schemas and problem+json errors, but no routes and no auth. */
export function createServer(log: Logger): FastifyInstance {
  // Widen pino's Logger so the instance is the plain FastifyInstance every plugin expects.
  const loggerInstance: FastifyBaseLogger = log;
  const app: FastifyInstance = Fastify({
    loggerInstance,
    genReqId: () => randomUUID(),
    bodyLimit: 1_048_576,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandler(app);
  app.setNotFoundHandler((req) => {
    throw new NotFoundError('Route', `${req.method} ${req.url.split('?')[0] ?? ''}`);
  });
  return app;
}

/** Routes load on `ready()`, so a caller (the route-table test) can still add an onRoute hook. */
export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, prisma, clock, storage, cpu } = deps;
  const app = createServer(deps.log);
  // Before any route: the plugin attaches limits in an onRoute hook.
  void registerRateLimit(app, config);
  const sessions = createSessionStore(prisma);
  const setup = createSetupService(prisma, sessions, clock);
  registerAuth(app, {
    config,
    sessions,
    clock,
    isConfigured: async () => (await setup.status()).configured,
  });
  const settings = createSettingsService(prisma, storage, deps.dns, config.serverPublicIps);
  void app.register(healthRoutes, { settings, storage, prisma, pdf: deps.pdf });
  void app.register(filesRoutes, { storage });
  void app.register(setupRoutes, { setup, config });
  void app.register(authRoutes, {
    auth: createAuthService(prisma, sessions, clock, config.encryptionKey),
    sessions,
    config,
  });
  void app.register(settingsRoutes, { settings, config });
  const catalog = createCatalogService(prisma, storage);
  const designs = createDesignService({
    repo: createDesignRepo(prisma),
    cpu: deps.cpu,
    log: deps.log,
    // shortcut: the seeded defaults (the engine's plus the shower's) are the active rules until
    // Settings can edit them.
    activeRules: () => SHOWER_DEFAULT_RULES,
    activeBooks: () => catalog.activeBooks(),
    // shortcut: SYNTHETIC pricing defaults (50% markup, 25% minimum margin, $85/h) until Settings
    // edits them. TODO(real-data): the owner's markup and labour rate.
    priceOptions: () => PRICE_OPTIONS,
    units: async () => (await settings.company()).units,
  });
  void app.register(designRoutes, { designs });
  void app.register(catalogRoutes, { catalog });
  void app.register(importRoutes, {
    imports: createImportService(prisma, cpu, storage, clock),
    config,
  });
  // ── sales (Phase 5a lane C)
  void app.register(salesRoutes, {
    jobs: createJobService(prisma, () => Promise.resolve([])),
  });
  return app;
}
