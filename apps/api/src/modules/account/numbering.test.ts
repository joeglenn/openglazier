import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { next } from './numbering.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db?.stop());

describe('next(tx, kind)', () => {
  it('50 concurrent calls give 50 distinct, contiguous numbers', async () => {
    const got = await Promise.all(
      Array.from({ length: 50 }, () => db.prisma.$transaction((tx) => next(tx, 'QUOTE'))),
    );
    expect(new Set(got).size).toBe(50);
    expect([...got].sort()).toEqual(
      Array.from({ length: 50 }, (_, i) => `Q-${String(i + 1).padStart(6, '0')}`),
    );
  });

  it('a number taken in a rolled-back transaction is reused', async () => {
    await expect(
      db.prisma.$transaction(async (tx) => {
        await next(tx, 'INVOICE');
        throw new Error('rollback');
      }),
    ).rejects.toThrow();
    expect(await db.prisma.$transaction((tx) => next(tx, 'INVOICE'))).toBe('INV-000001');
  });

  it('seeds a prefix for every kind', async () => {
    const got = await db.prisma.$transaction(async (tx) => [
      await next(tx, 'JOB'),
      await next(tx, 'PO'),
    ]);
    expect(got).toEqual(['J-000001', 'PO-000001']);
  });
});
