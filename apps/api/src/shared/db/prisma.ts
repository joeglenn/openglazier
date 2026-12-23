import { type Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

/** Pool of 10 (spec §4) unless the URL sets its own `connection_limit`. */
export function createPrisma(url: string): PrismaClient {
  const u = new URL(url);
  if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '10');
  return new PrismaClient({ datasourceUrl: u.toString() });
}
