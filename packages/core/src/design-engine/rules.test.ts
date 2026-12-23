import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, RuleSet } from './rules.js';

const withGap = (gapTicks: number) => ({
  ...DEFAULT_RULES,
  deductions: [{ junction: 'wall-glass', gapTicks }],
});

describe('RuleSet', () => {
  it('DEFAULT_RULES parses', () => {
    expect(RuleSet.parse(DEFAULT_RULES)).toEqual(DEFAULT_RULES);
  });
  it('DEFAULT_RULES carries the documented thresholds', () => {
    expect(DEFAULT_RULES.validation).toEqual({
      holeEdgeMinTicks: 2032,
      holeEdgeThicknessFactor: 2,
      notchMinRadiusTicks: 1524,
      ovenMaxShortTicks: 96 * 8128,
      ovenMaxLongTicks: 130 * 8128,
      sumToleranceTicks: 254,
      densityMgPerCm3: 2500,
    });
  });
  it('takes a negative gap (an add-on) and rejects a fractional tick', () => {
    expect(RuleSet.safeParse(withGap(0)).success).toBe(true);
    expect(RuleSet.safeParse(withGap(-1)).success).toBe(true);
    expect(RuleSet.safeParse(withGap(1.5)).success).toBe(false);
  });
  it('rejects an unknown junction, an empty placement band list and fractional params', () => {
    expect(
      RuleSet.safeParse({ ...withGap(1), deductions: [{ junction: 'x', gapTicks: 1 }] }).success,
    ).toBe(false);
    const placement = { role: 'hinge', bands: [], edgeOffsetTicks: 0 };
    expect(RuleSet.safeParse({ ...DEFAULT_RULES, placements: [placement] }).success).toBe(false);
    expect(
      RuleSet.safeParse({
        ...DEFAULT_RULES,
        placements: [{ ...placement, bands: [{ upToTicks: 60 * 8128, count: 2 }] }],
        params: { 'shower.doorWidthTicks': 1.5 },
      }).success,
    ).toBe(false);
  });
});
