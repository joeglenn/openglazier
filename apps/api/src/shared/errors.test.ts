import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AppError,
  ConflictError,
  DomainError,
  ExternalServiceError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  toProblemDetails,
} from './errors.js';
import { buildTestApp } from '../test-app.js';

const TRACE = 'trace-123';

describe('error taxonomy', () => {
  it('DomainError carries code, message and details', () => {
    const err = new DomainError('QUOTE_EXPIRED', 'Quote has expired', { quoteId: 'q1' });
    expect(err).toBeInstanceOf(AppError);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('DomainError');
    expect(err.code).toBe('QUOTE_EXPIRED');
    expect(err.message).toBe('Quote has expired');
    expect(err.details).toEqual({ quoteId: 'q1' });
    expect(err.status).toBe(422);
  });

  it('subclasses set their own names', () => {
    expect(new NotFoundError('Quote', 'q1').name).toBe('NotFoundError');
    expect(new ConflictError('stale').name).toBe('ConflictError');
    expect(new UnauthorizedError().name).toBe('UnauthorizedError');
  });

  it('ExternalServiceError keeps the provider, retriable flag and cause', () => {
    const cause = new Error('ECONNRESET');
    const err = new ExternalServiceError('stripe', true, 'charge failed', { cause });
    expect(err.provider).toBe('stripe');
    expect(err.retriable).toBe(true);
    expect(err.cause).toBe(cause);
  });
});

