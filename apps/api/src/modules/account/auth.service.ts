import type { PrismaClient } from '@prisma/client';
import { TooManyAttemptsError, UnauthorizedError } from '../../shared/errors.js';
import { verifyPassword } from './password.js';
import type { SessionStore } from './sessions.js';

export interface LoginThrottle {
  /** Counts this attempt against every key; refuses once a key is past the limit. */
  hit(
    keys: readonly string[],
    now: Date,
  ): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>;
  reset(keys: readonly string[]): Promise<void>;
}

export const LOGIN_LIMIT = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;

/**
 * Count first, then decide: an atomic upsert per key, so a burst of parallel guesses cannot all
 * pass a read-then-write check.
 */
export function createLoginThrottle(prisma: PrismaClient): LoginThrottle {
  return {
    async hit(keys, now) {
      const cutoff = new Date(now.getTime() - LOGIN_WINDOW_MS);
      for (const key of keys) {
        const [row] = await prisma.$queryRaw<{ count: number; window_start: Date }[]>`
          INSERT INTO login_attempts (id, key, window_start, count, updated_at)
          VALUES (gen_random_uuid(), ${key}, ${now}, 1, ${now})
          ON CONFLICT (key) DO UPDATE SET
            count = CASE WHEN login_attempts.window_start <= ${cutoff} THEN 1
                         ELSE login_attempts.count + 1 END,
            window_start = CASE WHEN login_attempts.window_start <= ${cutoff} THEN ${now}
                                ELSE login_attempts.window_start END,
            updated_at = ${now}
          RETURNING count, window_start`;
        if (row !== undefined && row.count > LOGIN_LIMIT) {
          const ms = row.window_start.getTime() + LOGIN_WINDOW_MS - now.getTime();
          return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)) };
        }
      }
      return { allowed: true };
    },

    async reset(keys) {
      await prisma.loginAttempt.deleteMany({ where: { key: { in: [...keys] } } });
    },
  };
}

export interface AuthService {
  login(
    req: { email: string; password: string; totp?: string | undefined },
    client: { ip: string; userAgent: string },
    replacing: string | undefined,
  ): Promise<{ email: string; token: string; csrf: string }>;
  me(userId: string): Promise<{ email: string; totpEnabled: boolean }>;
}

const invalid = () =>
  new UnauthorizedError('Email, password or code is wrong.', 'INVALID_CREDENTIALS');

export function createAuthService(
  prisma: PrismaClient,
  sessions: SessionStore,
  clock: () => Date,
): AuthService {
  const throttle = createLoginThrottle(prisma);
  return {
    async login(req, client, replacing) {
      const now = clock();
      const email = req.email.toLowerCase();
      const keys = [`ip:${client.ip}`, `email:${email}`];
      const gate = await throttle.hit(keys, now);
      if (!gate.allowed) throw new TooManyAttemptsError(gate.retryAfterSeconds);
      const user = await prisma.user.findUnique({ where: { email } });
      if (!(await verifyPassword(user?.passwordHash, req.password)) || user === null) {
        throw invalid();
      }
      await throttle.reset(keys);
      // Rotate: whatever session the browser had before the login is gone.
      if (replacing !== undefined) await sessions.destroy(replacing);
      const session = await prisma.$transaction((tx) => sessions.create(tx, user.id, client, now));
      return { email: user.email, ...session };
    },

    async me(userId) {
      return prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true, totpEnabled: true },
      });
    },
  };
}
