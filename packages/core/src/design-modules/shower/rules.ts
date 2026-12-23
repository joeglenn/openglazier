import type { Diagnostic } from '../../design-engine/diagnostics.js';
import {
  DEFAULT_RULES,
  type DeductionRule,
  type JunctionKind,
  type PlacementRule,
  type RuleSet,
} from '../../design-engine/rules.js';
import { MAX_COORD_TICKS } from '../../geometry/types.js';

const IN = 8128;

/** Clamps by edge length; the entrance designer still uses this rule (it is unscoped). */
const CLAMPS_BY_LENGTH: PlacementRule = {
  role: 'clamp',
  bands: [
    { upToTicks: 36 * IN, count: 2 },
    { upToTicks: 60 * IN, count: 3 },
    { upToTicks: MAX_COORD_TICKS, count: 4 },
  ],
  edgeOffsetTicks: 4 * IN,
};

const HINGES: PlacementRule = {
  role: 'hinge',
  bands: [
    { upToTicks: 76 * IN, count: 2 },
    { upToTicks: MAX_COORD_TICKS, count: 3 },
  ],
  edgeOffsetTicks: 7 * IN,
};

const PLACEMENTS: readonly PlacementRule[] = [
  HINGES,
  CLAMPS_BY_LENGTH,
  { role: 'handle', bands: [{ upToTicks: MAX_COORD_TICKS, count: 1 }], edgeOffsetTicks: 0 },
  // One pivot centred on each side edge of an operable transom.
  { role: 'pivot', bands: [{ upToTicks: MAX_COORD_TICKS, count: 1 }], edgeOffsetTicks: 0 },
];

const gaps = (g: Partial<Record<JunctionKind, number>>): DeductionRule[] =>
  Object.entries(g).map(([junction, gapTicks]) => ({
    junction: junction as JunctionKind,
    gapTicks,
  }));

const DEDUCTIONS = {
  'wall-glass': IN / 4,
  'hinge-wall': IN / 4,
  'hinge-glass': IN / 4,
  'door-panel': IN / 4,
  'glass-glass-90': IN / 4,
  'glass-glass-135': IN / 4,
  'under-door': IN / 2,
  header: IN / 4,
  'door-top': 0,
  'panel-top': 0,
} as const;

/** A mitred return is cut to the outside; only a silicone joint is left between the bevels. */
const MITRES: readonly DeductionRule[] = [
  { junction: 'glass-glass-90', joint: 'mitre', gapTicks: (3 * IN) / 32 },
  { junction: 'glass-glass-135', joint: 'mitre', gapTicks: (3 * IN) / 32 },
];

const PARAMS = {
  'shower.doorWidthTicks': 24 * IN,
  'shower.outOfSquareToleranceTicks': IN / 8,
  'shower.sliderOverlapTicks': 2 * IN,
  'shower.kneeWallGapTicks': IN / 4,
  'shower.notchRadiusTicks': (3 * IN) / 16,
  /** Between a door and the transom stacked over it. TODO(real-data): the owner's gap. */
  'shower.transomHeadGapTicks': IN / 4,
  /** Pull centre in from the door's latch edge, and up from the curb. */
  'shower.handleInsetTicks': 2.5 * IN,
  'shower.handleHeightTicks': 42 * IN,
  /** All round an operable (pivoting) transom, inside its opening. */
  'shower.transomClearanceTicks': IN / 8,
  /** Added to the hinge gap of a door whose custom hinges close at this angle to the hinge glass. */
  'shower.closingAngleGapTicks.90': IN / 8,
  'shower.closingAngleGapTicks.135': IN / 16,
  'shower.closingAngleGapTicks.180': 0,
} as const;

/**
 * SYNTHETIC seed for the shower module; every value is editable in Settings → Design rules, and an
 * owner's hardware profile overrides them. TODO(real-data): the owner's fabricator deductions
 * (spec §10 IN-2).
 *
 * Domain note: tempered glass cannot be notched, drilled or cut after tempering, so every notch,
 * hole and cutout the solver emits is fabricated before the glass goes into the oven.
 */