describe('toProblemDetails', () => {
  it('maps DomainError to 422', () => {
    const problem = toProblemDetails(
      new DomainError('QUOTE_EXPIRED', 'Quote has expired', { quoteId: 'q1' }),
      TRACE,
    );
    expect(problem).toEqual({
      type: 'urn:openglazier:problem:quote-expired',
      title: 'Unprocessable Content',
      status: 422,
      detail: 'Quote has expired',
      code: 'QUOTE_EXPIRED',
      traceId: TRACE,
      errors: [],
      details: { quoteId: 'q1' },
    });
  });

  it('omits details when there are none', () => {
    expect(toProblemDetails(new DomainError('X', 'x'), TRACE)).not.toHaveProperty('details');
  });

  it('maps NotFoundError to 404', () => {
    const problem = toProblemDetails(new NotFoundError('Quote', 'q1'), TRACE);
    expect(problem).toMatchObject({
      type: 'urn:openglazier:problem:not-found',
      title: 'Not Found',
      status: 404,
      code: 'NOT_FOUND',
      detail: 'Quote q1 not found',
      traceId: TRACE,
      errors: [],
    });
  });

  it('maps ValidationError to 400 with one entry per zod issue', () => {
    const schema = z.object({
      email: z.email(),
      lines: z.array(z.object({ qty: z.int().positive() })),
    });
    const parsed = schema.safeParse({ email: 'nope', lines: [{ qty: 1 }, { qty: 0 }] });
    if (parsed.success) throw new Error('expected failure');
    const problem = toProblemDetails(new ValidationError(parsed.error), TRACE);
    expect(problem.status).toBe(400);
    expect(problem.code).toBe('VALIDATION_FAILED');
    expect(problem.title).toBe('Bad Request');
    expect(problem.errors.map((e) => e.path)).toEqual(['email', 'lines.1.qty']);
    expect(problem.errors.every((e) => e.message !== '' && e.code !== '')).toBe(true);
  });

  it('accepts raw issues and root-level paths', () => {
    const parsed = z.string().safeParse(42);
    if (parsed.success) throw new Error('expected failure');
    const problem = toProblemDetails(new ValidationError(parsed.error.issues, 'Bad body'), TRACE);
    expect(problem.detail).toBe('Bad body');
    expect(problem.errors).toHaveLength(1);
    expect(problem.errors[0]?.path).toBe('');
    expect(problem.errors[0]?.code).toBe('invalid_type');
  });

  it('maps ConflictError to 409', () => {
    const problem = toProblemDetails(new ConflictError('Quote was changed', { version: 4 }), TRACE);
    expect(problem).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      title: 'Conflict',
      details: { version: 4 },
    });
  });

  it('maps UnauthorizedError to 401', () => {
    expect(toProblemDetails(new UnauthorizedError(), TRACE)).toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
      title: 'Unauthorized',
      detail: 'Authentication required',
    });
  });

  it('maps ExternalServiceError to 503 when retriable and 502 otherwise, hiding internals', () => {
    const retriable = toProblemDetails(
      new ExternalServiceError('twilio', true, 'socket hang up at 10.0.0.5'),
      TRACE,
    );
    expect(retriable).toMatchObject({
      status: 503,
      title: 'Service Unavailable',
      code: 'EXTERNAL_SERVICE_ERROR',
    });
    expect(retriable.detail).toBe('twilio is temporarily unavailable');
    const fatal = toProblemDetails(
      new ExternalServiceError('quickbooks', false, 'invalid_grant'),
      TRACE,
    );
    expect(fatal).toMatchObject({ status: 502, title: 'Bad Gateway' });
    expect(fatal.detail).toBe('quickbooks request failed');
  });

  it('keeps a framework 4xx status (e.g. Fastify invalid JSON) with a generic detail', () => {
    const fastifyError = Object.assign(
      new SyntaxError('Unexpected token } in JSON at 7: {"pw":"x"}'),
      {
        code: 'FST_ERR_CTP_INVALID_JSON',
        statusCode: 400,
      },
    );
    expect(toProblemDetails(fastifyError, TRACE)).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'The request was rejected: Bad Request.',
      code: 'REQUEST_REJECTED',
      traceId: TRACE,
      errors: [],
    });
    const tooLarge = Object.assign(new Error('body is 9999999 bytes'), {
      code: 'FST_ERR_CTP_BODY_TOO_LARGE',
      statusCode: 413,
    });
    expect(toProblemDetails(tooLarge, TRACE)).toMatchObject({
      status: 413,
      title: 'Content Too Large',
      detail: 'The request was rejected: Content Too Large.',
    });
    const unlisted = Object.assign(new Error('x'), { code: 'FST_ERR_X', statusCode: 418 });
    expect(toProblemDetails(unlisted, TRACE)).toMatchObject({ status: 418, title: 'Client Error' });
  });

  it('does not trust 5xx, non-integer, non-Error or non-Fastify status codes', () => {
    const fst = (statusCode: unknown) =>
      Object.assign(new Error('x'), { code: 'FST_ERR_X', statusCode });
    for (const thrown of [
      fst(503),
      fst(400.5),
      fst('400'),
      { code: 'FST_ERR_X', statusCode: 400 },
      // An unwrapped upstream SDK error (e.g. Stripe 401) is our bug, not the client's.
      Object.assign(new Error('Invalid API key'), {
        type: 'StripeAuthenticationError',
        statusCode: 401,
      }),
    ]) {
      expect(toProblemDetails(thrown, TRACE)).toMatchObject({
        status: 500,
        code: 'INTERNAL_ERROR',
      });
    }
  });

  it('maps unknown errors to a generic 500', () => {
    for (const thrown of [new Error('db password is hunter2'), 'boom', null, { status: 404 }]) {
      expect(toProblemDetails(thrown, TRACE)).toEqual({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        detail: 'An unexpected error occurred.',
        code: 'INTERNAL_ERROR',
        traceId: TRACE,
        errors: [],
      });
    }
  });
});

describe('the real error handler', () => {
  it('an oversized body (FST_ERR_CTP_BODY_TOO_LARGE) → 413 through the real handler', async () => {
    const app = buildTestApp();
    const r = await app.inject({
      method: 'POST',
      url: '/api/_echo',
      headers: { 'content-type': 'application/json' },
      payload: 'x'.repeat(2_000_000),
    });
    await app.close();
    expect(r.statusCode).toBe(413);
  });

  it('ConflictError can carry a setup-state code', () => {
    const p = toProblemDetails(new ConflictError('x', undefined, 'SETUP_REQUIRED'), 't');
    expect([p.status, p.code]).toEqual([409, 'SETUP_REQUIRED']);
  });

  it('ForbiddenError → 403 with its code', () => {
    const p = toProblemDetails(new ForbiddenError('HTTPS_REQUIRED', 'x'), 't');
    expect([p.status, p.code]).toEqual([403, 'HTTPS_REQUIRED']);
  });
});
