import { z } from 'zod';

/** Zod mirror of docs/contracts/design.md v1. Lengths inside `input` and `result` are ticks. */

/** The modules the server can solve; each later designer adds its id here. */
export const DesignModuleIdSchema = z.enum(['test-panel', 'shower']);
export type DesignModuleId = z.infer<typeof DesignModuleIdSchema>;

/** `resultHash`: FNV-1a 64-bit over the canonical JSON of the result, 16 lower-case hex chars. */
export const ResultHashSchema = z.string().regex(/^[0-9a-f]{16}$/, 'Expected 16 hex characters');

/** Module-specific; the server checks it against the module's own schema (INPUT_INVALID). */
export const DesignInputSchema = z.record(z.string(), z.json());

/** The hash the browser worker computed, so the server can check parity. */
const clientHash = { clientHash: ResultHashSchema.optional() };

export const DesignCreateSchema = z.object({
  moduleId: DesignModuleIdSchema,
  input: DesignInputSchema,
  ...clientHash,
});
export const DesignUpdateSchema = z.object({
  version: z.int().nonnegative(),
  input: DesignInputSchema,
  ...clientHash,
});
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

export const DesignSchema = z.object({
  id: z.uuid(),
  version: z.int().nonnegative(),
  moduleId: DesignModuleIdSchema,
  moduleVersion: z.int().positive(),
  /** The RuleSet snapshot taken at creation; solve in the browser with it to match the hash. */
  rules: z.looseObject({ version: z.int().positive() }),
  input: DesignInputSchema,
  result: DesignResultSchema,
  resultHash: ResultHashSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Only on a write that sent `clientHash`; false means the server result replaced the browser's. */
  clientHashMatches: z.boolean().optional(),
});

export const DesignSummarySchema = DesignSchema.pick({
  id: true,
  version: true,
  moduleId: true,
  moduleVersion: true,
  resultHash: true,
  updatedAt: true,
});
export const DesignListSchema = z.array(DesignSummarySchema);

export type DesignCreate = z.infer<typeof DesignCreateSchema>;
export type DesignUpdate = z.infer<typeof DesignUpdateSchema>;
export type DesignSolve = z.infer<typeof DesignSolveSchema>;
export type Design = z.infer<typeof DesignSchema>;
export type DesignSummary = z.infer<typeof DesignSummarySchema>;
