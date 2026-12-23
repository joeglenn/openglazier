import type { EdgeworkKind, Feature } from '../geometry/features.js';
import { edges, tessellate } from '../geometry/ring.js';
import type { Shape, Vec2 } from '../geometry/types.js';
import type { Diagnostic } from './diagnostics.js';
import type { RuleSet } from './rules.js';
import { doorWeightGrams } from './weight.js';

export interface Measure {
  readonly id: string;
  readonly label: string;
  readonly valueTicks: number;
  readonly accuracy: 'accurate' | 'approximate';
}

export interface Panel {
  readonly id: string;
  readonly role: 'fixed' | 'door' | 'return' | 'slider' | 'transom' | 'lite';
  /** The designed outline with true arcs; features are listed separately (see applyFeatures). */
  readonly shape: Shape;
  readonly glass: { readonly type: string; readonly thicknessTicks: number };
  readonly edgework: readonly EdgeworkKind[];
  readonly features: readonly Feature[];
  readonly cutSize: { readonly widthTicks: number; readonly heightTicks: number };
}

export interface ValidationContext {
  readonly rules: RuleSet;
  /** panelId → rating of its hinge pair; undefined = unknown. */
  readonly hingeRatingGrams?: ReadonlyMap<string, number | undefined>;
  readonly requiredMeasures: readonly string[];
  readonly measures: readonly Measure[];
  readonly sumChecks?: readonly {
    readonly totalId: string;
    readonly partIds: readonly string[];
    readonly clearanceTicks: number;
  }[];
}

export type ValidationRule = (
  panels: readonly Panel[],
  ctx: ValidationContext,
) => readonly Diagnostic[];

const inches = (t: number) => `${(t / 8128).toFixed(3)}"`;

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distanceToBoundary(p: Vec2, s: Shape): number {
  return Math.min(
    ...[s.outer, ...s.holes].flatMap((r) =>
      edges(tessellate(r)).map(([a, b]) => segmentDistance(p, a, b)),
    ),
  );
}

type Hole = Extract<Feature, { kind: 'hole' }>;
const holesOf = (p: Panel) => p.features.filter((f): f is Hole => f.kind === 'hole');

const holeEdgeDistance: ValidationRule = (panels, { rules }) =>
  panels.flatMap((p) => {
    const v = rules.validation;
    const min = Math.max(v.holeEdgeMinTicks, v.holeEdgeThicknessFactor * p.glass.thicknessTicks);
    return holesOf(p)
      .filter((h) => distanceToBoundary(h.center, p.shape) - h.diameterTicks / 2 < min)
      .map((h): Diagnostic => ({
        severity: 'error',
        code: 'HOLE_TOO_CLOSE_TO_EDGE',
        message: `Hole ${h.id} must be at least ${inches(min)} from the glass edge`,
        target: { panelId: p.id, featureIds: [h.id] },
      }));
  });

const holeDiameter: ValidationRule = (panels) =>
  panels.flatMap((p) =>
    holesOf(p)
      .filter((h) => h.diameterTicks < p.glass.thicknessTicks)
      .map((h): Diagnostic => ({
        severity: 'error',
        code: 'HOLE_TOO_SMALL',
        message: `Hole ${h.id} must be at least as wide as the glass is thick (${inches(p.glass.thicknessTicks)})`,
        target: { panelId: p.id, featureIds: [h.id] },
      })),
  );

const notchRadius: ValidationRule = (panels, { rules }) =>
  panels.flatMap((p) =>
    p.features
      .filter((f) => f.kind === 'notch' && f.radiusTicks < rules.validation.notchMinRadiusTicks)
      .map((f): Diagnostic => ({
        severity: 'error',
        code: 'NOTCH_RADIUS_TOO_SMALL',
        message: `Notch ${f.id} needs an inside radius of at least ${inches(rules.validation.notchMinRadiusTicks)}`,
        target: { panelId: p.id, featureIds: [f.id] },
      })),
  );

const doorWeight: ValidationRule = (panels, { rules, hingeRatingGrams }) =>
  panels
    .filter((p) => p.role === 'door')
    .flatMap((p): Diagnostic[] => {
      const rating = hingeRatingGrams?.get(p.id);
      if (rating === undefined) {
        return [
          {
            severity: 'warning',
            code: 'HINGE_RATING_UNKNOWN',
            message: `The hinges on door ${p.id} have no weight rating; check them by hand`,
            target: { panelId: p.id },
          },
        ];
      }
      const grams = doorWeightGrams(p, rules.validation.densityMgPerCm3);
      if (grams <= BigInt(rating)) return [];
      return [
        {
          severity: 'error',
          code: 'DOOR_TOO_HEAVY',
          message: `Door ${p.id} weighs ${grams} g; its hinges are rated for ${rating} g`,
          target: { panelId: p.id },
        },
      ];
    });

const oven: ValidationRule = (panels, { rules }) =>
  panels
    .filter(({ cutSize: { widthTicks: w, heightTicks: h } }) => {
      const v = rules.validation;
      return Math.min(w, h) > v.ovenMaxShortTicks || Math.max(w, h) > v.ovenMaxLongTicks;
    })
    .map((p) => ({
      severity: 'error',
      code: 'PANEL_EXCEEDS_OVEN',
      message: `Panel ${p.id} is larger than the tempering oven (${inches(rules.validation.ovenMaxShortTicks)} × ${inches(rules.validation.ovenMaxLongTicks)})`,
      target: { panelId: p.id },
    }));

const measuresPresent: ValidationRule = (_, { requiredMeasures, measures }) =>
  requiredMeasures
    .filter((id) => !measures.some((m) => m.id === id))
    .map((id) => ({
      severity: 'error',
      code: 'MEASURE_MISSING',
      message: `Measure ${id} is required`,
      target: { measureId: id },
    }));

const measuresApproximate: ValidationRule = (_, { measures }) =>
  measures
    .filter((m) => m.accuracy === 'approximate')
    .map((m) => ({
      severity: 'warning',
      code: 'MEASURE_APPROXIMATE',
      message: `${m.label} is approximate; re-measure before ordering glass`,
      target: { measureId: m.id },
    }));

const measuresAddUp: ValidationRule = (_, { rules, measures, sumChecks = [] }) => {
  const value = new Map(measures.map((m) => [m.id, m.valueTicks]));
  return sumChecks.flatMap((c): Diagnostic[] => {
    const total = value.get(c.totalId);
    const parts = c.partIds.map((id) => value.get(id));
    if (total === undefined || parts.some((v) => v === undefined)) return [];
    const sum = parts.reduce<number>((s, v) => s + (v ?? 0), c.clearanceTicks);
    if (Math.abs(total - sum) <= rules.validation.sumToleranceTicks) return [];
    return [
      {
        severity: 'error',
        code: 'MEASURES_DONT_ADD_UP',
        message: `${c.partIds.join(' + ')} + clearances is ${inches(sum)}, but ${c.totalId} is ${inches(total)}`,
        target: { measureId: c.totalId },
      },
    ];
  });
};

export const VALIDATION_RULES: readonly ValidationRule[] = [
  holeEdgeDistance,
  holeDiameter,
  notchRadius,
  doorWeight,
  oven,
  measuresPresent,
  measuresApproximate,
  measuresAddUp,
];

export function validate(panels: readonly Panel[], ctx: ValidationContext): readonly Diagnostic[] {
  return VALIDATION_RULES.flatMap((rule) => rule(panels, ctx));
}
