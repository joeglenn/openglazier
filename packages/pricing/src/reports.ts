import { Money } from '@openglazier/core/units';
import type { Costing } from './price-design.js';
import { marginBp } from './strategies.js';
import type { TargetKind } from './types.js';

const DAY_MS = 86_400_000;

const sum = (ms: readonly Money[]): Money => ms.reduce((a, m) => a.add(m), Money.zero());

/** A design line's frozen split, per unit: glass includes processing; the rest of `cost` is "other". */
export function costSplit(c: Pick<Costing, 'lines'>): {
  readonly glass: Money;
  readonly hardware: Money;
  readonly labour: Money;
  readonly labourMinutes: number;
} {
  const of = (...kinds: TargetKind[]) =>
    sum(c.lines.filter((l) => kinds.includes(l.kind)).map((l) => l.cost));
  const labourMinutes = c.lines.filter((l) => l.kind === 'labour').reduce((a, l) => a + l.qty, 0);
  return {
    glass: of('glass', 'process'),
    hardware: of('hardware'),
    labour: of('labour'),
    labourMinutes,
  };
}

/** minutes × rate ÷ 60, half-up (job costing's rule). */
export function labourCost(minutes: number, ratePerHour: Money): Money {
  return ratePerHour.mulFrac(BigInt(minutes), 60n);
}

/** n ÷ d in basis points, half-up; null when d = 0. */
export function ratioBp(n: number, d: number): bigint | null {
  return d === 0 ? null : Money.cents(n).mulFrac(10_000n, BigInt(d)).cents;
}

/** The lower median of whole numbers; null for none. */
export function lowerMedian(xs: readonly number[]): number | null {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[(sorted.length - 1) >> 1] ?? null;
}

/** A YYYY-MM-DD as UTC midnight in ms, so day maths never sees a local offset or DST. */
function utcDay(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  // Date.UTC rolls 2025-02-30 over to March, so a date must survive the round trip.
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`expected a YYYY-MM-DD date, got ${date}`);
  }
  return t;
}

/** Whole calendar days from one YYYY-MM-DD to another (negative if earlier). */
export function daysBetween(from: string, to: string): number {
  return (utcDay(to) - utcDay(from)) / DAY_MS;
}

/** The Monday on or before a YYYY-MM-DD. */
export function weekStart(date: string): string {
  const t = utcDay(date);
  const back = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - back * DAY_MS).toISOString().slice(0, 10);
}

export interface PnlInput {
  readonly quotedSell: Money;
  readonly quotedCost: Money;
  readonly invoiced: Money;
  readonly actualCost: Money;
  readonly hasActual: boolean;
  readonly quotedMinutes: number;
  readonly actualMinutes: number;
}

const marginOrNull = (cost: Money, sell: Money): bigint | null =>
  sell.cents > 0n ? marginBp(cost, sell) : null;

/** Sums a group; the actual margin is over the rows with `hasActual` only. */
export function pnlGroup(rows: readonly PnlInput[]): {
  readonly jobs: number;
  readonly marginJobs: number;
  readonly quotedSell: Money;
  readonly quotedCost: Money;
  readonly quotedMarginBp: bigint | null;
  readonly invoiced: Money;
  readonly actualCost: Money;
  readonly actualMarginBp: bigint | null;
  readonly quotedMinutes: number;
  readonly actualMinutes: number;
} {
  const withActual = rows.filter((r) => r.hasActual);
  const quotedSell = sum(rows.map((r) => r.quotedSell));
  const quotedCost = sum(rows.map((r) => r.quotedCost));
  return {
    jobs: rows.length,
    marginJobs: withActual.length,
    quotedSell,
    quotedCost,
    quotedMarginBp: marginOrNull(quotedCost, quotedSell),
    invoiced: sum(rows.map((r) => r.invoiced)),
    actualCost: sum(rows.map((r) => r.actualCost)),
    actualMarginBp: marginOrNull(
      sum(withActual.map((r) => r.actualCost)),
      sum(withActual.map((r) => r.invoiced)),
    ),
    quotedMinutes: rows.reduce((a, r) => a + r.quotedMinutes, 0),
    actualMinutes: rows.reduce((a, r) => a + r.actualMinutes, 0),
  };
}
