import { DEFAULT_RULES, type RuleSet } from '../../design-engine/rules.js';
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
  },
};
