// Company-timezone conversions with Intl only: no offset is ever written down, because the
// runtime's tzdata decides it (Alberta's rules changed in tzdata 2026c).

export interface LocalParts {
  readonly date: string /* YYYY-MM-DD */;
  readonly time: string /* HH:MM */;
  readonly weekday: number /* 1 Mon … 7 Sun */;
}

const DAY_MS = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

const format = (timeZone: string): Intl.DateTimeFormat => {
  let f = formats.get(timeZone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formats.set(timeZone, f);
  }
  return f;
};

const numericParts = (ms: number, timeZone: string): Record<string, number> =>
  Object.fromEntries(
    format(timeZone)
      .formatToParts(ms)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)]),
  );

/** The wall time of `ms` in `timeZone`, as if that wall time were UTC. */
const wallMs = (ms: number, timeZone: string): number => {
  const p = numericParts(ms, timeZone);
  const n = (k: string): number => p[k] ?? Number.NaN;
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
};

const offsetMs = (ms: number, timeZone: string): number =>
  wallMs(ms, timeZone) - Math.floor(ms / 1000) * 1000;

const ymd = (date: string): [number, number, number] => {
  const [y = Number.NaN, m = Number.NaN, d = Number.NaN] = date.split('-').map(Number);
  return [y, m, d];
};

export function zonedParts(instant: Date | string, timeZone: string): LocalParts {
  const iso = new Date(wallMs(new Date(instant).getTime(), timeZone)).toISOString();
  const date = iso.slice(0, 10);
  return { date, time: iso.slice(11, 16), weekday: new Date(iso).getUTCDay() || 7 };
}

/** The instant whose local wall time in `timeZone` is `date time`. A time in a spring-forward gap
 * moves forward by the gap; an ambiguous fall-back time takes the earlier instant. */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = ymd(date);
  const [h = Number.NaN, mi = Number.NaN] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  // The offsets a day either side bracket at most one change of rules.
  const before = wall - offsetMs(wall - DAY_MS, timeZone);
  const after = wall - offsetMs(wall + DAY_MS, timeZone);
  const fits = [before, after].filter((c) => wallMs(c, timeZone) === wall);
  // In a gap neither fits; the old offset lands the gap's length later.
  return new Date(fits.length > 0 ? Math.min(...fits) : before);
}

/** [start, end) instants of local days from…to (exclusive). */
export function zonedDayRange(
  from: string,
  to: string,
  timeZone: string,
): { readonly start: Date; readonly end: Date } {
  return { start: zonedToUtc(from, '00:00', timeZone), end: zonedToUtc(to, '00:00', timeZone) };
}

/** Calendar arithmetic on YYYY-MM-DD (UTC noon, so no zone can shift the day). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = ymd(date);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}
