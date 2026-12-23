import { describe, expect, it } from 'vitest';
import { billableSqftQuarters, TICKS2_PER_SQFT, TICKS_PER_FOOT } from './area.js';
import type { MinBillableArea } from './types.js';

// SYNTHETIC: the Prairie fixture's rule (min 3 sq ft per lite, round up to the next ¼ sq ft).
const PRAIRIE: MinBillableArea = { minSqftQuarters: 12, roundUpToQuarter: true };
const sq = (wIn: number, hIn: number) => wIn * 8128 * hIn * 8128;

describe('billableSqftQuarters', () => {
  it('uses exact foot constants', () => {
    expect(TICKS_PER_FOOT).toBe(12 * 8128);
    expect(TICKS2_PER_SQFT).toBe(TICKS_PER_FOOT * TICKS_PER_FOOT);
  });

  it('12"×24" (2 sq ft) bills the 3 sq ft minimum', () => {
    expect(billableSqftQuarters(sq(12, 24), PRAIRIE)).toBe(12);
  });

  it('20"×30" (4.1667 sq ft) rounds up to 4.25', () => {
    expect(billableSqftQuarters(sq(20, 30), PRAIRIE)).toBe(17);
  });

  it('exactly 4 sq ft stays 4', () => {
    expect(billableSqftQuarters(sq(24, 24), PRAIRIE)).toBe(16);
  });

  it('no rule bills the exact quarters, rounded up', () => {
    expect(billableSqftQuarters(sq(20, 30), undefined)).toBe(17);
  });

  it('roundUpToQuarter false rounds half-up to the nearest quarter', () => {
    const nearest: MinBillableArea = { minSqftQuarters: 0, roundUpToQuarter: false };
    expect(billableSqftQuarters(sq(20, 30), nearest)).toBe(17); // 16.67 → 17
    expect(billableSqftQuarters(sq(24, 24.5), nearest)).toBe(16); // 16.33 → 16
    expect(billableSqftQuarters(sq(18, 19), nearest)).toBe(10); // 9.5 → 10
  });

  it('a 100 ft × 100 ft area stays exact', () => {
    expect(billableSqftQuarters(1_200 * 8128 * 1_200 * 8128, undefined)).toBe(40_000);
  });
});
