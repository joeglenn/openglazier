import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { healthRoutes } from './health.routes.js';
import { authRoutes } from './modules/account/auth.routes.js';
import { createAuthService } from './modules/account/auth.service.js';
import { createSessionStore } from './modules/account/sessions.js';
import { setupRoutes } from './modules/account/setup.routes.js';
import { createSetupService } from './modules/account/setup.service.js';
import { NotFoundError } from './shared/errors.js';
import { registerAuth } from './shared/http/auth-hook.js';
import { registerErrorHandler } from './shared/http/error-handler.js';

export interface AppDeps {
  readonly config: Config;
  readonly log: Logger;
  readonly prisma: PrismaClient;
  readonly clock: () => Date;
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
  const { config, prisma, clock } = deps;
  const app = createServer(deps.log);
  const sessions = createSessionStore(prisma);
  const setup = createSetupService(prisma, sessions, clock);
  registerAuth(app, {
    config,
    sessions,
    clock,
    isConfigured: async () => (await setup.status()).configured,
  });
  void app.register(healthRoutes);
  void app.register(setupRoutes, { setup, config });
  void app.register(authRoutes, {
    auth: createAuthService(prisma, sessions, clock, config.encryptionKey),
    sessions,
    config,
  });
  return app;
}
