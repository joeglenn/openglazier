import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { PgBoss } from 'pg-boss';

export interface Stoppable {
  readonly app?: FastifyInstance | undefined;
  readonly boss?: PgBoss | undefined;
  readonly cpu?: { destroy(): Promise<void> } | undefined;
  readonly pdf?: { close(): Promise<void> } | undefined;
  readonly prisma: PrismaClient;
}

/** Spec §4 order: stop HTTP, let in-flight jobs finish, stop the CPU and PDF pools, then the DB. */
export async function shutdown(parts: Stoppable, graceMs = 25_000): Promise<void> {
  await parts.app?.close();
  await parts.boss?.stop({ graceful: true, timeout: graceMs });
  await parts.cpu?.destroy();
  await parts.pdf?.close();
  await parts.prisma.$disconnect();
}
