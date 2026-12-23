import type {
  CutoutDefInputSchema,
  GlassProductInputSchema,
  HardwareItemInputSchema,
  HardwareStyleInputSchema,
  ImportProfileInputSchema,
  ItemCategoryInputSchema,
  SupplierInputSchema,
  TaxCodeInputSchema,
} from '@openglazier/contracts';
import {
  CutoutDefSchema,
  GlassProductSchema,
  MinBillableSchema,
  HardwareItemSchema,
  HardwareStyleSchema,
  ImportProfileSchema,
  ItemCategorySchema,
  PriceBookSchema,
  PriceBookSummarySchema,
  SupplierSchema,
  TargetKindSchema,
  TaxCodeSchema,
  type CutoutDef,
  type GlassProduct,
  type HardwareItem,
  type HardwareStyle,
  type ImportProfileDto,
  type ItemCategory,
  type PriceBookDto,
  type PriceBookSummary,
  type Supplier,
  type TaxCodeDto,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import type { PriceBook } from '@openglazier/pricing';
import { Prisma, type PrismaClient } from '@prisma/client';
import { dbConflicts } from '../../shared/db/conflicts.js';
import type { z } from 'zod';
import { audit, type Actor } from '../../shared/audit.js';
import { ConflictError, NotFoundError } from '../../shared/errors.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { isSampleSupplier } from './sample-catalog.js';

// Like the company logo: re-signed on every read.
const IMAGE_URL_TTL_S = 7 * 86_400;

/** One CRUD table with optimistic locking on `version`. */
export interface Resource<In, Out> {
  list(): Promise<Out[]>;
  create(data: In): Promise<Out>;
  update(id: string, version: number, data: In): Promise<Out>;
  remove(id: string): Promise<void>;
}

export { dbConflicts } from '../../shared/db/conflicts.js';

export function resource<Row, In, Out>(
  entity: string,
  toDto: (row: Row) => Out,
  db: {
    list: () => Promise<Row[]>;
    find: (id: string) => Promise<Row | null>;
    create: (data: In) => Promise<Row>;
    /** Must match on `{ id, version }` and increment `version`. */
    update: (id: string, version: number, data: In) => Promise<{ count: number }>;
    remove: (id: string) => Promise<{ count: number }>;
  },
): Resource<In, Out> {
  const found = async (id: string) => {
    const row = await db.find(id);
    if (row === null) throw new NotFoundError(entity, id);
    return row;
  };
  return {
    list: async () => (await db.list()).map(toDto),
    create: async (data) => toDto(await dbConflicts(db.create(data))),
    async update(id, version, data) {
      const { count } = await dbConflicts(db.update(id, version, data));
      const row = await found(id);
      if (count === 0) throw new ConflictError(`${entity} was changed by someone else; reload it.`);
      return toDto(row);
    },
    async remove(id) {
      if ((await dbConflicts(db.remove(id))).count === 0) throw new NotFoundError(entity, id);
    },
  };
}

const bump = { version: { increment: 1 } } as const;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const nullableJson = (v: unknown) => (v === null ? Prisma.DbNull : json(v));
const parser =
  <S extends z.ZodType>(schema: S) =>
  (row: unknown): z.output<S> =>
    schema.parse(row);

type In<S extends z.ZodType> = z.output<S>;

export interface CatalogService {
  suppliers: Resource<In<typeof SupplierInputSchema>, Supplier>;
  glassProducts: Resource<In<typeof GlassProductInputSchema>, GlassProduct>;
  hardware: Resource<In<typeof HardwareItemInputSchema>, HardwareItem>;
  cutouts: Resource<In<typeof CutoutDefInputSchema>, CutoutDef>;
  styles: Resource<In<typeof HardwareStyleInputSchema>, HardwareStyle>;
  taxCodes: Resource<In<typeof TaxCodeInputSchema>, TaxCodeDto>;
  /** `profile` is already validated by ImportProfileRules. */
  importProfiles: Resource<In<typeof ImportProfileInputSchema>, ImportProfileDto>;
  itemCategories: Resource<In<typeof ItemCategoryInputSchema>, ItemCategory>;
  /** `bytes` are already checked to be PNG or JPEG. */
  setItemCategoryImage(id: string, bytes: Uint8Array, mime: string): Promise<ItemCategory>;
  priceBooks(supplierId?: string): Promise<PriceBookSummary[]>;
  priceBook(id: string): Promise<PriceBookDto>;
  /** Every supplier's active book, ready for `priceDesign`, oldest supplier first. */
  activeBooks(): Promise<PriceBook[]>;
  /** Takes an active book out of pricing; `restore` makes a retired one active again. */
  retireBook(id: string, actor: Actor): Promise<PriceBookSummary>;
  restoreBook(id: string, actor: Actor): Promise<PriceBookSummary>;
}

export function createCatalogService(prisma: PrismaClient, storage: ObjectStorage): CatalogService {
  const byName = { orderBy: { name: 'asc' } } as const;
  const categoryDto = (row: { imageKey: string | null }) =>
    ItemCategorySchema.parse({
      ...row,
      imageUrl: row.imageKey && storage.signedUrl(row.imageKey, IMAGE_URL_TTL_S),
    });
  const setStatus = (id: string, to: 'active' | 'retired', actor: Actor) =>
    dbConflicts(
      prisma.$transaction(async (tx) => {
        const b = await tx.priceBook.findUnique({
          where: { id },
          include: { _count: { select: { lines: true } } },
        });
        if (b === null) throw new NotFoundError('Price book', id);
        const from = to === 'active' ? 'retired' : 'active';
        if (b.status !== from)
          throw new ConflictError(`This price book is ${b.status}, not ${from}.`);
        // The partial unique index also refuses a second active book if two restores race.
        const active = await tx.priceBook.count({
          where: { supplierId: b.supplierId, status: 'active' },
        });
        if (to === 'active' && active > 0) {
          throw new ConflictError('This supplier has an active price book; retire it first.');
        }
        const { count } = await tx.priceBook.updateMany({
          where: { id, status: from },
          data: { status: to },
        });
        if (count === 0) throw new ConflictError('This price book just changed; reload it.');
        await audit(tx, {
          action: to === 'active' ? 'pricebook.restore' : 'pricebook.retire',
          entity: 'price_book',
          entityId: id,
          diff: { supplierId: b.supplierId, version: b.version },
          ...actor,
        });
        return PriceBookSummarySchema.parse(bookDto({ ...b, status: to }, b._count.lines));
      }),
    );
  return {
    suppliers: resource('Supplier', parser(SupplierSchema), {
      list: () => prisma.supplier.findMany(byName),
      find: (id) => prisma.supplier.findUnique({ where: { id } }),
      create: (data) => prisma.supplier.create({ data }),
      update: (id, version, data) =>
        prisma.supplier.updateMany({ where: { id, version }, data: { ...data, ...bump } }),
      remove: (id) => prisma.supplier.deleteMany({ where: { id } }),
    }),

    glassProducts: resource('Glass product', parser(GlassProductSchema), {
      list: () =>
        prisma.glassProduct.findMany({
          orderBy: [{ glassType: 'asc' }, { thicknessTicks: 'asc' }],
        }),
      find: (id) => prisma.glassProduct.findUnique({ where: { id } }),
      create: (data) =>
        prisma.glassProduct.create({ data: { ...data, iguSpec: nullableJson(data.iguSpec) } }),
      update: (id, version, data) =>
        prisma.glassProduct.updateMany({
          where: { id, version },
          data: { ...data, iguSpec: nullableJson(data.iguSpec), ...bump },
        }),
      remove: (id) => prisma.glassProduct.deleteMany({ where: { id } }),
    }),

    hardware: resource('Hardware item', parser(HardwareItemSchema), {
      list: () => prisma.hardwareItem.findMany({ orderBy: { sku: 'asc' } }),
      find: (id) => prisma.hardwareItem.findUnique({ where: { id } }),
      create: (data) =>
        prisma.hardwareItem.create({ data: { ...data, geometry: json(data.geometry) } }),
      update: (id, version, data) =>
        prisma.hardwareItem.updateMany({
          where: { id, version },
          data: { ...data, geometry: json(data.geometry), ...bump },
        }),
      remove: (id) => prisma.hardwareItem.deleteMany({ where: { id } }),
    }),

    cutouts: resource('Cutout', parser(CutoutDefSchema), {
      list: () => prisma.cutoutDef.findMany(byName),
      find: (id) => prisma.cutoutDef.findUnique({ where: { id } }),
      create: (data) => prisma.cutoutDef.create({ data: { ...data, shape: json(data.shape) } }),
      update: (id, version, data) =>
        prisma.cutoutDef.updateMany({
          where: { id, version },
          data: { ...data, shape: json(data.shape), ...bump },
        }),
      remove: (id) => prisma.cutoutDef.deleteMany({ where: { id } }),
    }),

    styles: resource('Hardware style', parser(HardwareStyleSchema), {
      list: () => prisma.hardwareStyle.findMany(byName),
      find: (id) => prisma.hardwareStyle.findUnique({ where: { id } }),
      create: (data) =>
        prisma.hardwareStyle.create({ data: { ...data, mapping: json(data.mapping) } }),
      update: (id, version, data) =>
        prisma.hardwareStyle.updateMany({
          where: { id, version },
          data: { ...data, mapping: json(data.mapping), ...bump },
        }),
      remove: (id) => prisma.hardwareStyle.deleteMany({ where: { id } }),
    }),

    taxCodes: resource(
      'Tax code',
      (row: { rateBp: number }) => TaxCodeSchema.parse({ ...row, rateBp: String(row.rateBp) }),
      {
        list: () => prisma.taxCode.findMany({ orderBy: { code: 'asc' } }),
        find: (id) => prisma.taxCode.findUnique({ where: { id } }),
        create: (data) => prisma.taxCode.create({ data: { ...data, rateBp: Number(data.rateBp) } }),
        update: (id, version, data) =>
          prisma.taxCode.updateMany({
            where: { id, version },
            data: { ...data, rateBp: Number(data.rateBp), ...bump },
          }),
        remove: (id) => prisma.taxCode.deleteMany({ where: { id } }),
      },
    ),

    importProfiles: resource('Import profile', parser(ImportProfileSchema), {
      list: () => prisma.importProfile.findMany(byName),
      find: (id) => prisma.importProfile.findUnique({ where: { id } }),
      create: (data) =>
        prisma.importProfile.create({ data: { ...data, profile: json(data.profile) } }),
      update: (id, version, data) =>
        prisma.importProfile.updateMany({
          where: { id, version },
          data: { ...data, profile: json(data.profile), ...bump },
        }),
      remove: (id) => prisma.importProfile.deleteMany({ where: { id } }),
    }),

    itemCategories: resource('Item category', categoryDto, {
      list: () => prisma.itemCategory.findMany(byName),
      find: (id) => prisma.itemCategory.findUnique({ where: { id } }),
      create: (data) =>
        prisma.itemCategory.create({ data: { ...data, fields: json(data.fields) } }),
      update: (id, version, data) =>
        prisma.itemCategory.updateMany({
          where: { id, version },
          data: { ...data, fields: json(data.fields), ...bump },
        }),
      remove: (id) => prisma.itemCategory.deleteMany({ where: { id } }),
    }),

    async setItemCategoryImage(id, bytes, mime) {
      if ((await prisma.itemCategory.count({ where: { id } })) === 0) {
        throw new NotFoundError('Item category', id);
      }
      const { key } = await storage.put(bytes, mime);
      return categoryDto(
        await prisma.itemCategory.update({ where: { id }, data: { imageKey: key } }),
      );
    },

    async priceBooks(supplierId) {
      const rows = await prisma.priceBook.findMany({
        ...(supplierId === undefined ? {} : { where: { supplierId } }),
        orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
        include: { _count: { select: { lines: true } } },
      });
      return rows.map((b) => PriceBookSummarySchema.parse(bookDto(b, b._count.lines)));
    },

    async priceBook(id) {
      const b = await prisma.priceBook.findUnique({
        where: { id },
        include: { lines: { orderBy: [{ targetKind: 'asc' }, { targetKey: 'asc' }] } },
      });
      if (b === null) throw new NotFoundError('Price book', id);
      return PriceBookSchema.parse({
        ...bookDto(b, b.lines.length),
        lines: b.lines.map((l) => ({ ...l, cost: { cents: l.costCents.toString() } })),
      });
    },

    async activeBooks() {
      const rows = await prisma.priceBook.findMany({
        where: { status: 'active' },
        orderBy: { supplier: { createdAt: 'asc' } },
        include: {
          supplier: { select: { name: true, kind: true } },
          lines: { orderBy: [{ targetKind: 'asc' }, { targetKey: 'asc' }] },
        },
      });
      return rows.map((b) => {
        const min = MinBillableSchema.nullable().parse(b.minBillable);
        return {
          id: b.id,
          supplierId: b.supplierId,
          version: b.version,
          effectiveFrom: b.effectiveFrom,
          supplierKind: b.supplier.kind,
          ...(isSampleSupplier(b.supplier.name) ? { sample: true as const } : {}),
          ...(min ? { minBillable: min } : {}),
          lines: b.lines.map((l) => ({
            targetKind: TargetKindSchema.parse(l.targetKind),
            targetKey: l.targetKey,
            unit: l.unit,
            cost: Money.cents(l.costCents),
          })),
        };
      });
    },

    retireBook: (id, actor) => setStatus(id, 'retired', actor),
    restoreBook: (id, actor) => setStatus(id, 'active', actor),
  };
}

const bookDto = (
  b: {
    id: string;
    supplierId: string;
    version: number;
    status: string;
    effectiveFrom: Date;
    sourceImportRunId: string | null;
    minBillable: Prisma.JsonValue;
  },
  lineCount: number,
) => ({ ...b, effectiveFrom: b.effectiveFrom.toISOString(), lineCount });
