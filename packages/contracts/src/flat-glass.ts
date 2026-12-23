import { z } from 'zod';
import { Name, withRow } from './catalog.js';
import {
  DesignInputSchema,
  DesignResultSchema,
  DiagnosticSchema,
  ResultHashSchema,
} from './design.js';

/** Zod mirror of docs/contracts/flat-glass.md v1. Routes are relative to `/api`; lengths are ticks. */

export const DXF_MAX_BYTES = 10 * 1024 * 1024;

export const DxfImportProfileInputSchema = z.object({
  name: Name,
  /** `DxfImportProfile` from packages/render; the api validates it and stores it with defaults. */
  profile: z.record(z.string(), z.unknown()),
});
export const DxfImportProfileDtoSchema = withRow(DxfImportProfileInputSchema);

export const PanelLibraryItemInputSchema = z.object({
  name: Name,
  /** A flat-glass `Piece` from packages/core; the api validates it and stores it with defaults. */
  piece: z.record(z.string(), z.unknown()),
});
export const PanelLibraryItemDtoSchema = withRow(PanelLibraryItemInputSchema);

const DxfUnitSchema = z.enum(['in', 'ft', 'mm', 'cm', 'm']);
const RingSchema = z.object({
  vertices: z.array(z.object({ x: z.int(), y: z.int(), bulge: z.number() })),
});

export const DxfPreviewSchema = z.object({
  /** The upload as stored: `fileKey` is its sha256, kept in the design input as `source`. */
  source: z.object({ fileKey: z.string().regex(/^[0-9a-f]{64}$/), fileName: z.string() }),
  /** What `$INSUNITS` says, and what was used (null: the owner must choose). */
  units: z.object({ declared: DxfUnitSchema.nullable(), used: DxfUnitSchema.nullable() }),
  layers: z.array(
    z.object({
      name: z.string(),
      role: z.enum(['outline', 'holes', 'cutouts', 'ignore']),
      entities: z.record(z.string(), z.int().nonnegative()),
    }),
  ),
  /** Re-origined to (0,0) each; `cutouts` become shape holes, `holes` drilled holes. */
  pieces: z.array(
    z.object({
      outer: RingSchema,
      cutouts: z.array(RingSchema),
      holes: z.array(
        z.object({ center: z.object({ x: z.int(), y: z.int() }), diameterTicks: z.int() }),
      ),
    }),
  ),
  diagnostics: z.array(DiagnosticSchema),
  /** A flat-glass input for `POST /api/designs`; null when there are no pieces or any error. */
  input: DesignInputSchema.nullable(),
  result: DesignResultSchema.nullable(),
  resultHash: ResultHashSchema.nullable(),
});

export type DxfImportProfileDto = z.infer<typeof DxfImportProfileDtoSchema>;
export type DxfImportProfileInput = z.infer<typeof DxfImportProfileInputSchema>;
export type PanelLibraryItemDto = z.infer<typeof PanelLibraryItemDtoSchema>;
export type PanelLibraryItemInput = z.infer<typeof PanelLibraryItemInputSchema>;
export type DxfPreviewDto = z.infer<typeof DxfPreviewSchema>;
