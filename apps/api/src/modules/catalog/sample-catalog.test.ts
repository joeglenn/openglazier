import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  solveById,
} from '@openglazier/core/design-modules';
import { EDGEWORK_KINDS } from '@openglazier/core/geometry';
import { Money } from '@openglazier/core/units';
import { priceSummary, snapshotOf, type PriceOptions } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createFsStorage } from '../../shared/storage/object-storage.js';
import { seedSampleCatalog } from './sample-catalog.js';
import { createCatalogService } from './service.js';

const OPTS: PriceOptions = {
  strategy: { kind: 'cost-plus', markupBp: 5_000n },
  minMarginBp: 2_500n,
  labourRatePerHour: Money.cents(8_500n),
};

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
  expect(a).toEqual({ suppliers: 5, glass: 4, profiles: 4, books: 2, lines: 61 });
  await seedSampleCatalog(db.prisma);
  expect(await counts(db.prisma)).toEqual(a);
});

it('every supplier name says SAMPLE, and both books are active', async () => {
  const names = (await db.prisma.supplier.findMany()).map((s) => s.name);
  expect(names.every((n) => n.startsWith('SAMPLE – '))).toBe(true);
  expect((await db.prisma.priceBook.findMany()).map((b) => b.status)).toEqual(['active', 'active']);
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

it('a SAMPLE install prices every shower, entrance and railing template with no MISSING_PRICE', async () => {
  await seedSampleCatalog(db.prisma);
  const storage = createFsStorage(await mkdtemp(join(tmpdir(), 'og-sample-')), Buffer.alloc(32));
  const catalog = snapshotOf(await createCatalogService(db.prisma, storage).activeBooks());
  const missing = (['shower', 'entrance', 'railing'] as const).flatMap((m) =>
    DESIGN_MODULES[m].templates().flatMap((t) => {
      const r = solveById(m, t.input, {
        rules: m === 'shower' ? SHOWER_DEFAULT_RULES : DESIGN_DEFAULT_RULES,
        catalog: GENERIC_SHOWER_CATALOG,
        units: 'imperial',
      });
      return priceSummary(r, catalog, OPTS).warnings.map(
        (w) => `${m}/${t.id}: ${JSON.stringify(w)}`,
      );
    }),
  );
  expect(catalog.source).toBe('price-books');
  expect(missing).toEqual([]);
});

it('an unknown SKU still shows MISSING_PRICE, never $0', async () => {
  const storage = createFsStorage(await mkdtemp(join(tmpdir(), 'og-sample-')), Buffer.alloc(32));
  const catalog = snapshotOf(await createCatalogService(db.prisma, storage).activeBooks());
  const t = DESIGN_MODULES.shower.templates()[0];
  if (!t) throw new Error('no shower template');
  const r = solveById('shower', t.input, {
    rules: SHOWER_DEFAULT_RULES,
    catalog: GENERIC_SHOWER_CATALOG,
    units: 'imperial',
  });
  const p = priceSummary(
    { ...r, hardware: [...r.hardware, { sku: 'NOT-A-SKU', qty: 2 }] },
    catalog,
    OPTS,
  );
  expect(p.warnings).toEqual([{ code: 'MISSING_PRICE', key: 'NOT-A-SKU' }]);
});

it('re-running on a glass-only SAMPLE install adds the extras book and touches nothing else', async () => {
  // The older seed: Prairie book only. Plus a real supplier's book the owner imported.
  const extras = await db.prisma.supplier.findUniqueOrThrow({
    where: { name: 'SAMPLE – Generic Hardware & Extras' },
  });
  await db.prisma.priceBook.deleteMany({ where: { supplierId: extras.id } });
  await db.prisma.supplier.delete({ where: { id: extras.id } });
  const real = await db.prisma.supplier.create({
    data: {
      name: 'SYNTHETIC real glass co',
      kind: 'glass',
      priceBooks: {
        create: {
          version: 3,
          status: 'active',
          effectiveFrom: new Date('2026-12-01T00:00:00Z'),
          lines: {
            create: [
              { targetKind: 'glass', targetKey: 'clear|3048', unit: 'sqft', costCents: 999n },
            ],
          },
        },
      },
    },
  });
  const before = await db.prisma.priceBookLine.findMany({ orderBy: { id: 'asc' } });
  await seedSampleCatalog(db.prisma);
  const after = await db.prisma.priceBookLine.findMany({ orderBy: { id: 'asc' } });
  expect(after.filter((l) => before.some((b) => b.id === l.id))).toEqual(before);
  expect(after.length - before.length).toBe(50);
  const books = await db.prisma.priceBook.findMany({ where: { supplierId: real.id } });
  expect(books.map((b) => [b.version, b.status])).toEqual([[3, 'active']]);
});
