import type { PrismaClient } from '@prisma/client';
import type { Tx } from './db/prisma.js';

/** The calendar date (YYYY-MM-DD) in `timeZone` at `now`. */
export const todayIn = (timeZone: string, now: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);

/** Today in the company's timezone, for due and overdue checks (tasks, POs, the dashboard). */
export async function companyToday(db: Tx | PrismaClient, now: Date): Promise<string> {
  const p = await db.companyProfile.findFirst({ select: { timezone: true } });
  return todayIn(p?.timezone ?? 'America/Edmonton', now);
}
