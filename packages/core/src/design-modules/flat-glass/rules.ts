import { DEFAULT_RULES, type RuleSet } from '../../design-engine/rules.js';

const IN = 8128;

/**
 * SYNTHETIC seed for the flat-glass module; every value is editable in Settings → Design rules.
 * TODO(real-data): replace with the owner's fabricator values.
 */
export const FLAT_DEFAULT_RULES: RuleSet = {
  ...DEFAULT_RULES,
  params: {
    'flat.openingClearanceTicks': IN / 8, // total per dimension for sizeFrom: 'opening'
    'flat.wallEdgeGapTicks': IN / 8, // each wall end
    'flat.jointGapTicks': IN / 16, // between wall panels
    'flat.topGapTicks': IN / 8,
    'flat.bottomGapTicks': IN / 8,
    'flat.clipSpacingTicks': 24 * IN, // clips per edge = max(2, ⌈width / spacing⌉)
    'flat.cutoutCornerRadiusTicks': (3 * IN) / 16,
  },
};
