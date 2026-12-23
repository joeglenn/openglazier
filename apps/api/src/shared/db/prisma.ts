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
