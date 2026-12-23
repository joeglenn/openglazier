import type { FastifyInstance } from 'fastify';
import { toProblemDetails } from '../errors.js';

/** Every error leaves as RFC 9457 problem+json; only 5xx are logged, with the full error. */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, req, reply) => {
    const problem = toProblemDetails(err, req.id);
    if (problem.status >= 500) req.log.error({ err }, 'request failed');
    return reply.status(problem.status).type('application/problem+json').send(problem);
  });
}
