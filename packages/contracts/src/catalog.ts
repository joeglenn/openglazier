import { z } from 'zod';

/** Zod mirror of docs/contracts/catalog.md v1. Routes are relative to `/api`. */

export const SHEET_MAX_BYTES = 10 * 1024 * 1024;

const Id = z.uuid();
const Name = z.string().trim().min(1, 'Required');
const Version = z.object({ version: z.number().int().nonnegative() });
const Count = z.number().int().nonnegative();
/** `{ cents: "1860" }`, as `Money.toJSON` writes it. */
export const MoneySchema = z.object({ cents: z.string().regex(/^-?\d+$/) });
/** Basis points as an integer string. */
const Bp = z.string().regex(/^-?\d+$/, 'Whole basis points, e.g. 500 for 5%');
const withRow = <S extends z.ZodRawShape>(input: z.ZodObject<S>) =>
  input.extend({ id: Id, version: z.number().int() });

export const SupplierKindSchema = z.enum(['glass', 'hardware', 'both']);
export const SupplierInputSchema = z.object({
  name: Name,
  emailOrders: z.email().nullable().default(null),
  kind: SupplierKindSchema,
  leadDays: Count.default(0),
});
export const SupplierSchema = withRow(SupplierInputSchema);

export const GlassProductInputSchema = z.object({
  supplierId: Id,
  glassType: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'A lower-case slug such as low-iron'),
  thicknessTicks: z.number().int().positive(),
  tempered: z.boolean().default(true),
  laminated: z.boolean().default(false),
  lowIron: z.boolean().default(false),
  iguSpec: z.unknown().nullable().default(null),
});
export const GlassProductSchema = withRow(GlassProductInputSchema);

export const HardwareItemInputSchema = z.object({
  supplierId: Id.nullable().default(null),
  sku: Name,
  name: Name,
  finish: z.string().default(''),
  /** Checked by the design rules (Phase 3). */
  geometry: z.unknown().default({}),
  weightRatingG: z.number().int().positive().nullable().default(null),
  onHand: z.number().int().default(0),
  reorderPoint: Count.nullable().default(null),
});
export const HardwareItemSchema = withRow(HardwareItemInputSchema);

export const CutoutDefInputSchema = z.object({
  name: Name,
  shape: z.unknown().default({}),
  templateDiagramKey: z.string().nullable().default(null),
});
export const CutoutDefSchema = withRow(CutoutDefInputSchema);

export const HardwareStyleInputSchema = z.object({
  name: Name,
  moduleId: Name,
  mapping: z.unknown().default({}),
});
export const HardwareStyleSchema = withRow(HardwareStyleInputSchema);

export const TaxCodeInputSchema = z.object({
  code: Name,
  name: Name,
  rateBp: Bp,
  active: z.boolean().default(true),
});
export const TaxCodeSchema = withRow(TaxCodeInputSchema);

/** The body of every PUT: the input plus the version that was read. */
export const updateOf = <S extends z.ZodRawShape>(input: z.ZodObject<S>) =>
  input.extend(Version.shape);

// Price books
export const PriceUnitSchema = z.enum(['sqft', 'linft', 'each', 'hour']);
export const TargetKindSchema = z.enum(['glass', 'process', 'hardware', 'labour']);
export const PriceBookLineSchema = z.object({
  targetKind: TargetKindSchema,
  targetKey: z.string(),
  unit: PriceUnitSchema,
  cost: MoneySchema,
});
export const MinBillableSchema = z.object({
  minSqftQuarters: Count,
  roundUpToQuarter: z.boolean(),
});
export const PriceBookSummarySchema = z.object({
  id: Id,
  supplierId: Id,
  version: z.number().int().positive(),
  status: z.enum(['draft', 'active', 'retired']),
  effectiveFrom: z.iso.datetime({ offset: true }),
  sourceImportRunId: Id.nullable(),
  minBillable: MinBillableSchema.nullable(),
  lineCount: Count,
});
export const PriceBookSchema = PriceBookSummarySchema.extend({
  lines: z.array(PriceBookLineSchema),
});

