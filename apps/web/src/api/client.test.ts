import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { SetupStatusSchema } from '@openglazier/contracts';
import { server } from '../test/server.js';
import { ApiError, NetworkError, apiFetch, applyFieldErrors, shouldRetry } from './client.js';

const problem = {
  type: 'urn:openglazier:problem:validation-failed',
  title: 'Bad Request',
  status: 400,
  detail: 'Request validation failed',
  code: 'VALIDATION_FAILED',
  traceId: 'trace-1',
  errors: [{ path: 'owner.password', message: 'Too short', code: 'too_small' }],
};

describe('apiFetch', () => {
  it('parses problem+json into a typed ApiError', async () => {
    server.use(
      http.post('*/api/setup', () =>
        HttpResponse.json(problem, {
          status: 400,
          headers: { 'content-type': 'application/problem+json' },
        }),
      ),
    );
    const err = await apiFetch('/setup', { method: 'POST', body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      title: 'Bad Request',
      detail: 'Request validation failed',
      traceId: 'trace-1',
      errors: problem.errors,
      fieldErrors: { 'owner.password': 'Too short' },
    });
  });

  it('reads Retry-After seconds', async () => {
    server.use(
      http.post('*/api/auth/login', () =>
        HttpResponse.json(
          { ...problem, status: 429, code: 'TOO_MANY_ATTEMPTS', errors: [] },
          { status: 429, headers: { 'retry-after': '42' } },
        ),
      ),
    );
    await expect(apiFetch('/auth/login', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'TOO_MANY_ATTEMPTS',
      retryAfter: 42,
    });
  });

  it('turns a non-problem error body into an ApiError with an HTTP_ code', async () => {
    server.use(http.get('*/api/setup/status', () => new HttpResponse('<html>', { status: 502 })));
    await expect(apiFetch('/setup/status')).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_502',
    });
  });

  it('maps a failed fetch to NetworkError', async () => {
    server.use(http.get('*/api/setup/status', () => HttpResponse.error()));
    await expect(apiFetch('/setup/status')).rejects.toBeInstanceOf(NetworkError);
  });

  it('sends x-csrf-token from the og_csrf cookie on non-GET, except the pre-session routes', async () => {
    document.cookie = 'og_csrf=abc123; path=/';
    const seen: Record<string, string | null> = {};
    server.use(
      http.all('*/api/*', ({ request }) => {
        seen[`${request.method} ${new URL(request.url).pathname}`] =
          request.headers.get('x-csrf-token');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await apiFetch('/auth/logout', { method: 'POST' });
    await apiFetch('/auth/login', { method: 'POST', body: {} });
    await apiFetch('/setup', { method: 'POST', body: {} });
    await apiFetch('/auth/me');
    expect(seen).toEqual({
      'POST /api/auth/logout': 'abc123',
      'POST /api/auth/login': null,
      'POST /api/setup': null,
      'GET /api/auth/me': null,
    });
  });

  it('validates responses against the schema in dev', async () => {
    server.use(http.get('*/api/setup/status', () => HttpResponse.json({ configured: 'yes' })));
    await expect(apiFetch('/setup/status', { schema: SetupStatusSchema })).rejects.toThrow();
  });
});

describe('shouldRetry', () => {
  const apiError = (status: number) =>
    new ApiError({ ...problem, status, code: 'X', errors: [] }, undefined);

  it('retries 5xx and network errors at most twice', () => {
    expect(shouldRetry(0, apiError(503))).toBe(true);
    expect(shouldRetry(1, new NetworkError())).toBe(true);
    expect(shouldRetry(2, apiError(503))).toBe(false);
  });

  it('never retries a 4xx', () => {
    expect(shouldRetry(0, apiError(401))).toBe(false);
    expect(shouldRetry(0, apiError(429))).toBe(false);
  });
});

describe('applyFieldErrors', () => {
  it('puts server field errors on the form by path', () => {
    let errors: Record<string, string> = {};
    const form = { setErrors: (e: Record<string, string>) => (errors = e) };
    expect(applyFieldErrors(form, new ApiError(problem, undefined))).toBe(true);
    expect(errors).toEqual({ 'owner.password': 'Too short' });
    expect(applyFieldErrors(form, new Error('x'))).toBe(false);
  });
});
