import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createSessionStore, csrfFor, type SessionStore } from './sessions.js';

let db: TestDb;
let store: SessionStore;
let userId: string;
const meta = { ip: '127.0.0.1', userAgent: 'vitest' };
const now = new Date('2026-12-23T12:00:00Z');
const DAY = 86_400_000;

beforeAll(async () => {
  db = await startTestDb();
  store = createSessionStore(db.prisma);
  userId = (
    await db.prisma.user.create({ data: { email: 'owner@example.com', passwordHash: 'x' } })
  ).id;
});
afterAll(() => db.stop());
beforeEach(async () => {
  await db.prisma.session.deleteMany();
});

const create = () => db.prisma.$transaction((tx) => store.create(tx, userId, meta, now));

describe('SessionStore', () => {
  it('stores only the sha256 of the token; csrf is bound to the token', async () => {
    const { token, csrf } = await create();
    const row = await db.prisma.session.findFirstOrThrow();
    expect(row.idHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(csrf).toBe(csrfFor(token));
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  });

  it('survives a new store instance (app restart)', async () => {
    const { token } = await create();
    expect(await createSessionStore(db.prisma).read(token, now)).toMatchObject({ userId });
  });

  it('slides expiry only when last_seen_at is more than 60 s old', async () => {
    const { token } = await create();
    const soon = new Date(now.getTime() + 30_000);
    expect((await store.read(token, soon))?.expiresAt).toEqual(new Date(now.getTime() + 30 * DAY));
    const later = new Date(now.getTime() + 61_000);
    expect((await store.read(token, later))?.expiresAt).toEqual(
      new Date(later.getTime() + 30 * DAY),
    );
  });

  it('an expired session reads as null and is swept', async () => {
    const { token } = await create();
    const later = new Date(now.getTime() + 31 * DAY);
    expect(await store.read(token, later)).toBeNull();
    expect(await store.sweep(later)).toBe(1);
    expect(await db.prisma.session.count()).toBe(0);
  });

  it('destroy removes the session; an unknown token reads as null', async () => {
    const { token } = await create();
    await store.destroy(token);
    expect(await store.read(token, now)).toBeNull();
    expect(await store.read('nope', now)).toBeNull();
  });
});
