import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { RFC6598_CIDR } from '../../shared/http/client-ip.js';
import {
  OWNER,
  authOf,
  buildDbTestApp,
  completeSetup,
  resetDb,
  type Auth,
  type DbTestApp,
} from '../../test-app.js';

let db: TestDb;
let t: DbTestApp;
let now: Date;
const tailnetHost = RFC6598_CIDR.replace(/0\/\d+$/, '1');

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());
beforeEach(async () => {
  now = new Date('2026-12-23T12:00:00Z');
  await resetDb(db.prisma);
  t = await buildDbTestApp(db, { clock: () => now });
  await completeSetup(t);
});
afterEach(() => t.close());

const login = (
  email: string,
  password: string,
  opts: {
    remoteAddress?: string;
    headers?: Record<string, string>;
    cookies?: Record<string, string>;
  } = {},
) =>
  t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password }, ...opts });
const me = (auth: Partial<Auth>) => t.app.inject({ url: '/api/auth/me', ...auth });
const code = (r: { body: string }) => (JSON.parse(r.body) as { code: string }).code;

describe('POST /api/auth/login', () => {
  it('right password → 200 {email} and cookies; /me → 200 {email, totpEnabled:false}', async () => {
    const r = await login('Owner@Example.com', OWNER.password);
    expect([r.statusCode, r.json()]).toEqual([200, { email: OWNER.email }]);
    expect((await me(authOf(r))).json()).toEqual({ email: OWNER.email, totpEnabled: false });
  });

  it('wrong password and unknown email → 401 INVALID_CREDENTIALS', async () => {
    const wrong = await login(OWNER.email, 'wrong-password!');
    const unknown = await login('nobody@example.com', OWNER.password);
    expect([wrong.statusCode, code(wrong), unknown.statusCode, code(unknown)]).toEqual([
      401,
      'INVALID_CREDENTIALS',
      401,
      'INVALID_CREDENTIALS',
    ]);
  });

  it('5 wrong passwords, then the 6th try in 15 min → 429 TOO_MANY_ATTEMPTS with Retry-After', async () => {
    for (let i = 0; i < 5; i++)
      expect((await login(OWNER.email, 'wrong-password!')).statusCode).toBe(401);
    const r = await login(OWNER.email, OWNER.password);
    expect([r.statusCode, code(r)]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
    expect(Number(r.headers['retry-after'])).toBe(900);
    now = new Date(now.getTime() + 15 * 60_000);
    expect((await login(OWNER.email, OWNER.password)).statusCode).toBe(200);
  });

  it('locks per email across IPs, and per IP across emails', async () => {
    for (let i = 1; i <= 5; i++)
      await login(OWNER.email, 'wrong-password!', { remoteAddress: `10.0.0.${i}` });
    expect(
      (await login(OWNER.email, OWNER.password, { remoteAddress: '10.0.0.9' })).statusCode,
    ).toBe(429);
    for (let i = 1; i <= 5; i++)
      await login(`x${i}@example.com`, 'nope', { remoteAddress: '10.9.9.9' });
    expect(
      (await login('other@example.com', 'nope', { remoteAddress: '10.9.9.9' })).statusCode,
    ).toBe(429);
  });

  it('concurrent wrong guesses cannot get past the limit', async () => {
    const all = await Promise.all(
      Array.from({ length: 12 }, () => login(OWNER.email, 'wrong-password!')),
    );
    expect(all.filter((r) => r.statusCode === 401)).toHaveLength(5);
  });

  it('a successful login resets the counter', async () => {
    for (let i = 0; i < 4; i++) await login(OWNER.email, 'wrong-password!');
    expect((await login(OWNER.email, OWNER.password)).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) await login(OWNER.email, 'wrong-password!');
    expect((await login(OWNER.email, OWNER.password)).statusCode).toBe(200);
  });

  it('plain HTTP from a public IP → 403 HTTPS_REQUIRED, even with a spoofed X-Forwarded-Proto', async () => {
    const r = await login(OWNER.email, OWNER.password, {
      remoteAddress: '203.0.113.9',
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect([r.statusCode, code(r)]).toEqual([403, 'HTTPS_REQUIRED']);
    const viaProxy = await login(OWNER.email, OWNER.password, {
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '8.8.8.8' },
    });
    expect(viaProxy.statusCode).toBe(403);
  });

  it('plain HTTP from the tailnet → 200 and a cookie without Secure', async () => {
    const r = await login(OWNER.email, OWNER.password, { remoteAddress: tailnetHost });
    expect(r.statusCode).toBe(200);
    expect(r.cookies.find((c) => c.name === 'og_session')?.secure).toBeFalsy();
  });

  it('HTTPS via Caddy → the cookie is Secure', async () => {
    const r = await login(OWNER.email, OWNER.password, {
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '8.8.8.8' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.cookies.find((c) => c.name === 'og_session')?.secure).toBe(true);
  });

  it('a cross-origin login → 403 ORIGIN_MISMATCH', async () => {
    const r = await login(OWNER.email, OWNER.password, {
      headers: { origin: 'https://evil.example' },
    });
    expect([r.statusCode, code(r)]).toEqual([403, 'ORIGIN_MISMATCH']);
  });

  it('login rotates the session: the cookie sent with the login stops working', async () => {
    const first = authOf(await login(OWNER.email, OWNER.password));
    const second = authOf(await login(OWNER.email, OWNER.password, { cookies: first.cookies }));
    expect((await me(first)).statusCode).toBe(401);
    expect((await me(second)).statusCode).toBe(200);
  });
});

describe('session routes', () => {
  it('/me without a session → 401 UNAUTHENTICATED', async () => {
    const r = await me({});
    expect([r.statusCode, code(r)]).toEqual([401, 'UNAUTHENTICATED']);
  });

  it('an expired session → 401', async () => {
    const auth = authOf(await login(OWNER.email, OWNER.password));
    now = new Date(now.getTime() + 31 * 86_400_000);
    expect((await me(auth)).statusCode).toBe(401);
  });

  it('logout without x-csrf-token → 403 CSRF_FAILED; a wrong token too', async () => {
    const auth = authOf(await login(OWNER.email, OWNER.password));
    const none = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: auth.cookies,
    });
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: auth.cookies,
      headers: { 'x-csrf-token': 'x'.repeat(43) },
    });
    expect([none.statusCode, code(none), wrong.statusCode]).toEqual([403, 'CSRF_FAILED', 403]);
  });

  it('logout → 204 and cleared cookies; the old cookie then gets 401 on /me', async () => {
    const auth = authOf(await login(OWNER.email, OWNER.password));
    const out = await t.app.inject({ method: 'POST', url: '/api/auth/logout', ...auth });
    expect(out.statusCode).toBe(204);
    expect(out.cookies.find((c) => c.name === 'og_session')?.maxAge).toBe(0);
    expect((await me(auth)).statusCode).toBe(401);
  });
});
