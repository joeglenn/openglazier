import { DEFAULT_RULES, type RuleSet } from '../../design-engine/rules.js';
import { SHOWER_DEFAULT_RULES } from '../shower/rules.js';

/**
 * SYNTHETIC seed for the entrance module, from public manufacturer documents (plan Phase 6,
 * "Entrance hardware research"); every value is editable in Settings → Design rules.
 * TODO(real-data): the owner's hardware line and fabricator templates.
 */
export const ENTRANCE_DEFAULT_RULES: RuleSet = {
  ...DEFAULT_RULES,
  placements: SHOWER_DEFAULT_RULES.placements.filter(
    (r) => r.role === 'clamp' && r.module === undefined,
  ),
  params: {
    'entrance.wallGapTicks': 1016, // 1/8" glass to wall, each end
    'entrance.jointGapTicks': 1016, // 1/8" between fixed lites, and transom to sidelite
    'entrance.doorGapTicks': 1016, // 1/8" each side of a door
    'entrance.floorGapTicks': 2540, // 5/16" under a door
    'entrance.headGapTicks': 1016, // 1/8" door top to the transom or head
    'entrance.fixedHeightDeductTicks': 2032, // 1/4" off the opening height for fixed lites and fins
    'entrance.transomTopDeductTicks': 1016, // 1/8" transom top to the head
    'entrance.doorWidthTicks': 292608, // 36"
    'entrance.maxDoorWidthTicks': 341376, // 42" (manufacturer data)
    'entrance.maxDoorHeightTicks': 829056, // 102" (manufacturer data)
    'entrance.patchRatingGrams': 88000, // per door's patch set (manufacturer data, 194 lb)
    'entrance.floorSpringRatingGrams': 300000, // dormakaba BTS 80
    'entrance.freePivotRatingGrams': 100000,
    'entrance.pivotSetbackTicks': 21336, // 2 5/8" pivot from the glass edge (manufacturer data)
    'entrance.patchNotchWidthTicks': 12192, // 1 1/2" along the top or bottom edge
    'entrance.patchNotchDepthTicks': 8128, // 1"
    'entrance.patchHoleDiameterTicks': 6096, // 3/4" (manufacturer data)
    'entrance.patchHoleXTicks': 28448, // 3 1/2" from the corner's side edge
    'entrance.patchHoleYTicks': 16256, // 2" from the corner's top or bottom edge
    'entrance.pullCentreHeightTicks': 341376, // 42" above the glass bottom
    'entrance.pullHoleSpacingTicks': 97536, // 12"
    'entrance.pullEdgeOffsetTicks': 24384, // 3" from the lock edge
    'entrance.pullHoleDiameterTicks': 6096, // 3/4"
    'entrance.sliderOverlapTicks': 9600, // 30 mm each side (dormakaba MUTO A = LW + 60 mm)
    'entrance.sliderHeightDeductTicks': 15680, // 49 mm (MUTO GH = LH − 49 mm)
    'entrance.sliderMaxWidthTicks': 416000, // 1300 mm
    'entrance.sliderRatingGrams': 80000,
    'entrance.sliderOffsetTicks': 16256, // 2" in front of the glass line
  },
};
