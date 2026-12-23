import { Secret, TOTP } from 'otpauth';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../cli.js';
import { open, seal } from '../../shared/crypto.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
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
let owner: Auth;

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());
beforeEach(async () => {
  now = new Date('2026-12-23T12:00:00Z');
  await resetDb(db.prisma);
  t = await buildDbTestApp(db, { clock: () => now });
  owner = await completeSetup(t);
});
afterEach(() => t.close());

const post = (url: string, auth: Auth, payload?: Record<string, unknown>) =>
  t.app.inject({ method: 'POST', url, ...auth, ...(payload ? { payload } : {}) });
const login = (password: string, totp?: string) =>
  t.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: OWNER.email, password, ...(totp ? { totp } : {}) },
  });
const codeAt = (secret: string, at: Date) =>
  new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: at.getTime() });
const body = (r: { body: string }) =>
  JSON.parse(r.body) as { code: string; errors: { path: string }[] };
const later = (seconds: number) => {
  now = new Date(now.getTime() + seconds * 1000);
};

async function enableTotp(): Promise<string> {
  const { secret } = (await post('/api/auth/totp/enroll', owner)).json<{ secret: string }>();
  expect(
    (await post('/api/auth/totp/confirm', owner, { code: codeAt(secret, now) })).statusCode,
  ).toBe(204);
  return secret;
}

describe('seal/open (AES-256-GCM)', () => {
  const key = Buffer.alloc(32, 7);
  it('round-trips, and a flipped byte or another key throws', () => {
    const s = seal(key, 'JBSWY3DPEHPK3PXP');
    expect(open(key, s)).toBe('JBSWY3DPEHPK3PXP');
    const flipped = Buffer.from(s);
    flipped[flipped.length - 1] = (flipped.at(-1) ?? 0) ^ 1;
    expect(() => open(key, flipped)).toThrow();
    expect(() => open(Buffer.alloc(32, 8), s)).toThrow();
  });
  it('uses a fresh IV every time', () => {
    expect(Buffer.from(seal(key, 'x')).equals(seal(key, 'x'))).toBe(false);
  });
});

describe('TOTP', () => {
  it('enroll returns an otpauth URL; the secret is stored encrypted and is off until confirmed', async () => {
    const r = await post('/api/auth/totp/enroll', owner);
    const { otpauthUrl, secret } = r.json<{ otpauthUrl: string; secret: string }>();
    expect(otpauthUrl).toMatch(/^otpauth:\/\/totp\/.*secret=/);
    const user = await db.prisma.user.findFirstOrThrow();
    expect(Buffer.from(user.totpSecretEnc ?? []).toString('latin1')).not.toContain(secret);
    expect(user.totpEnabled).toBe(false);
  });

  it('confirm with a wrong code → 400 VALIDATION_FAILED at path code', async () => {
    await post('/api/auth/totp/enroll', owner);
    const r = await post('/api/auth/totp/confirm', owner, { code: '000000' });
    expect([r.statusCode, body(r).code, body(r).errors[0]?.path]).toEqual([
      400,
      'VALIDATION_FAILED',
      'code',
    ]);
  });

  it('enroll → confirm → login without totp → 401 TOTP_REQUIRED; with a code → 200', async () => {
    const secret = await enableTotp();
    const me = await t.app.inject({ url: '/api/auth/me', ...owner });
    expect(me.json()).toMatchObject({ totpEnabled: true });
    const bare = await login(OWNER.password);
    expect([bare.statusCode, body(bare).code]).toEqual([401, 'TOTP_REQUIRED']);
    later(30);
    expect((await login(OWNER.password, codeAt(secret, now))).statusCode).toBe(200);
  });

  it('the same TOTP code used twice → the second login is 401 INVALID_CREDENTIALS', async () => {
    const secret = await enableTotp();
    later(30);
    const code = codeAt(secret, now);
    expect((await login(OWNER.password, code)).statusCode).toBe(200);
    const replay = await login(OWNER.password, code);
    expect([replay.statusCode, body(replay).code]).toEqual([401, 'INVALID_CREDENTIALS']);
  });

  it('the confirm code cannot be replayed to log in', async () => {
    const { secret } = (await post('/api/auth/totp/enroll', owner)).json<{ secret: string }>();
    const code = codeAt(secret, now);
    await post('/api/auth/totp/confirm', owner, { code });
    expect((await login(OWNER.password, code)).statusCode).toBe(401);
  });

  it('wrong codes count toward the lockout', async () => {
    await enableTotp();
    for (let i = 0; i < 5; i++)
      expect((await login(OWNER.password, '000000')).statusCode).toBe(401);
    expect((await login(OWNER.password, '000000')).statusCode).toBe(429);
  });

  it('enroll while on → 409 CONFLICT; confirm without enroll → 409 CONFLICT', async () => {
    expect((await post('/api/auth/totp/confirm', owner, { code: '123456' })).statusCode).toBe(409);
    await enableTotp();
    const r = await post('/api/auth/totp/enroll', owner);
    expect([r.statusCode, body(r).code]).toEqual([409, 'CONFLICT']);
  });

  it('disable with a wrong password → 400 at path password; the right one turns it off', async () => {
    await enableTotp();
    const wrong = await post('/api/auth/totp/disable', owner, { password: 'wrong-password!' });
    expect([wrong.statusCode, body(wrong).errors[0]?.path]).toEqual([400, 'password']);
    expect(
      (await post('/api/auth/totp/disable', owner, { password: OWNER.password })).statusCode,
    ).toBe(204);
    const user = await db.prisma.user.findFirstOrThrow();
    expect([user.totpEnabled, user.totpSecretEnc]).toEqual([false, null]);
    const changes = await db.prisma.auditLog.findMany({
      where: { action: 'auth.totp.change' },
      orderBy: { at: 'asc' },
    });
    expect(changes.map((c) => c.diff)).toEqual([{ enabled: true }, { enabled: false }]);
    expect((await login(OWNER.password)).statusCode).toBe(200);
  });
});