// Import profiles
export const ImportProfileInputSchema = z.object({
  supplierId: Id,
  name: Name,
  /** `ImportProfileRules` from packages/pricing; the api validates it. */
  profile: z.record(z.string(), z.unknown()),
});
export const ImportProfileSchema = withRow(ImportProfileInputSchema);

// Imports
export const RowErrorSchema = z.object({
  table: Count,
  sheet: z.string().optional(),
  page: z.number().int().positive().optional(),
  sourceRow: z.number().int().positive(),
  code: z.enum([
    'BAD_PRICE',
    'UNKNOWN_UNIT',
    'DUPLICATE_KEY',
    'DISCONTINUED',
    'BAD_THICKNESS',
    'NOT_AVAILABLE',
    'MISSING_KEY',
  ]),
  message: z.string(),
});
export const LineChangeSchema = z.object({
  /** `${targetKind}:${targetKey}` */
  key: z.string(),
  from: MoneySchema,
  to: MoneySchema,
  pctBp: Bp,
  suspicious: z.boolean(),
});
export const PriceDiffSchema = z.object({
  added: z.array(PriceBookLineSchema),
  removed: z.array(PriceBookLineSchema),
  changed: z.array(LineChangeSchema),
  unchanged: Count,
});
export const ImportSummarySchema = z.object({ lines: Count, errors: Count });

export const ImportRunStatusSchema = z.enum(['previewed', 'committed', 'discarded']);
export const ImportRunSummarySchema = z.object({
  id: Id,
  profileId: Id,
  profileVersion: z.number().int(),
  supplierId: Id,
  fileName: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  status: ImportRunStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  summary: ImportSummarySchema,
});
export const ImportRunSchema = ImportRunSummarySchema.extend({
  errors: z.array(RowErrorSchema),
  diff: PriceDiffSchema,
  minBillable: MinBillableSchema.nullable(),
  /** The active version the diff is against; null when the supplier had none. */
  baseVersion: z.number().int().positive().nullable(),
});
export const CommitResultSchema = z.object({
  priceBookId: Id,
  version: z.number().int().positive(),
});

/** POST /catalog/import-profiles/check: the first 100 lines only. */
export const ImportCheckSchema = z.object({
  summary: ImportSummarySchema,
  errors: z.array(RowErrorSchema),
  lines: z.array(PriceBookLineSchema).max(100),
});

/** Error codes this contract adds to auth-setup.md. */
export const CatalogErrorCode = {
  HEADER_NOT_FOUND: 'HEADER_NOT_FOUND',
  COLUMN_NOT_FOUND: 'COLUMN_NOT_FOUND',
  SHEET_UNREADABLE: 'SHEET_UNREADABLE',
  CPU_TIMEOUT: 'CPU_TIMEOUT',
} as const;

export type Supplier = z.infer<typeof SupplierSchema>;
export type SupplierInput = z.input<typeof SupplierInputSchema>;
export type GlassProduct = z.infer<typeof GlassProductSchema>;
export type HardwareItem = z.infer<typeof HardwareItemSchema>;
export type CutoutDef = z.infer<typeof CutoutDefSchema>;
export type HardwareStyle = z.infer<typeof HardwareStyleSchema>;
export type TaxCodeDto = z.infer<typeof TaxCodeSchema>;
export type PriceBookLineDto = z.infer<typeof PriceBookLineSchema>;
export type PriceBookSummary = z.infer<typeof PriceBookSummarySchema>;
export type PriceBookDto = z.infer<typeof PriceBookSchema>;
export type ImportProfileDto = z.infer<typeof ImportProfileSchema>;
export type ImportProfileInput = z.infer<typeof ImportProfileInputSchema>;
export type RowErrorDto = z.infer<typeof RowErrorSchema>;
export type PriceDiffDto = z.infer<typeof PriceDiffSchema>;
export type ImportRunSummary = z.infer<typeof ImportRunSummarySchema>;
export type ImportRun = z.infer<typeof ImportRunSchema>;
export type CommitResult = z.infer<typeof CommitResultSchema>;
export type ImportCheck = z.infer<typeof ImportCheckSchema>;
