import { EDGEWORK_KINDS } from '@openglazier/core/geometry';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { seedSampleCatalog } from './sample-catalog.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

const counts = async (p: PrismaClient) => ({
  suppliers: await p.supplier.count(),
  glass: await p.glassProduct.count(),
  profiles: await p.importProfile.count(),
  books: await p.priceBook.count(),
  lines: await p.priceBookLine.count(),
});

it('is idempotent: running it twice gives the same row counts', async () => {
  await seedSampleCatalog(db.prisma);
  const a = await counts(db.prisma);
  expect(a).toEqual({ suppliers: 4, glass: 4, profiles: 4, books: 1, lines: 11 });
  await seedSampleCatalog(db.prisma);
  expect(await counts(db.prisma)).toEqual(a);
});

it('every supplier name says SAMPLE, and the one book is active', async () => {
  const names = (await db.prisma.supplier.findMany()).map((s) => s.name);
  expect(names.every((n) => n.startsWith('SAMPLE – '))).toBe(true);
  expect((await db.prisma.priceBook.findFirstOrThrow()).status).toBe('active');
});

it('the SAMPLE book prices edges by the engine keys, so a pencil edge is not MISSING_PRICE', async () => {
  const lines = await db.prisma.priceBookLine.findMany({
    where: { targetKey: { startsWith: 'edge:' } },
  });
  const kinds: readonly string[] = EDGEWORK_KINDS;
  expect(
    lines.map((l) => l.targetKey).filter((k) => !kinds.includes(k.slice('edge:'.length))),
  ).toEqual([]);
  expect(lines.map((l) => l.targetKey)).toContain('edge:pencil');
});
