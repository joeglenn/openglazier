import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../../app.js';
import { registerRateLimit } from './rate-limit.js';

const config = { trustedProxies: ['127.0.0.1/32', '::1/128'], plainHttpClients: [] };
const app = createServer(pino({ level: 'silent' }));

beforeAll(async () => {
  // As buildApp does it: not awaited, with the routes in plugins registered after it.
  void registerRateLimit(app, config);
  void app.register((scope, _opts, done) => {
    scope.get(
      '/api/_limited',
      { config: { rateLimit: { max: 1, timeWindow: '1 minute' } } },
      () => ({
        ok: true,
      }),
    );
    scope.get('/api/_open', () => ({ ok: true }));
    done();
  });
  await app.ready();
});
afterAll(() => app.close());

// Inject comes from 127.0.0.1, a trusted proxy, so X-Forwarded-For names the client.
const hit = (url: string, client: string) =>
  app.inject({ method: 'GET', url, headers: { 'x-forwarded-for': client } });

describe('registerRateLimit', () => {
  it('the second call over the limit is a 429 problem with Retry-After', async () => {
    const res = [
      await hit('/api/_limited', '203.0.113.7'),
      await hit('/api/_limited', '203.0.113.7'),
    ];
    expect(res.map((r) => r.statusCode)).toEqual([200, 429]);
    expect(res[1]?.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res[1]?.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });
    expect(Number(res[1]?.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts per client IP, and routes without a limit are not limited', async () => {
    expect((await hit('/api/_limited', '203.0.113.8')).statusCode).toBe(200);
    for (let i = 0; i < 3; i++) {
      expect((await hit('/api/_open', '203.0.113.7')).statusCode).toBe(200);
    }
  });
});
