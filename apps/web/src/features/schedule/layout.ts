import { addDays, zonedToUtc, zonedParts } from '@openglazier/contracts';

/** Pure calendar geometry and labels; minutes are wall-clock minutes in the company timezone. */

export interface Placed {
  readonly id: string;
  /** Minutes from the top of the column. */
  readonly top: number;
  readonly height: number;
  readonly col: number;
  readonly cols: number;
}

interface Span {
  readonly startMin: number;
  readonly endMin: number;
}

/** Overlapping visits share the width: greedy columns per cluster of overlaps. */
export function layoutDay(visits: readonly (Span & { readonly id: string })[]): Placed[] {
  const sorted = visits.toSorted((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  const out: Placed[] = [];
  let cluster: { id: string; top: number; height: number; col: number }[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const p of cluster) out.push({ ...p, cols: colEnds.length });
    cluster = [];
    colEnds = [];
  };
  for (const v of sorted) {
    if (v.startMin >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= v.startMin);
    if (col < 0) col = colEnds.push(v.endMin) - 1;
    else colEnds[col] = v.endMin;
    cluster.push({ id: v.id, top: v.startMin, height: v.endMin - v.startMin, col });
    clusterEnd = Math.max(clusterEnd, v.endMin);
  }
  flush();
  return out;
}

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** The start a drop `offsetPx` below the column's top means, snapped to 15 min, on that day. */
export function dropToStart(
  date: string,
  offsetPx: number,
  pxPerMin: number,
  dayStartHour: number,
  tz: string,
): Date {
  const min = dayStartHour * 60 + Math.round(offsetPx / pxPerMin / 15) * 15;
  return zonedToUtc(date, hhmm(Math.min(Math.max(min, 0), 24 * 60 - 15)), tz);
}

/** Total booked time (S1): the length of the union, so an overlap counts once. */
export function bookedMinutes(visits: readonly Span[]): number {
  let total = 0;
  let end = -Infinity;
  for (const v of visits.toSorted((a, b) => a.startMin - b.startMin)) {
    total += Math.max(0, v.endMin - Math.max(v.startMin, end));
    end = Math.max(end, v.endMin);
  }
  return total;
}

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** A visit's wall-clock minutes on `date` (ends after midnight run to 24:00). */
export function spanOn(date: string, startsAt: string, endsAt: string, tz: string): Span {
  const s = zonedParts(startsAt, tz);
  const e = zonedParts(endsAt, tz);
  return {
    startMin: s.date === date ? minutesOf(s.time) : 0,
    endMin: e.date === date ? minutesOf(e.time) : 24 * 60,
  };
}

/** The same local time `days` later, or `minutes` later as an instant. */
export function shift(startsAt: string, tz: string, days: number, minutes: number): Date {
  const p = zonedParts(startsAt, tz);
  return new Date(zonedToUtc(addDays(p.date, days), p.time, tz).getTime() + minutes * 60_000);
}

/** The next Monday–Friday after `date`. */
export function nextWeekday(date: string): string {
  let d = addDays(date, 1);
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = addDays(d, 1);
  return d;
}

export function weekStart(date: string, startsOn: 'monday' | 'sunday'): string {
  const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 Sunday
  return addDays(date, -(startsOn === 'monday' ? (wd + 6) % 7 : wd));
}

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
/** A calendar date's label ("Mon, Jan 11"); dates are already company-local. */
export const dayLabel = (date: string) => dayFormat.format(new Date(`${date}T12:00:00Z`));

export const bookedLabel = (min: number) =>
  `${String(Math.floor(min / 60))} h${min % 60 === 0 ? '' : ` ${String(min % 60).padStart(2, '0')}`} booked`;

export const timeRange = (startsAt: string, endsAt: string, tz: string) =>
  `${zonedParts(startsAt, tz).time}–${zonedParts(endsAt, tz).time}`;