describe('password change', () => {
  const NEW = 'a brand new passphrase';

  it('a wrong current password → 400 at path currentPassword', async () => {
    const r = await post('/api/auth/password', owner, {
      currentPassword: 'wrong-password!',
      newPassword: NEW,
    });
    expect([r.statusCode, body(r).code, body(r).errors[0]?.path]).toEqual([
      400,
      'VALIDATION_FAILED',
      'currentPassword',
    ]);
  });

  it('the right one → 204 with a new session; every old session is revoked', async () => {
    const other = authOf(await login(OWNER.password));
    const r = await post('/api/auth/password', owner, {
      currentPassword: OWNER.password,
      newPassword: NEW,
    });
    expect(r.statusCode).toBe(204);
    const fresh = authOf(r);
    const status = async (a: Auth) =>
      (await t.app.inject({ url: '/api/auth/me', ...a })).statusCode;
    expect([await status(owner), await status(other), await status(fresh)]).toEqual([
      401, 401, 200,
    ]);
    expect((await login(OWNER.password)).statusCode).toBe(401);
    expect((await login(NEW)).statusCode).toBe(200);
    const row = await db.prisma.auditLog.findFirstOrThrow({
      where: { action: 'auth.password.change' },
    });
    expect(JSON.stringify(row)).not.toContain(NEW);
  });
});

describe('`openglazier reset-password <email>`', () => {
  const io = (stdin: string, out: string[]) => ({
    prisma: db.prisma,
    clock: () => now,
    print: (s: string) => out.push(s),
    readStdin: () => Promise.resolve(stdin),
  });

  it('sets the password from stdin, signs every session out and clears the lockout', async () => {
    for (let i = 0; i < 6; i++) await login('wrong-password!');
    const out: string[] = [];
    expect(
      await runCli(['reset-password', 'OWNER@example.com'], io('a brand new passphrase\n', out)),
    ).toBe(0);
    expect((await t.app.inject({ url: '/api/auth/me', ...owner })).statusCode).toBe(401);
    expect((await login('a brand new passphrase')).statusCode).toBe(200);
  });

  it('refuses a short password and an unknown email', async () => {
    const out: string[] = [];
    expect(await runCli(['reset-password', OWNER.email], io('short\n', out))).toBe(1);
    expect(
      await runCli(['reset-password', 'nobody@example.com'], io('a brand new passphrase', out)),
    ).toBe(1);
    expect((await login(OWNER.password)).statusCode).toBe(200);
  });
});
