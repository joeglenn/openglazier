import { z } from 'zod';
import { HardwareCatalog } from './hardware.js';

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
  /** Off a frameless door's top. */
  'door-top',
  /** Off a door under a header; the panels take `header`. */
  'door-header',
  /** Off a fixed panel's or return's top and bottom, keyed by its fitting style (clamps, channel). */
  'panel-top',
  'panel-bottom',
] as const;
export type JunctionKind = (typeof JUNCTION_KINDS)[number];

/** How two glass panels meet at a return; omitted = the junction gap alone. */
export const RETURN_JOINTS = ['butt', 'overlap', 'mitre'] as const;

/**
 * The most specific row wins: style, glass thickness and joint each narrow it. A negative gap is an
 * add-on (the glass grows).
 */
export const DeductionRule = z.object({
  junction: z.enum(JUNCTION_KINDS),
  hardwareStyle: z.string().optional(),
  glassTicks: positiveTicks.optional(),
  joint: z.enum(RETURN_JOINTS).optional(),
  gapTicks: z.int(),
});
export type DeductionRule = z.infer<typeof DeductionRule>;

/**
 * `count` fixings on edges up to `upToTicks` long, set in `edgeOffsetTicks` from each end (the band's
 * own, else the rule's); bands are checked in order.
 */
export const PlacementRule = z.object({
  role: z.enum(['hinge', 'clamp', 'pivot', 'handle']),
  bands: z
    .array(
      z.object({
        upToTicks: positiveTicks,
        count: z.int().min(1),
        edgeOffsetTicks: ticks.optional(),
      }),
    )
    .min(1),
  edgeOffsetTicks: ticks,
  /** Only this designer uses the rule, before an unscoped one for the same role. */
  module: z.string().min(1).optional(),
});
export type PlacementRule = z.infer<typeof PlacementRule>;

export const ValidationThresholds = z.object({
  holeEdgeMinTicks: ticks,
  holeEdgeThicknessFactor: z.number().nonnegative(),
  notchMinRadiusTicks: ticks,
  ovenMaxShortTicks: positiveTicks,
  ovenMaxLongTicks: positiveTicks,
  sumToleranceTicks: ticks,
  densityMgPerCm3: z.int().positive(),
  /** The largest operable (pivoting) transom glass; omitted = no limit. */
  transomMaxWidthTicks: positiveTicks.optional(),
  transomMaxHeightTicks: positiveTicks.optional(),
});

export const RuleSet = z.object({
  version: z.int().min(1),
  deductions: z.array(DeductionRule),
  placements: z.array(PlacementRule),
  validation: ValidationThresholds,
  /** Module-specific integer values, e.g. `shower.doorWidthTicks`. */
  params: z.record(z.string(), z.int()),
  /** A loaded hardware profile's items, styles and cutouts; omitted = the generic hardware. */
  hardware: HardwareCatalog.optional(),
});
export type RuleSet = z.infer<typeof RuleSet>;

const deductionKey = (d: DeductionRule) =>
  [d.junction, d.hardwareStyle, d.glassTicks, d.joint].map((v) => v ?? '').join('|');
const placementKey = (p: PlacementRule) => `${p.role}|${p.module ?? ''}`;

/**
 * `rules` with every row, threshold and param it lacks taken from `defaults`: a design saved before a
 * rule existed solves with the value its rules version had.
 */
export function withDefaults(rules: RuleSet, defaults: RuleSet): RuleSet {
  const have = new Set(rules.deductions.map(deductionKey));
  const roles = new Set(rules.placements.map(placementKey));
  return {
    ...rules,
    deductions: [
      ...rules.deductions,
      ...defaults.deductions.filter((d) => !have.has(deductionKey(d))),
    ],
    placements: [
      ...rules.placements,
      ...defaults.placements.filter((p) => !roles.has(placementKey(p))),
    ],
    validation: { ...defaults.validation, ...rules.validation },
    params: { ...defaults.params, ...rules.params },
  };
}

/** A hardware profile file: rule overrides plus the hardware they apply to (docs/contracts/hardware-profile.md). */
export const HardwareProfile = HardwareCatalog.extend({
  rules: z
    .object({
      deductions: z.array(DeductionRule).default([]),
      placements: z.array(PlacementRule).default([]),
      validation: ValidationThresholds.partial().default({}),
      params: z.record(z.string(), z.int()).default({}),
    })
    .strict()
    .default({ deductions: [], placements: [], validation: {}, params: {} }),
}).strict();
export type HardwareProfile = z.infer<typeof HardwareProfile>;

/** `base` overridden by the profile's rows and params, carrying its hardware. */
export function applyHardwareProfile(
  base: RuleSet,
  { rules, ...hardware }: HardwareProfile,
): RuleSet {
  const validation = ValidationThresholds.parse({ ...base.validation, ...rules.validation });
  return withDefaults({ ...base, ...rules, validation, hardware }, base);
}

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
