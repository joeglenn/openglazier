import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, resetDb, type DbTestApp } from '../../test-app.js';
import { runCli } from '../../cli.js';
import { createSetupService } from './setup.service.js';
import { createSessionStore } from './sessions.js';

let db: TestDb;
let t: DbTestApp;
let token: string;
let now = new Date('2026-12-23T12:00:00Z');

const setupService = (prisma: PrismaClient) =>
  createSetupService(prisma, createSessionStore(prisma), () => now);

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());
beforeEach(async () => {
  now = new Date('2026-12-23T12:00:00Z');
  await resetDb(db.prisma);
  t = await buildDbTestApp(db, { clock: () => now });
  token = (await setupService(db.prisma).ensureSetupToken()) ?? '';
});
afterEach(() => t.close());

const valid = () => ({
  setupToken: token,
  owner: { email: 'Owner@Example.com', password: 'correct horse battery' },
  company: { name: 'Example Glass Co' },
  domain: 'shop.example.com',
});

const postSetup = (
  body: unknown,
  opts: { headers?: Record<string, string>; remoteAddress?: string } = {},
) =>
  t.app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: body as Record<string, unknown>,
    ...opts,
  });

describe('POST /api/setup', () => {
  it('status is false before setup and true after', async () => {
    expect((await t.app.inject('/api/setup/status')).json()).toEqual({ configured: false });
    const r = await t.app.inject('/api/auth/me');
    expect([r.statusCode, r.json<{ code: string }>().code]).toEqual([409, 'SETUP_REQUIRED']);
    await postSetup(valid());
    expect((await t.app.inject('/api/setup/status')).json()).toEqual({ configured: true });
  });

  it('a wrong setup token → 403 INVALID_SETUP_TOKEN', async () => {
    const r = await postSetup({ ...valid(), setupToken: 'nope' });
    expect([r.statusCode, r.json<{ code: string }>().code]).toEqual([403, 'INVALID_SETUP_TOKEN']);
  });

  it('a token older than 24 h → 403 INVALID_SETUP_TOKEN', async () => {
    now = new Date(now.getTime() + 24 * 3_600_000 + 1_000);
    const r = await postSetup(valid());
    expect([r.statusCode, r.json<{ code: string }>().code]).toEqual([403, 'INVALID_SETUP_TOKEN']);
  });

  it('a valid setup → 201 {email}, both cookies, and the owner, company and domain rows', async () => {
    const r = await postSetup(valid());
    expect([r.statusCode, r.json()]).toEqual([201, { email: 'owner@example.com' }]);
    expect(r.cookies.map((c) => c.name).sort()).toEqual(['og_csrf', 'og_session']);
    expect(r.cookies.find((c) => c.name === 'og_session')?.httpOnly).toBe(true);
    expect(r.cookies.find((c) => c.name === 'og_csrf')?.httpOnly).toBeFalsy();
    const user = await db.prisma.user.findFirstOrThrow();
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await db.prisma.companyProfile.findFirstOrThrow()).toMatchObject({
      name: 'Example Glass Co',
      units: 'imperial',
      timezone: 'America/Edmonton',
    });
    expect(await db.prisma.instanceSettings.findFirstOrThrow()).toMatchObject({
      domain: 'shop.example.com',
      publicBaseUrl: 'https://shop.example.com',
      setupTokenHash: '',
    });
  });

  it('two concurrent setups → exactly one 201, the other 409 ALREADY_CONFIGURED', async () => {
    const [a, b] = await Promise.all([postSetup(valid()), postSetup(valid())]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    const loser = a.statusCode === 409 ? a : b;
    expect(loser.json<{ code: string }>().code).toBe('ALREADY_CONFIGURED');
    expect(await db.prisma.user.count()).toBe(1);
  });

  it('a password shorter than 12 characters → 400 with the field path owner.password', async () => {
    const r = await postSetup({ ...valid(), owner: { email: 'o@example.com', password: 'short' } });
    expect(r.statusCode).toBe(400);
    expect(r.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('owner.password');
  });

  it('a cross-origin POST /api/setup → 403 ORIGIN_MISMATCH; same origin is fine', async () => {
    const evil = await postSetup(valid(), {
      headers: { origin: 'https://evil.example', host: 'shop.example.com' },
    });
    expect([evil.statusCode, evil.json<{ code: string }>().code]).toEqual([403, 'ORIGIN_MISMATCH']);
    const same = await postSetup(valid(), {
      headers: { origin: 'http://shop.example.com', host: 'shop.example.com:80' },
    });
    expect(same.statusCode).toBe(201);
  });

  it('plain HTTP from a public IP → 403 HTTPS_REQUIRED', async () => {
    const r = await postSetup(valid(), { remoteAddress: '203.0.113.9' });
    expect([r.statusCode, r.json<{ code: string }>().code]).toEqual([403, 'HTTPS_REQUIRED']);
  });
});

describe('setup token', () => {
  it('a new token replaces the old one', async () => {
    const old = token;
    token = (await setupService(db.prisma).ensureSetupToken()) ?? '';
    expect((await postSetup({ ...valid(), setupToken: old })).statusCode).toBe(403);
    expect((await postSetup(valid())).statusCode).toBe(201);
  });

  it('is null once configured', async () => {
    await postSetup(valid());
    expect(await setupService(db.prisma).ensureSetupToken()).toBeNull();
  });

  it('`openglazier setup-token` prints a working token, then refuses once configured', async () => {
    const out: string[] = [];
    const io = {
      prisma: db.prisma,
      clock: () => now,
      print: (s: string) => out.push(s),
      readStdin: () => Promise.resolve(''),
    };
    expect(await runCli(['setup-token'], io)).toBe(0);
    token = out.at(-1) ?? '';
    expect((await postSetup(valid())).statusCode).toBe(201);
    expect(await runCli(['setup-token'], io)).toBe(1);
    expect(out.at(-1)).toMatch(/already configured/);
  });
});