export const SHOWER_DEFAULT_RULES: RuleSet = {
  ...DEFAULT_RULES,
  // 2: the panel bottom, door header and inline silicone joint rows, and shower-scoped clamps.
  version: 2,
  deductions: [
    ...gaps({
      ...DEDUCTIONS,
      'glass-glass-180': (3 * IN) / 32,
      'door-header': (3 * IN) / 8,
      'panel-bottom': IN / 4,
    }),
    ...MITRES,
  ],
  placements: [
    ...PLACEMENTS,
    // Two per edge, set in by band; one alone on a very short edge.
    {
      role: 'clamp',
      module: 'shower',
      bands: [
        { upToTicks: 8 * IN, count: 1 },
        { upToTicks: 30 * IN, count: 2, edgeOffsetTicks: 2.5 * IN },
        { upToTicks: MAX_COORD_TICKS, count: 2, edgeOffsetTicks: 5 * IN },
      ],
      edgeOffsetTicks: 4 * IN,
    },
  ],
  validation: {
    ...DEFAULT_RULES.validation,
    transomMaxWidthTicks: 32 * IN,
    transomMaxHeightTicks: 20 * IN,
  },
  params: PARAMS,
};

/**
 * What a version-1 rules snapshot meant for the rows added since, so a design saved then keeps its
 * glass sizes: no panel or door-top gap, the inline joint and door header as wide as the old rows.
 */
export const SHOWER_RULES_V1: RuleSet = {
  ...SHOWER_DEFAULT_RULES,
  version: 1,
  deductions: [
    ...gaps({ ...DEDUCTIONS, 'glass-glass-180': IN / 4, 'door-header': IN / 4, 'panel-bottom': 0 }),
    ...MITRES,
  ],
  placements: [...PLACEMENTS],
  params: { ...PARAMS, 'shower.transomClearanceTicks': 0 },
};

export function ruleMissing(sink: Diagnostic[], what: string): number {
  const message = `The design rules have no ${what}; add it in Settings → Design rules`;
  if (!sink.some((d) => d.message === message)) {
    sink.push({ severity: 'error', code: 'RULE_MISSING', message });
  }
  return 0;
}

/** What narrows a deduction: the hardware style, the glass thickness and the return joint. */
export interface GapKey {
  readonly hardwareStyle?: string | undefined;
  readonly glassTicks?: number | undefined;
  readonly joint?: DeductionRule['joint'];
}

/** The junction's gap from the most specific row that matches: style, then glass, then joint. */
export function gapTicks(
  rules: RuleSet,
  junction: JunctionKind,
  sink: Diagnostic[],
  key: GapKey = {},
): number {
  let best: DeductionRule | undefined;
  let bestScore = -1;
  for (const d of rules.deductions) {
    if (d.junction !== junction) continue;
    const parts = [
      [d.hardwareStyle, key.hardwareStyle, 4],
      [d.glassTicks, key.glassTicks, 2],
      [d.joint, key.joint, 1],
    ] as const;
    if (parts.some(([want, got]) => want !== undefined && want !== got)) continue;
    const score = parts.reduce((s, [want, , w]) => s + (want === undefined ? 0 : w), 0);
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return best?.gapTicks ?? ruleMissing(sink, `${junction} gap`);
}

/** The shower's own rule for the role, else the one every designer shares. */
export const placementFor = (rules: RuleSet, role: PlacementRule['role']) =>
  rules.placements.find((r) => r.role === role && r.module === 'shower') ??
  rules.placements.find((r) => r.role === role && r.module === undefined);

export function paramTicks(rules: RuleSet, key: string, sink: Diagnostic[]): number {
  return rules.params[key] ?? ruleMissing(sink, key);
}
