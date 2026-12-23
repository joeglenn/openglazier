import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { healthRoutes } from './health.routes.js';
import { NotFoundError } from './shared/errors.js';
import { registerErrorHandler } from './shared/http/error-handler.js';

export interface AppDeps {
  readonly config: Config;
  readonly log: Logger;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  // Widen pino's Logger so the instance is the plain FastifyInstance every plugin expects.
  const loggerInstance: FastifyBaseLogger = deps.log;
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
  await app.register(healthRoutes);
  return app;
}
