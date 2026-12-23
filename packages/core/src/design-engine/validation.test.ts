import { describe, expect, it } from 'vitest';
import type { Feature } from '../geometry/features.js';
import { rect } from '../geometry/ring.js';
import type { Diagnostic } from './diagnostics.js';
import { DEFAULT_RULES } from './rules.js';
import { validate, type Measure, type Panel, type ValidationContext } from './validation.js';

const IN = 8128;
const T = 3 * 1016; // 3/8" = 3048 ticks
const R = IN / 4; // hole radius, ½" diameter

const ctx: ValidationContext = { rules: DEFAULT_RULES, requiredMeasures: [], measures: [] };
const codes = (ds: readonly Diagnostic[]) => ds.map((d) => d.code);

function panel(over: Partial<Panel> = {}): Panel {
  return {
    id: 'p1',
    role: 'fixed',
    shape: rect(20 * IN, 30 * IN),
    glass: { type: 'clear', thicknessTicks: T },
    edgework: [],
    features: [],
    cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN },
    ...over,
  };
}

const withFeature = (f: Feature) => panel({ features: [f] });
const panelWithHoleAt = (x: number, d = 2 * R) =>
  withFeature({ kind: 'hole', id: 'h1', center: { x, y: 15 * IN }, diameterTicks: d });

describe('holes', () => {
  it('hole edge distance exactly max(¼", 2t) = ¾" passes; one tick less fails', () => {
    expect(codes(validate([panelWithHoleAt(6096 + R)], ctx))).not.toContain(
      'HOLE_TOO_CLOSE_TO_EDGE',
    );
    const bad = validate([panelWithHoleAt(6096 + R - 1)], ctx);
    expect(bad).toContainEqual(
      expect.objectContaining({
        code: 'HOLE_TOO_CLOSE_TO_EDGE',
        severity: 'error',
        target: { panelId: 'p1', featureIds: ['h1'] },
      }),
    );
  });
  it('thin glass uses the ¼" floor instead of 2t', () => {
    const thin = (x: number) => ({
      ...panelWithHoleAt(x),
      glass: { type: 'clear', thicknessTicks: 508 },
    });
    expect(codes(validate([thin(2032 + R)], ctx))).toEqual([]);
    expect(codes(validate([thin(2032 + R - 1)], ctx))).toEqual(['HOLE_TOO_CLOSE_TO_EDGE']);
  });
  it('measures to the nearest edge, holes in the shape included', () => {
    const shape = {
      ...rect(20 * IN, 30 * IN),
      holes: [rect(IN, IN, { x: 10 * IN, y: 15 * IN }).outer],
    };
    expect(codes(validate([{ ...panelWithHoleAt(9 * IN + IN / 4), shape }], ctx))).toEqual([
      'HOLE_TOO_CLOSE_TO_EDGE',
    ]);
  });
  it('hole diameter = thickness passes, one tick less fails', () => {
    expect(codes(validate([panelWithHoleAt(10 * IN, T)], ctx))).toEqual([]);
    expect(codes(validate([panelWithHoleAt(10 * IN, T - 1)], ctx))).toEqual(['HOLE_TOO_SMALL']);
  });
});

describe('notches', () => {
  const notch = (radiusTicks: number): Feature => ({
    kind: 'notch',
    id: 'n1',
    edge: 0,
    offsetTicks: 2 * IN,
    widthTicks: 2 * IN,
    depthTicks: IN,
    radiusTicks,
  });
  it('notch radius 3/16" passes, 3/16" − 1 tick fails', () => {
    expect(codes(validate([withFeature(notch(1524))], ctx))).toEqual([]);
    expect(codes(validate([withFeature(notch(1523))], ctx))).toEqual(['NOTCH_RADIUS_TOO_SMALL']);
  });
});

