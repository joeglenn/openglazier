import {
  bowRiverProfile,
  chinookProfile,
  ImportProfileRules,
  northlineProfile,
  prairieProfile,
  SAMPLE_BOOK,
  type ImportProfile,
} from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';

// SAMPLE data for a fresh install and the tests. TODO(real-data): real suppliers replace these.

/**
 * A SAMPLE supplier (made-up prices): the seed names each one `SAMPLE – …` and finds it by that
 * unique name. Renaming one away from the prefix makes its prices count as real.
 */
export const isSampleSupplier = (name: string): boolean => name.startsWith('SAMPLE – ');
const SUPPLIERS = [
  {
    name: 'SAMPLE – Prairie Glass Supply',
    kind: 'glass',
    profile: ['SYNTHETIC – Prairie glass grid', prairieProfile],
  },
  {
    name: 'SAMPLE – Northline Hardware',
    kind: 'hardware',
    profile: ['SYNTHETIC – Northline hardware', northlineProfile],
  },
  {
    name: 'SAMPLE – Bow River Glass & Mirror',
    kind: 'glass',
    profile: ['SYNTHETIC – Bow River metric book', bowRiverProfile],
  },
  {
    name: 'SAMPLE – Chinook Shower Hardware',
    kind: 'hardware',
    profile: ['SYNTHETIC – Chinook dealer net PDF', chinookProfile],
  },
] as const satisfies readonly {
  name: string;
  kind: 'glass' | 'hardware';
  profile: readonly [string, ImportProfile];
}[];

const IN_8 = 1016; // 1/8" in ticks
const GLASS = [
  { glassType: 'clear', thicknessTicks: 3 * IN_8, lowIron: false },
  { glassType: 'clear', thicknessTicks: 4 * IN_8, lowIron: false },
  { glassType: 'low-iron', thicknessTicks: 3 * IN_8, lowIron: true },
  { glassType: 'low-iron', thicknessTicks: 4 * IN_8, lowIron: true },
];

/** Last quarter's SAMPLE Prairie prices, so a first import of the fixture sheet shows a real diff. */
const PRAIRIE_V1: readonly Omit<Prisma.PriceBookLineCreateManyPriceBookInput, 'id'>[] = [
  { targetKind: 'glass', targetKey: 'clear|3048', unit: 'sqft', costCents: 1_120n },
  { targetKind: 'glass', targetKey: 'clear|4064', unit: 'sqft', costCents: 2_610n },
  { targetKind: 'glass', targetKey: 'low-iron|3048', unit: 'sqft', costCents: 2_375n },
  { targetKind: 'glass', targetKey: 'low-iron|4064', unit: 'sqft', costCents: 3_440n },
  { targetKind: 'process', targetKey: 'edge:flat-polish', unit: 'linft', costCents: 235n },
  { targetKind: 'process', targetKey: 'edge:pencil', unit: 'linft', costCents: 205n },
  { targetKind: 'process', targetKey: 'hole:upto-1in', unit: 'each', costCents: 810n },
  { targetKind: 'process', targetKey: 'hole:1in-2in', unit: 'each', costCents: 1_210n },
  { targetKind: 'process', targetKey: 'notch:hinge', unit: 'each', costCents: 1_100n },
  { targetKind: 'process', targetKey: 'cutout:outlet', unit: 'each', costCents: 3_100n },
  { targetKind: 'process', targetKey: 'clip:corner', unit: 'each', costCents: 575n },
];

const EXTRAS_NAME = 'SAMPLE – Generic Hardware & Extras';
/** SAMPLE prices for what Prairie leaves out: the generic hardware, 1/4" and 3/4" glass, notches. */
const EXTRAS_V1 = SAMPLE_BOOK.lines
  .filter(
    (l) => !PRAIRIE_V1.some((p) => p.targetKind === l.targetKind && p.targetKey === l.targetKey),
  )
  .map((l) => ({
    targetKind: l.targetKind,
    targetKey: l.targetKey,
    unit: l.unit,
    costCents: l.cost.cents,
  }));

/**
 * The SAMPLE catalogue: four suppliers with their SYNTHETIC import profiles, SAMPLE glass, one
 * active Prairie price book, and a fifth SAMPLE supplier with an extras book (no key in both, so
 * merge order never matters). Idempotent: a supplier that already has a book is skipped, so
 * re-running it on an older SAMPLE install only adds the extras book and never overwrites rows the
 * owner has edited.
 */
export async function seedSampleCatalog(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const ids: string[] = [];
    for (const { name, kind, profile } of SUPPLIERS) {
      const { id } = await tx.supplier.upsert({
        where: { name },
        create: { name, kind },
        update: {},
      });
      ids.push(id);
      const [profileName, rules] = profile;
      await tx.importProfile.upsert({
        where: { name: profileName },
        // The row holds id, supplier and version; parsing drops the profile's own.
        create: { name: profileName, supplierId: id, profile: ImportProfileRules.parse(rules) },
        update: {},
      });
    }
    const prairie = ids[0] ?? '';
    for (const g of GLASS) {
      const { glassType, thicknessTicks } = g;
      await tx.glassProduct.upsert({
        where: {
          supplierId_glassType_thicknessTicks: { supplierId: prairie, glassType, thicknessTicks },
        },
        create: { supplierId: prairie, tempered: true, ...g },
        update: {},
      });
    }
    const extras = await tx.supplier.upsert({
      where: { name: EXTRAS_NAME },
      create: { name: EXTRAS_NAME, kind: 'hardware' },
      update: {},
    });
    const books = [
      [prairie, { minSqftQuarters: 12, roundUpToQuarter: true }, PRAIRIE_V1],
      [extras.id, undefined, EXTRAS_V1],
    ] as const;
    for (const [supplierId, minBillable, lines] of books) {
      if ((await tx.priceBook.count({ where: { supplierId } })) > 0) continue;
      await tx.priceBook.create({
        data: {
          supplierId,
          version: 1,
          status: 'active',
          effectiveFrom: new Date('2026-07-01T00:00:00Z'),
          ...(minBillable ? { minBillable } : {}),
          lines: { createMany: { data: [...lines] } },
        },
      });
    }
  });
}
