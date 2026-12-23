import { createHash } from 'node:crypto';
import { canonicalJson } from '@openglazier/core/design-engine';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tx } from '../db/prisma.js';
import { DomainError, ValidationError } from '../errors.js';

export interface Replayable<T> {
  readonly status: number;
  readonly body: T;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;

/**
 * Runs `run` and stores its answer under `scope:key` in the same transaction, so a resend replays
 * the stored answer and never repeats the effect (field.md, idempotency). An advisory lock on the
 * scoped key serialises concurrent resends. A thrown error rolls back and stores nothing.
 */
export async function idempotent<T>(
  prisma: PrismaClient,
  o: {
    readonly scope: string;
    readonly key: string | undefined;
    readonly request: unknown;
    readonly now: Date;
    readonly ttlDays: number;
  },
  run: (tx: Tx) => Promise<Replayable<T>>,
): Promise<Replayable<T> & { readonly replayed: boolean }> {
  if (o.key === undefined || !UUID.test(o.key)) {
    throw new ValidationError(
      [
        {
          code: 'custom',
          path: ['idempotency-key'],
          message: 'Send an Idempotency-Key header (a uuid)',
          input: undefined,
        },
      ],
      'Idempotency-Key header required',
      'IDEMPOTENCY_KEY_REQUIRED',
    );
  }
  const key = `${o.scope}:${o.key.toLowerCase()}`;
  const requestHash = createHash('sha256').update(canonicalJson(o.request)).digest('hex');
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const row = await tx.idempotencyKey.findUnique({ where: { key } });
      if (row !== null && row.expiresAt > o.now) {
        if (row.requestHash !== requestHash) {
          throw new DomainError(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used for a different request.',
          );
        }
        return { ...(row.response as unknown as Replayable<T>), replayed: true };
      }
      // An expired row the hourly sweep has not reached yet counts as gone.
      if (row !== null) await tx.idempotencyKey.delete({ where: { key } });
      const answer = await run(tx);
      await tx.idempotencyKey.create({
        data: {
          key,
          requestHash,
          response: {
            status: answer.status,
            body: answer.body,
          } as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(o.now.getTime() + o.ttlDays * DAY_MS),
        },
      });
      return { status: answer.status, body: answer.body, replayed: false };
      // Site measures solve inside (field.md), so allow more than Prisma's 5 s default.
    },
    { timeout: 30_000 },
  );
}
