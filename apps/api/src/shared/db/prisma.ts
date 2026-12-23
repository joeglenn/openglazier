import { type Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

/** User text for Prisma `contains`: Prisma passes `%`, `_` and `\` to LIKE as wildcards and escape. */
export const likeText = (text: string): string => text.replace(/[\\%_]/g, '\\$&');

/** Pool of 10 (spec §4) unless the URL sets its own `connection_limit`. */
export function createPrisma(url: string): PrismaClient {
  const u = new URL(url);
  if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '10');
  return new PrismaClient({ datasourceUrl: u.toString() });
}

/** A Postgres `date` column, as Prisma reads and writes it (midnight UTC), from `YYYY-MM-DD`. */
export function dateColumn(ymd: string): Date;
export function dateColumn(ymd: string | null): Date | null;
export function dateColumn(ymd: string | null): Date | null {
  return ymd === null ? null : new Date(`${ymd}T00:00:00.000Z`);
}

/** A Postgres `date` column back to `YYYY-MM-DD`. */
export const ymdOf = (d: Date | null): string | null => d?.toISOString().slice(0, 10) ?? null;
