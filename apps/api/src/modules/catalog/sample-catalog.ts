import {
  bowRiverProfile,
  chinookProfile,
  ImportProfileRules,
  northlineProfile,
  prairieProfile,
  type ImportProfile,
} from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';

// SAMPLE data for a fresh install and the tests. TODO(real-data): real suppliers replace these.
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
  { targetKind: 'process', targetKey: 'edge:pencil-polish', unit: 'linft', costCents: 205n },
  { targetKind: 'process', targetKey: 'hole:upto-1in', unit: 'each', costCents: 810n },
  { targetKind: 'process', targetKey: 'hole:1in-2in', unit: 'each', costCents: 1_210n },
  { targetKind: 'process', targetKey: 'notch:hinge', unit: 'each', costCents: 1_100n },
  { targetKind: 'process', targetKey: 'cutout:outlet', unit: 'each', costCents: 3_100n },
  { targetKind: 'process', targetKey: 'clip:corner', unit: 'each', costCents: 575n },
];

/**
 * The SAMPLE catalogue: four suppliers with their SYNTHETIC import profiles, SAMPLE glass and one
 * active Prairie price book. Idempotent; it never overwrites rows the owner has edited.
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
    if ((await tx.priceBook.count({ where: { supplierId: prairie } })) === 0) {
      await tx.priceBook.create({
        data: {
          supplierId: prairie,
          version: 1,
          status: 'active',
          effectiveFrom: new Date('2026-07-01T00:00:00Z'),
          minBillable: { minSqftQuarters: 12, roundUpToQuarter: true },
          lines: { createMany: { data: [...PRAIRIE_V1] } },
        },
      });
    }
  });
}
