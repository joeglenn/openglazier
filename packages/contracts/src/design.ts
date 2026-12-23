import { z } from 'zod';
import { MoneySchema } from './catalog.js';

/** Zod mirror of docs/contracts/design.md v1.5. Lengths inside `input` and `result` are ticks. */

/** The modules the server can solve; each later designer adds its id here. */
export const DesignModuleIdSchema = z.enum([
  'test-panel',
  'shower',
  'flat-glass',
  'entrance',
  'railing',
]);
export type DesignModuleId = z.infer<typeof DesignModuleIdSchema>;

/** `resultHash`: FNV-1a 64-bit over the canonical JSON of the result, 16 lower-case hex chars. */
export const ResultHashSchema = z.string().regex(/^[0-9a-f]{16}$/, 'Expected 16 hex characters');

/** Module-specific; the server checks it against the module's own schema (INPUT_INVALID). */
export const DesignInputSchema = z.record(z.string(), z.json());

/** The hash the browser worker computed, so the server can check parity. */
const clientHash = { clientHash: ResultHashSchema.optional() };

/** The owner's name for a design; trimmed, 1–120 characters. */
export const DesignNameSchema = z.string().trim().min(1).max(120);

/** Free text for the installers, printed on the install sheet (v1.5). */
export const InstallNotesSchema = z.string().max(4000);

export const DesignCreateSchema = z.object({
  moduleId: DesignModuleIdSchema,
  /** Default: "Untitled design". */
  name: DesignNameSchema.optional(),
  input: DesignInputSchema,
  /** A saved template: listed in the template picker, not with the designs (v1.5). */
  isTemplate: z.boolean().optional(),
  installNotes: InstallNotesSchema.optional(),
  ...clientHash,
});
export const DesignUpdateSchema = z.object({
  version: z.int().nonnegative(),
  /** Omitted: the name stays. */
  name: DesignNameSchema.optional(),
  input: DesignInputSchema,
  /** Omitted: the notes stay. */
  installNotes: InstallNotesSchema.optional(),
  ...clientHash,
});
/** `GET /api/designs`: `templates=true` lists only the saved templates, else only designs. */
export const DesignListQuerySchema = z.object({ templates: z.enum(['true', 'false']).optional() });
export const DesignSolveSchema = z.object(clientHash);

export const DiagnosticSchema = z.object({
  severity: z.enum(['error', 'warning', 'info']),
  code: z.string(),
  message: z.string(),
  target: z
    .object({
      panelId: z.string().optional(),
      featureIds: z.array(z.string()).optional(),
      measureId: z.string().optional(),
    })
    .optional(),
});

/** `DesignResult` from @openglazier/core/design-engine; only the diagnostics are spelled out here. */
export const DesignResultSchema = z.looseObject({
  panels: z.array(z.looseObject({ id: z.string() })),
  hardware: z.array(z.unknown()),
  labour: z.array(z.unknown()),
  diagnostics: z.array(DiagnosticSchema),
  scene: z.unknown(),
  plan: z.unknown(),
});

const Bp = z.string().regex(/^-?\d+$/);

/** The server's price of `result` from the design's pinned catalogue (docs/contracts/design.md). */
export const PriceSummarySchema = z.object({
  cost: MoneySchema,
  sell: MoneySchema,
  marginBp: Bp,
  warnings: z.array(
    z.discriminatedUnion('code', [
      z.object({ code: z.literal('MISSING_PRICE'), key: z.string() }),
      z.object({ code: z.literal('MARGIN_BELOW_MIN'), marginBp: Bp, minBp: Bp }),
    ]),
  ),
  /**
   * `CATALOG_SAMPLE` (info): priced from the SAMPLE book, because there was no active price book;
   * `SAMPLE_PRICE` (warning): a price came from a SAMPLE supplier's book.
   */
  diagnostics: z.array(DiagnosticSchema),
});

export const DesignSchema = z.object({
  id: z.uuid(),
  version: z.int().nonnegative(),
  name: DesignNameSchema,
  moduleId: DesignModuleIdSchema,
  moduleVersion: z.int().positive(),
  isTemplate: z.boolean(),
  installNotes: z.string(),
  /** The RuleSet snapshot taken at creation; solve in the browser with it to match the hash. */
  rules: z.looseObject({ version: z.int().positive() }),
  input: DesignInputSchema,
  result: DesignResultSchema,
  resultHash: ResultHashSchema,
  price: PriceSummarySchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Only on a write that sent `clientHash`; false means the server result replaced the browser's. */
  clientHashMatches: z.boolean().optional(),
});

export const DesignSummarySchema = DesignSchema.pick({
  id: true,
  version: true,
  name: true,
  moduleId: true,
  moduleVersion: true,
  isTemplate: true,
  resultHash: true,
  updatedAt: true,
}).extend({ sell: MoneySchema });
export const DesignListSchema = z.array(DesignSummarySchema);

export type DesignCreate = z.infer<typeof DesignCreateSchema>;
export type DesignUpdate = z.infer<typeof DesignUpdateSchema>;
export type DesignSolve = z.infer<typeof DesignSolveSchema>;
export type Design = z.infer<typeof DesignSchema>;
export type DesignSummary = z.infer<typeof DesignSummarySchema>;
export type PriceSummary = z.infer<typeof PriceSummarySchema>;
