import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audit } from './audit.js';
import { startTestDb, type TestDb } from './db/test-db.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

describe('audit', () => {
  it('writes one row inside the caller’s transaction', async () => {
    await db.prisma.$transaction((tx) =>
      audit(tx, {
        action: 'settings.domain.update',
        entity: 'instance_settings',
        entityId: '1',
        diff: { domain: 'shop.example.com' },
        actorId: null,
        ip: '10.0.0.2',
      }),
    );
    expect(await db.prisma.auditLog.findFirstOrThrow()).toMatchObject({
      action: 'settings.domain.update',
      diff: { domain: 'shop.example.com' },
      ip: '10.0.0.2',
    });
  });

  it('audit rows roll back with their transaction', async () => {
    await db.prisma.auditLog.deleteMany();
    await expect(
      db.prisma.$transaction(async (tx) => {
        await audit(tx, {
          action: 'settings.company.update',
          entity: 'company_profile',
          entityId: '1',
        });
        throw new Error('x');
      }),
    ).rejects.toThrow('x');
    expect(await db.prisma.auditLog.count()).toBe(0);
  });
});
