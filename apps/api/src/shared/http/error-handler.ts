import type { FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import {
  TooManyAttemptsError,
  toProblemDetails,
  ValidationError,
  type ProblemDetails,
} from '../errors.js';

/** Route-schema failures keep their field errors, so the client can mark the right inputs. */
function schemaProblem(err: unknown, traceId: string): ProblemDetails | undefined {
  if (!hasZodFastifySchemaValidationErrors(err)) return undefined;
  return {
    ...toProblemDetails(new ValidationError([]), traceId),
    errors: err.validation.map((v) => ({
      path: v.instancePath.slice(1).replaceAll('/', '.'),
      message: v.message ?? '',
      code: v.keyword,
    })),
  };
}

/** Every error leaves as RFC 9457 problem+json; only 5xx are logged, with the full error. */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, req, reply) => {
    const problem = schemaProblem(err, req.id) ?? toProblemDetails(err, req.id);
    if (problem.status >= 500) req.log.error({ err }, 'request failed');
    if (err instanceof TooManyAttemptsError) reply.header('retry-after', err.retryAfterSeconds);
    return reply.status(problem.status).type('application/problem+json').send(problem);
  });
}
