import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../db/test-db.js';
import { DomainError, ValidationError } from '../errors.js';
import { idempotent } from './idempotency.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

const NOW = new Date('2027-03-01T18:00:00.000Z');
const DAY = 86_400_000;

/** The effect: one crew member row named after the request, so the test can count effects. */
const addCrew = (scope: string, key: string | undefined, name: string, now = NOW) =>
  idempotent(db.prisma, { scope, key, request: { name }, now, ttlDays: 30 }, async (tx) => {
    const c = await tx.crewMember.create({ data: { name, color: '#123456' } });
    return { status: 201, body: { id: c.id, name } };
  });
const count = (name: string) => db.prisma.crewMember.count({ where: { name } });

describe('idempotent()', () => {
  it('the same key and body twice runs the effect once and replays status + body (Review Focus 4)', async () => {
    const key = randomUUID();
    const a = await addCrew('owner', key, 'once');
    const b = await addCrew('owner', key, 'once');
    expect(a.replayed).toBe(false);
    expect(b).toEqual({ ...a, replayed: true });
    expect(await count('once')).toBe(1);
  });

  it('two concurrent calls with one key: one effect, both get the same answer', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([
      addCrew('owner', key, 'race'),
      addCrew('owner', key, 'race'),
    ]);
    expect(a.body).toEqual(b.body);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await count('race')).toBe(1);
  });

  it('the same raw key in two scopes counts as two keys', async () => {
    const key = randomUUID();
    await addCrew('owner', key, 'scoped-owner');
    const crew = await addCrew('crew:x', key, 'scoped-crew');
    expect(crew.replayed).toBe(false);
  });

  it('the same key with a different body is 422 IDEMPOTENCY_KEY_REUSED; a missing or non-uuid key is 400', async () => {
    const key = randomUUID();
    await addCrew('owner', key, 'first');
    const reused = await addCrew('owner', key, 'second').catch((e: unknown) => e);
    expect(reused).toBeInstanceOf(DomainError);
    expect(reused).toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await count('second')).toBe(0);
    for (const k of [undefined, 'not-a-uuid']) {
      const missing = await addCrew('owner', k, 'nokey').catch((e: unknown) => e);
      expect(missing).toBeInstanceOf(ValidationError);
      expect(missing).toMatchObject({
        status: 400,
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        issues: [{ path: ['idempotency-key'] }],
      });
    }
    expect(await count('nokey')).toBe(0);
  });

  it('a thrown error stores no key, so a corrected resend runs', async () => {
    const key = randomUUID();
    const failed = await idempotent(
      db.prisma,
      { scope: 'owner', key, request: { name: 'retry' }, now: NOW, ttlDays: 30 },
      async (tx) => {
        await tx.crewMember.create({ data: { name: 'retry', color: '#123456' } });
        throw new Error('boom');
      },
    ).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(Error);
    expect(await count('retry')).toBe(0);
    expect((await addCrew('owner', key, 'retry')).replayed).toBe(false);
    expect(await count('retry')).toBe(1);
  });

  it('the key lives ttlDays: the hourly sweep deletes it then, and a later resend runs again', async () => {
    const key = randomUUID();
    await addCrew('owner', key, 'ttl');
    const row = await db.prisma.idempotencyKey.findUniqueOrThrow({
      where: { key: `owner:${key}` },
    });
    expect(row.expiresAt).toEqual(new Date(NOW.getTime() + 30 * DAY));
    const later = new Date(NOW.getTime() + 30 * DAY);
    // The sweep main.ts runs every hour.
    await db.prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lte: later } } });
    await db.prisma.crewMember.deleteMany({ where: { name: 'ttl' } });
    expect((await addCrew('owner', key, 'ttl', later)).replayed).toBe(false);
  });
});
