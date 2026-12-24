import { addDays } from '@openglazier/contracts';

const pad = (n: number) => String(n).padStart(2, '0');

/** The first day of the month `back` months before `date`'s month (integer maths, no Date). */
export function monthStart(date: string, back = 0): string {
  const t = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 - back;
  return `${String(Math.floor(t / 12))}-${pad((t % 12) + 1)}-01`;
}

/** The filter row's period presets, as `[label, from, to]`, for the company's `today`. */
export function presets(today: string): readonly (readonly [string, string, string])[] {
  const quarter = monthStart(today, (Number(today.slice(5, 7)) - 1) % 3);
  return [
    ['This month', monthStart(today), today],
    ['Last quarter', monthStart(quarter, 3), addDays(quarter, -1)],
    ['Year to date', `${today.slice(0, 4)}-01-01`, today],
    ['Last 12 months', monthStart(today, 11), today],
  ];
}
