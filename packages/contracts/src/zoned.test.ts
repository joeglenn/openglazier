import { describe, expect, it } from 'vitest';
import { addDays, zonedDayRange, zonedParts, zonedToUtc } from './zoned.js';

const TZS = ['America/Edmonton', 'America/Toronto', 'America/Regina'];
const DAYS = ['2026-10-31', '2026-11-01', '2026-11-02', '2027-03-13', '2027-03-14', '2027-03-15'];
const QUARTER = 15 * 60_000;

// Independent of zoned.ts: the wall time of an instant, read straight from Intl.
const wall = (ms: number, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(ms)
    .replace(', ', ' ');

/** Every instant on a 15-minute grid around `day`, keyed by the wall time it shows in `tz`. */
const instantsByWall = (day: string, tz: string): Map<string, number[]> => {
  const out = new Map<string, number[]>();
  const from = Date.parse(`${day}T00:00:00Z`) - 86_400_000;
  for (let ms = from; ms < from + 3 * 86_400_000; ms += QUARTER) {
    const w = wall(ms, tz);
    out.set(w, [...(out.get(w) ?? []), ms]);
  }
  return out;
};

const hhmm = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

describe('zoned time (Review Focus 1)', () => {
  it.each(TZS)(
    '%s: zonedParts(zonedToUtc(d, t)) round-trips every 15 min over the Nov 1 and Mar 14 changes',
    (tz) => {
      for (const d of DAYS) {
        const seen = instantsByWall(d, tz);
        for (let m = 0; m < 1440; m += 15) {
          const t = hhmm(m);
          const at = zonedToUtc(d, t, tz);
          const back = zonedParts(at, tz);
          const hits = seen.get(`${d} ${t}`);
          if (hits === undefined) {
            // Spring-forward gap: moved forward by the gap, same day.
            expect(back.date).toBe(d);
            expect(back.time > t).toBe(true);
          } else {
            expect([back.date, back.time]).toEqual([d, t]);
            expect(at.getTime()).toBe(Math.min(...hits));
          }
        }
      }
    },
  );

  it('an ambiguous fall-back time takes the earlier instant', () => {
    const tz = 'America/Toronto';
    const twice = [...instantsByWall('2026-11-01', tz)].find(
      ([w, hits]) => w.startsWith('2026-11-01') && hits.length === 2,
    );
    expect(twice).toBeDefined();
    const [w, hits] = twice ?? ['', []];
    const [date = '', time = ''] = w.split(' ');
    expect(zonedToUtc(date, time, tz).getTime()).toBe(Math.min(...hits));
  });

  it('a spring-forward gap time moves forward by the gap', () => {
    const tz = 'America/Toronto';
    const seen = instantsByWall('2027-03-14', tz);
    const gap = Array.from({ length: 96 }, (_, i) => hhmm(i * 15)).find(
      (t) => !seen.has(`2027-03-14 ${t}`),
    );
    expect(gap).toBeDefined();
    const t = gap ?? '';
    const before = zonedToUtc('2027-03-14', hhmm(Number(t.slice(0, 2)) * 60 - 15), tz);
    // The quarter before the gap and the gap time are 15 real minutes apart.
    expect(zonedToUtc('2027-03-14', t, tz).getTime() - before.getTime()).toBe(QUARTER);
  });

  it('zonedDayRange covers 7 local days whatever the offset change between them', () => {
    const r = zonedDayRange('2026-10-29', '2026-11-05', 'America/Toronto');
    expect(zonedParts(r.start, 'America/Toronto')).toMatchObject({
      date: '2026-10-29',
      time: '00:00',
    });
    expect(zonedParts(r.end, 'America/Toronto')).toMatchObject({
      date: '2026-11-05',
      time: '00:00',
    });
  });

  it('zonedParts gives the ISO weekday and accepts an ISO string', () => {
    const at = zonedToUtc('2026-11-02', '09:30', 'America/Regina');
    expect(zonedParts(at.toISOString(), 'America/Regina')).toEqual({
      date: '2026-11-02',
      time: '09:30',
      weekday: 1,
    });
    expect(
      zonedParts(zonedToUtc('2026-11-01', '23:59', 'America/Regina'), 'America/Regina'),
    ).toMatchObject({ weekday: 7 });
  });

  it('addDays does calendar arithmetic across months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-11-01', 7)).toBe('2026-11-08');
  });
});
