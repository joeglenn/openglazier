import type { Diagnostic } from '../../design-engine/diagnostics.js';
import { DEFAULT_RULES, type JunctionKind, type RuleSet } from '../../design-engine/rules.js';
import { MAX_COORD_TICKS } from '../../geometry/types.js';

const IN = 8128;

/**
 * SYNTHETIC seed for the shower module; every value is editable in Settings → Design rules.
 * TODO(real-data): replace with the owner's fabricator deductions (spec §10 IN-2).
 *
 * Domain note: tempered glass cannot be notched, drilled or cut after tempering, so every notch,
 * hole and cutout the solver emits is fabricated before the glass goes into the oven.
 */
export const SHOWER_DEFAULT_RULES: RuleSet = {
  ...DEFAULT_RULES,
  deductions: [
    { junction: 'wall-glass', gapTicks: IN / 4 },
    { junction: 'hinge-wall', gapTicks: IN / 4 },
    { junction: 'hinge-glass', gapTicks: IN / 4 },
    { junction: 'door-panel', gapTicks: IN / 4 },
    { junction: 'glass-glass-90', gapTicks: IN / 4 },
    { junction: 'glass-glass-135', gapTicks: IN / 4 },
    { junction: 'glass-glass-180', gapTicks: IN / 4 },
    { junction: 'under-door', gapTicks: IN / 2 },
    { junction: 'header', gapTicks: IN / 4 },
  ],
  placements: [
    {
      role: 'hinge',
      bands: [
        { upToTicks: 76 * IN, count: 2 },
        { upToTicks: MAX_COORD_TICKS, count: 3 },
      ],
      edgeOffsetTicks: 7 * IN,
    },
    {
      role: 'clamp',
      bands: [
        { upToTicks: 36 * IN, count: 2 },
        { upToTicks: 60 * IN, count: 3 },
        { upToTicks: MAX_COORD_TICKS, count: 4 },
      ],
      edgeOffsetTicks: 4 * IN,
    },
    { role: 'handle', bands: [{ upToTicks: MAX_COORD_TICKS, count: 1 }], edgeOffsetTicks: 0 },
  ],
  params: {
    'shower.doorWidthTicks': 24 * IN,
    'shower.outOfSquareToleranceTicks': IN / 8,
    'shower.sliderOverlapTicks': 2 * IN,
    'shower.kneeWallGapTicks': IN / 4,
    'shower.notchRadiusTicks': (3 * IN) / 16,
    /** Between a door and the transom stacked over it. TODO(real-data): the owner's gap. */
    'shower.transomHeadGapTicks': IN / 4,
  },
};

export function ruleMissing(sink: Diagnostic[], what: string): number {
  const message = `The design rules have no ${what}; add it in Settings → Design rules`;
  if (!sink.some((d) => d.message === message)) {
    sink.push({ severity: 'error', code: 'RULE_MISSING', message });
  }
  return 0;
}

/** The junction's gap: the style-specific deduction first, then the generic one. */
export function gapTicks(
  rules: RuleSet,
  junction: JunctionKind,
  sink: Diagnostic[],
  hardwareStyle?: string,
): number {
  const of = (style: string | undefined) =>
    rules.deductions.find((d) => d.junction === junction && d.hardwareStyle === style);
  return (of(hardwareStyle) ?? of(undefined))?.gapTicks ?? ruleMissing(sink, `${junction} gap`);
}

export function paramTicks(rules: RuleSet, key: string, sink: Diagnostic[]): number {
  return rules.params[key] ?? ruleMissing(sink, key);
}
