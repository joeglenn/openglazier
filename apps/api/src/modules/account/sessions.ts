import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';

export interface Session {
  readonly userId: string;
  readonly expiresAt: Date;
}

export interface SessionStore {
  /** 32 random bytes, base64url. Only sha256(token) is stored. */
  create(
    tx: Tx,
    userId: string,
    meta: { ip: string; userAgent: string },
    now: Date,
  ): Promise<{ token: string; csrf: string }>;
  /** Null when unknown or expired. */
  read(token: string, now: Date): Promise<Session | null>;
  destroy(token: string): Promise<void>;
  /** Deletes expired rows and returns how many. */
  sweep(now: Date): Promise<number>;
}

export const SESSION_TTL_MS = 30 * 86_400_000;
const TOUCH_AFTER_MS = 60_000;

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** CSRF token derived from the session token: unforgeable without it, so nothing extra to store. */
export const csrfFor = (token: string): string =>
  createHash('sha256').update(`og_csrf:${token}`).digest('base64url');

export function createSessionStore(prisma: PrismaClient): SessionStore {
  return {
    async create(tx, userId, meta, now) {
      const token = randomBytes(32).toString('base64url');
      await tx.session.create({
        data: {
          idHash: sha256(token),
          userId,
          ip: meta.ip,
          userAgent: meta.userAgent,
          createdAt: now,
          lastSeenAt: now,
          expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
        },
      });
      return { token, csrf: csrfFor(token) };
    },

    async read(token, now) {
      const row = await prisma.session.findUnique({ where: { idHash: sha256(token) } });
      if (row === null || row.expiresAt <= now) return null;
      if (now.getTime() - row.lastSeenAt.getTime() <= TOUCH_AFTER_MS) {
        return { userId: row.userId, expiresAt: row.expiresAt };
      }
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
      // updateMany: a logout racing this request must not turn it into a 500.
      await prisma.session.updateMany({
        where: { id: row.id },
        data: { lastSeenAt: now, expiresAt },
      });
      return { userId: row.userId, expiresAt };
    },

    async destroy(token) {
      await prisma.session.deleteMany({ where: { idHash: sha256(token) } });
    },

    async sweep(now) {
      return (await prisma.session.deleteMany({ where: { expiresAt: { lte: now } } })).count;
    },
  };
}
