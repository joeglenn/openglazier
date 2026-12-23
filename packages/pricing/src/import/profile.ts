import { z } from 'zod';
import type { MinBillableArea, PriceBookLine } from '../types.js';

export interface RawTable {
  /** Cells as text, already split. */
  readonly rows: readonly (readonly string[])[];
  /** 1-based row in the source file for each entry of `rows`. */
  readonly sourceRows: readonly number[];
  readonly origin: { readonly sheet?: string; readonly page?: number };
}

/** A case-insensitive regular expression. */
const regex = z.string().refine((s) => {
  try {
    new RegExp(s, 'i');
    return true;
  } catch {
    return false;
  }
}, 'not a valid regular expression');

/** The header row is the first row containing all of these cells (case/space-insensitive). */
const headerMatch = z.array(z.string()).min(1);

export const ImportProfile = z.object({
  id: z.string(),
  supplierId: z.string(),
  version: z.number().int().positive(),
  source: z.enum(['csv', 'xlsx', 'pdf']),
  /** PDF only: left edge (pt) of each column; text items left of the first fall in column 0. */
  pdfColumnsX: z
    .array(z.number())
    .min(1)
    .refine((xs) => xs.every((x, i) => i === 0 || (xs[i - 1] ?? x) < x), 'must be ascending')
    .optional(),
  tables: z.array(
    z.discriminatedUnion('layout', [
      z.object({
        layout: z.literal('list'),
        headerMatch,
        kind: z.enum(['glass', 'process', 'hardware']),
        columns: z.object({
          key: z.string(),
          price: z.string(),
          unit: z.string().optional(),
          thickness: z.string().optional(),
          glassType: z.string().optional(),
        }),
        /**
         * Exact cell text → target key, e.g. `'Hinge notch': 'notch:hinge'`. Glass rows with both
         * `thickness` and `glassType` columns map the glass-type cell instead and key on
         * `<slug(type)>|<thicknessTicks>`. Unmapped cells are used as they are.
         */
        keyMap: z.record(z.string(), z.string()).default({}),
        /** Regex on the first cell: ends this table. */
        stopAt: regex.optional(),
      }),
      z.object({
        layout: z.literal('grid'),
        headerMatch,
        /** e.g. 'Thickness'. */
        rowKeyColumn: z.string(),
        /** e.g. ['Clear', 'Low-Iron']; each cell becomes glass `<slug(col)>|<thicknessTicks>`. */
        valueColumns: z.array(z.string()).min(1),
        stopAt: regex.optional(),
      }),
    ]),
  ),
  /** Unit of prices in tables without a unit column. */
  priceUnit: z.enum(['per_sqft', 'per_m2', 'per_linft', 'per_m', 'each']).default('each'),
  /** Unit of thickness cells that carry no unit mark (`3/8"` and `10 mm` always parse as written). */
  thicknessUnit: z.enum(['in', 'mm']).default('in'),
  /** Raw unit (case/space-insensitive) → unit, e.g. 'LF' → 'linft', 'EA' → 'each'. */
  unitMap: z.record(z.string(), z.enum(['sqft', 'linft', 'each', 'hour'])),
  /** Raw unit → metric conversion, applied before `unitMap`. */
  unitConvert: z.record(z.string(), z.enum(['m2_to_sqft', 'm_to_linft'])).default({}),
  discontinued: z.object({ column: z.string(), pattern: regex }).optional(),
  /** Matched against the row's cells joined by single spaces (page footers, notes). */
  skipRows: z.array(regex).default([]),
  minBillable: z
    .object({ minSqftQuarters: z.number().int().nonnegative(), roundUpToQuarter: z.boolean() })
    .optional(),
});
export type ImportProfile = z.infer<typeof ImportProfile>;
/** A profile as stored and edited: the database row holds its id, supplier and version. */
export const ImportProfileRules = ImportProfile.omit({ id: true, supplierId: true, version: true });
export type ImportProfileRules = z.infer<typeof ImportProfileRules>;

export type RowErrorCode =
  | 'BAD_PRICE'
  | 'UNKNOWN_UNIT'
  | 'DUPLICATE_KEY'
  | 'DISCONTINUED'
  | 'BAD_THICKNESS'
  | 'NOT_AVAILABLE'
  | 'MISSING_KEY';

export interface RowError {
  /** Index of the RawTable (CSV file, XLSX sheet, PDF page) the row came from. */
  readonly table: number;
  readonly sourceRow: number;
  readonly code: RowErrorCode;
  readonly message: string;
}

export class ImportFormatError extends Error {
  constructor(
    readonly code: 'COLUMN_NOT_FOUND' | 'HEADER_NOT_FOUND',
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'ImportFormatError';
  }
}

export interface ImportResult {
  readonly lines: readonly PriceBookLine[];
  readonly errors: readonly RowError[];
  readonly minBillable?: MinBillableArea;
}
