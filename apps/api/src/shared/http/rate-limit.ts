import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { TooManyAttemptsError } from '../errors.js';
import { clientOf, type AuthDeps } from './auth-hook.js';

/**
 * Per-client-IP limits for public routes. Nothing is limited unless a route opts in with
 * `config: { rateLimit: { max, timeWindow } }`. Register before any route.
 * shortcut: counters live in process memory, fine for the one app process; use a Postgres store
 * if the app ever runs more than one.
 */
export async function registerRateLimit(
  app: FastifyInstance,
  config: AuthDeps['config'],
): Promise<void> {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (req) => clientOf(req, config).ip,
    errorResponseBuilder: (_req, ctx) =>
      new TooManyAttemptsError(Math.max(1, Math.ceil(ctx.ttl / 1000))),
  });
}
