import { z } from 'zod';

const ticks = z.int().nonnegative();
const positiveTicks = z.int().positive();

export const JUNCTION_KINDS = [
  'wall-glass',
  'glass-glass-90',
  'glass-glass-135',
  'glass-glass-180',
  'hinge-wall',
  'hinge-glass',
  'door-panel',
  'under-door',
  'header',
  'slider-overlap',
] as const;
export type JunctionKind = (typeof JUNCTION_KINDS)[number];

export const DeductionRule = z.object({
  junction: z.enum(JUNCTION_KINDS),
  hardwareStyle: z.string().optional(),
  gapTicks: ticks,
});

/** `count` fixings on panels up to `upToTicks` long; bands are checked in order. */
export const PlacementRule = z.object({
  role: z.enum(['hinge', 'clamp', 'pivot', 'handle']),
  bands: z.array(z.object({ upToTicks: positiveTicks, count: z.int().min(1) })).min(1),
  edgeOffsetTicks: ticks,
});

export const ValidationThresholds = z.object({
  holeEdgeMinTicks: ticks,
  holeEdgeThicknessFactor: z.number().nonnegative(),
  notchMinRadiusTicks: ticks,
  ovenMaxShortTicks: positiveTicks,
  ovenMaxLongTicks: positiveTicks,
  sumToleranceTicks: ticks,
  densityMgPerCm3: z.int().positive(),
});

export const RuleSet = z.object({
  version: z.int().min(1),
  deductions: z.array(DeductionRule),
  placements: z.array(PlacementRule),
  validation: ValidationThresholds,
  /** Module-specific integer values, e.g. `shower.doorWidthTicks`. */
  params: z.record(z.string(), z.int()),
});
export type RuleSet = z.infer<typeof RuleSet>;

const IN = 8128;

/** Seeded defaults (spec §2.6); every value is editable in Settings. */
export const DEFAULT_RULES: RuleSet = {
  version: 1,
  deductions: [],
  placements: [],
  validation: {
    holeEdgeMinTicks: IN / 4,
    holeEdgeThicknessFactor: 2,
    notchMinRadiusTicks: (3 * IN) / 16,
    ovenMaxShortTicks: 96 * IN,
    ovenMaxLongTicks: 130 * IN,
    sumToleranceTicks: IN / 32,
    densityMgPerCm3: 2500,
  },
  params: {},
};
