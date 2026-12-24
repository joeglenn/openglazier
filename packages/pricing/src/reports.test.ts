import { Money } from '@openglazier/core/units';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  costSplit,
  daysBetween,
  labourCost,
  lowerMedian,
  pnlGroup,
  ratioBp,
  weekStart,
} from './reports.js';

const $ = (c: number) => Money.cents(c);
const rate = $(8500); // SYNTHETIC $85.00/h

describe('report maths', () => {
  it('labour: 375 min = $531.25, 70 min = $99.17 (9916.67 half-up), 0 = 0', () => {
    expect(
      [labourCost(375, rate), labourCost(70, rate), labourCost(0, rate)].map((m) => m.cents),
    ).toEqual([53125n, 9917n, 0n]);
  });

  it('splits a costing: processing counts as glass, labour qty is minutes', () => {
    const s = costSplit({
      lines: [
        { kind: 'glass', key: 'clear|3048', qty: 1, unit: 'sqft', cost: $(50000) },
        { kind: 'process', key: 'edge:flat-polish', qty: 1, unit: 'linft', cost: $(13000) },
        { kind: 'hardware', key: 'HINGE', qty: 2, unit: 'each', cost: $(30000) },
        { kind: 'labour', key: 'labour', qty: 120, unit: 'hour', cost: $(17000) },
      ],
    });
    expect([s.glass.cents, s.hardware.cents, s.labour.cents, s.labourMinutes]).toEqual([
      63000n,
      30000n,
      17000n,
      120,
    ]);
  });

  it('rates are half-up and null on an empty denominator', () => {
    expect([ratioBp(2, 3), ratioBp(1, 3), ratioBp(3, 5), ratioBp(0, 0)]).toEqual([
      6667n,
      3333n,
      6000n,
      null,
    ]);
  });

  it('lower median and calendar days', () => {
    expect([
      lowerMedian([11, 1, 2, 2, 1]),
      lowerMedian([2, 8, 2]),
      lowerMedian([35, 1, 12, 4]),
      lowerMedian([]),
    ]).toEqual([2, 2, 4, null]);
    expect([
      daysBetween('2025-01-29', '2025-03-05'),
      daysBetween('2025-01-20', '2025-01-31'),
    ]).toEqual([35, 11]);
    expect([weekStart('2025-03-31'), weekStart('2025-04-10'), weekStart('2025-04-06')]).toEqual([
      '2025-03-31',
      '2025-04-07',
      '2025-03-31',
    ]);
  });

  it('groups: the margin is over the rows that have one (2998.5 bp → 2999)', () => {
    const row = (sell: number, cost: number, inv: number, act: number, hasActual: boolean) => ({
      quotedSell: $(sell),
      quotedCost: $(cost),
      invoiced: $(inv),
      actualCost: $(act),
      hasActual,
      quotedMinutes: 0,
      actualMinutes: 0,
    });
    const g = pnlGroup([
      row(200000, 110000, 200000, 148125, true),
      row(85000, 52000, 80000, 47917, true),
      row(300000, 180000, 150000, 0, false),
    ]);
    expect([
      g.jobs,
      g.marginJobs,
      g.invoiced.cents,
      g.actualCost.cents,
      g.actualMarginBp,
      g.quotedMarginBp,
    ]).toEqual([3, 2, 430000n, 196042n, 2999n, 4154n]);
    expect(pnlGroup([row(0, 0, 0, 0, false)]).quotedMarginBp).toBeNull();
  });

  it('refuses a malformed or impossible date instead of guessing', () => {
    expect(() => daysBetween('2025-1-5', '2025-01-06')).toThrow(RangeError);
    expect(() => weekStart('2025-02-30')).toThrow(RangeError);
  });

  it('weekStart is a Monday within 6 days (property)', async () => {
    await fc.assert(
      fc.property(
        fc.date({ min: new Date('2000-01-01'), max: new Date('2099-12-31'), noInvalidDate: true }),
        (d) => {
          const day = d.toISOString().slice(0, 10);
          const w = weekStart(day);
          expect(new Date(`${w}T00:00:00Z`).getUTCDay()).toBe(1);
          expect(daysBetween(w, day)).toBeGreaterThanOrEqual(0);
          expect(daysBetween(w, day)).toBeLessThan(7);
        },
      ),
    );
  });
});