describe('door weight', () => {
  const door = panel({
    role: 'door',
    shape: rect(32 * IN, 76 * IN),
    cutSize: { widthTicks: 32 * IN, heightTicks: 76 * IN },
  });
  const rating = (g: number | undefined) => ({ ...ctx, hingeRatingGrams: new Map([['p1', g]]) });
  it('that door on a 30 kg hinge pair → DOOR_TOO_HEAVY; on 45 kg → ok; rating unknown → HINGE_RATING_UNKNOWN warning', () => {
    expect(codes(validate([door], rating(30_000)))).toEqual(['DOOR_TOO_HEAVY']);
    expect(codes(validate([door], rating(37_362)))).toEqual([]);
    expect(codes(validate([door], rating(45_000)))).toEqual([]);
    expect(validate([door], rating(undefined))).toEqual([
      expect.objectContaining({ code: 'HINGE_RATING_UNKNOWN', severity: 'warning' }),
    ]);
    expect(codes(validate([door], ctx))).toEqual(['HINGE_RATING_UNKNOWN']);
  });
  it('fixed panels are not weighed', () => {
    expect(codes(validate([panel()], rating(1)))).toEqual([]);
  });
});

describe('oven', () => {
  const sized = (w: number, h: number) =>
    panel({ cutSize: { widthTicks: w * IN, heightTicks: h * IN } });
  it('97" × 130" panel → PANEL_EXCEEDS_OVEN; 96" × 130" passes', () => {
    expect(codes(validate([sized(97, 130)], ctx))).toEqual(['PANEL_EXCEEDS_OVEN']);
    expect(codes(validate([sized(96, 130)], ctx))).toEqual([]);
    expect(codes(validate([sized(130, 96)], ctx))).toEqual([]);
    expect(codes(validate([sized(50, 131)], ctx))).toEqual(['PANEL_EXCEEDS_OVEN']);
  });
});

describe('measures', () => {
  const m = (id: string, inches: number, accuracy: Measure['accuracy'] = 'accurate'): Measure => ({
    id,
    label: id,
    valueTicks: Math.round(inches * IN),
    accuracy,
  });
  it('missing required measure → MEASURE_MISSING with measureId', () => {
    const r = validate([], {
      ...ctx,
      requiredMeasures: ['width', 'height'],
      measures: [m('width', 30)],
    });
    expect(r).toEqual([
      expect.objectContaining({
        code: 'MEASURE_MISSING',
        severity: 'error',
        target: { measureId: 'height' },
      }),
    ]);
  });
  it('an approximate measure → MEASURE_APPROXIMATE warning', () => {
    expect(validate([], { ...ctx, measures: [m('width', 30, 'approximate')] })).toEqual([
      expect.objectContaining({
        code: 'MEASURE_APPROXIMATE',
        severity: 'warning',
        target: { measureId: 'width' },
      }),
    ]);
  });
  it('96" wall = 3 panels + 2 × 1/8" clearances ± 1/32" passes; off by 1/16" → MEASURES_DONT_ADD_UP', () => {
    const sum = (third: number) =>
      validate([], {
        ...ctx,
        measures: [m('wall', 96), m('a', 32), m('b', 32), m('c', third)],
        sumChecks: [{ totalId: 'wall', partIds: ['a', 'b', 'c'], clearanceTicks: 2 * (IN / 8) }],
      });
    expect(codes(sum(31.75))).toEqual([]);
    expect(codes(sum(31.75 + 1 / 32))).toEqual([]);
    expect(codes(sum(31.75 - 1 / 32))).toEqual([]);
    expect(sum(31.75 + 1 / 16)).toEqual([
      expect.objectContaining({
        code: 'MEASURES_DONT_ADD_UP',
        severity: 'error',
        target: { measureId: 'wall' },
      }),
    ]);
  });
  it('a sum check with a missing part is skipped (MEASURE_MISSING reports it)', () => {
    expect(
      validate([], {
        ...ctx,
        measures: [m('wall', 96)],
        sumChecks: [{ totalId: 'wall', partIds: ['a'], clearanceTicks: 0 }],
      }),
    ).toEqual([]);
  });
});
