import { DEFAULT_RULES, type RuleSet } from '../../design-engine/rules.js';

/**
 * SYNTHETIC seed for the railing module from NBC 2020 Div. B Part 9 (NBC(AE) 2023), Alberta pool
 * guidance and public manufacturer documents (plan Phase 7, "Railing code and hardware research");
 * every value is editable in Settings → Design rules. Code values are requirements to state, not a
 * certification. TODO(real-data): the owner's railing lines and the authority having jurisdiction.
 */
export const RAILING_DEFAULT_RULES: RuleSet = {
  ...DEFAULT_RULES,
  params: {
    'railing.code.guardHeightTicks': 342400, // 1070 mm, NBC 9.8.8.3(1)
    'railing.code.guardHeightDwellingTicks': 288000, // 900 mm, 9.8.8.3(2), (3)
    'railing.code.stairGuardHeightTicks': 288000, // 900 mm above the nosing line; TODO(real-data)
    'railing.code.sphereTicks': 32000, // 100 mm, 9.8.8.5(1); pool fences too
    'railing.code.handrailMinTicks': 276800, // 865 mm, 9.8.7.4; TODO(real-data): verify the clause
    'railing.code.handrailMaxTicks': 308800, // 965 mm
    'railing.code.poolFenceHeightTicks': 576000, // 1.8 m, Alberta private pool guidance
    'railing.code.poolLatchHeightTicks': 480000, // 1.5 m latch
    'railing.minGlassTicks': 3840, // 12 mm (tapered-plate base shoe, standoffs)
    'railing.capDropTicks': 8128, // 1": cap top to glass top
    'railing.wallGapTicks': 2032, // 1/4" glass to wall
    'railing.cornerGapTicks': 4064, // 1/2" each side of a run-to-run junction
    'railing.baseShoe.jointGapTicks': 2032, // 1/4"
    'railing.baseShoe.maxPanelTicks': 487680, // 60" for handling
    'railing.baseShoe.glassBottomTicks': 4064, // 1/2" setting block above the deck
    'railing.baseShoe.shimSpacingTicks': 97536, // one dry-glaze shim set per 12" of glass
    'railing.baseShoe.cementPerTicks': 780288, // one tube of glazing cement per 96" of shoe
    'railing.standoff.jointGapTicks': 4064, // 1/2"
    'railing.standoff.maxPanelTicks': 390144, // 48"
    'railing.standoff.glassBottomTicks': -48768, // 6" below the deck
    'railing.standoff.edgeTicks': 32512, // 4" hole centre from the side edge
    'railing.standoff.row1Ticks': 16256, // 2" above the glass bottom
    'railing.standoff.row2Ticks': 40640, // 5"
    'railing.standoff.holeTicks': 7112, // 7/8"
    'railing.spigot.jointGapTicks': 6400, // 20 mm
    'railing.spigot.maxPanelTicks': 384000, // 1200 mm
    'railing.spigot.glassBottomTicks': 16000, // 50 mm
    'railing.post.widthTicks': 12192, // 1 1/2" square post
    'railing.post.gapTicks': 2032, // 1/4" glass to post
    'railing.post.maxPanelTicks': 390144, // 48"
    'railing.post.glassBottomTicks': 24384, // 3"
    'railing.gate.hingeGapTicks': 3200, // 10 mm
    'railing.gate.latchGapTicks': 3200, // 10 mm
    'railing.gate.maxWidthTicks': 320000, // 1000 mm gate glass
    'railing.gate.hingePairRatingGrams': 80000, // 80 kg (hinge data sheet)
    'railing.gate.latchDropTicks': 32000, // latch 100 mm below the gate glass top
  },
};
