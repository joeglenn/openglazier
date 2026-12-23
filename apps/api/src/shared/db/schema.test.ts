import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './test-db.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db?.stop());

describe('schema v1', () => {
  it('migrates an empty database', async () => {
    const rows = await db.prisma.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*)::bigint AS n FROM information_schema.tables WHERE table_name IN ('users','sessions','instance_settings')`;
    expect(rows[0]?.n).toBe(3n);
  });

  it('refuses a second owner', async () => {
    await db.prisma.user.create({ data: { email: 'a@x.ca', passwordHash: 'h' } });
    await expect(
      db.prisma.user.create({ data: { email: 'b@x.ca', passwordHash: 'h' } }),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('refuses an owner row with singleton = false', async () => {
    await expect(
      db.prisma
        .$executeRaw`INSERT INTO users (id, email, password_hash, singleton, updated_at) VALUES (gen_random_uuid(), 'c@x.ca', 'h', false, now())`,
    ).rejects.toThrow(/check constraint/);
  });
});
