import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp } from './test-app.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(() => app.close());

describe('buildApp', () => {
  it('GET /healthz → 200 {status:"ok"}', async () => {
    const r = await app.inject('/healthz');
    expect([r.statusCode, r.json()]).toEqual([200, { status: 'ok' }]);
  });

  it('unknown /api route → 404 problem+json with traceId', async () => {
    const r = await app.inject('/api/nope');
    expect(r.statusCode).toBe(404);
    expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(r.json<{ traceId: string }>().traceId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('malformed JSON body → 400 REQUEST_REJECTED, not 500', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/_echo',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    expect([r.statusCode, r.json<{ code: string }>().code]).toEqual([400, 'REQUEST_REJECTED']);
  });

  it('a thrown Error("pg password=hunter2") → 500 with a generic detail', async () => {
    const r = await app.inject('/api/_boom');
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('hunter2');
  });

  it('a body that fails its zod schema → 400 VALIDATION_FAILED with field errors', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/_typed',
      payload: { owner: { email: 'nope' } },
    });
    const body = r.json<{ code: string; errors: { path: string; code: string }[] }>();
    expect([r.statusCode, body.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(body.errors).toEqual([expect.objectContaining({ path: 'owner.email' })]);
  });
});
