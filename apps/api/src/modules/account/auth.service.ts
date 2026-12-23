import type { Prisma, PrismaClient, User } from '@prisma/client';
import { audit, type Actor } from '../../shared/audit.js';
import { open, seal } from '../../shared/crypto.js';
import type { Tx } from '../../shared/db/prisma.js';
import {
  ConflictError,
  TooManyAttemptsError,
  UnauthorizedError,
  fieldError,
} from '../../shared/errors.js';
import { hashPassword, verifyPassword } from './password.js';
import type { SessionStore } from './sessions.js';
import { acceptedStep, newTotpSecret, totpFor } from './totp.js';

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
  /** Revokes every session and returns a fresh one for the caller. */
  changePassword(
    userId: string,
    req: { currentPassword: string; newPassword: string },
    client: { ip: string; userAgent: string },
  ): Promise<{ token: string; csrf: string }>;
  enrollTotp(userId: string): Promise<{ otpauthUrl: string; secret: string }>;
  confirmTotp(userId: string, code: string, ip: string): Promise<void>;
  disableTotp(userId: string, password: string, ip: string): Promise<void>;
}

/** Sets the password, signs every session out and clears the lockout (CLI and Settings). */
export async function setPassword(
  tx: Tx,
  userId: string,
  password: string,
  actor: Partial<Actor>,
): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(password) },
  });
  await tx.session.deleteMany({ where: { userId } });
  await tx.loginAttempt.deleteMany();
  await audit(tx, { action: 'auth.password.change', entity: 'users', entityId: userId, ...actor });
}

/** TOTP on or off, audited in the same transaction. */
async function setTotp(
  prisma: PrismaClient,
  userId: string,
  data: Prisma.UserUpdateInput & { totpEnabled: boolean },
  ip: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data });
    const diff = { enabled: data.totpEnabled };
    await audit(tx, {
      action: 'auth.totp.change',
      entity: 'users',
      entityId: userId,
      diff,
      actorId: userId,
      ip,
    });
  });
}

const invalid = () =>
  new UnauthorizedError('Email, password or code is wrong.', 'INVALID_CREDENTIALS');

export function createAuthService(
  prisma: PrismaClient,
  sessions: SessionStore,
  clock: () => Date,
  encryptionKey: Buffer,
): AuthService {
  const throttle = createLoginThrottle(prisma);
  const owner = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

  /** Claims the code's time step atomically, so two requests cannot both use one code. */
  async function useTotp(user: User, code: string, now: Date): Promise<boolean> {
    if (user.totpSecretEnc === null) return false;
    const totp = totpFor(open(encryptionKey, user.totpSecretEnc), user.email);
    const step = acceptedStep(totp, code, now, user.totpLastStep);
    if (step === null) return false;
    const claimed = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return claimed.count === 1;
  }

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
      if (user.totpEnabled) {
        if (req.totp === undefined) {
          throw new UnauthorizedError(
            'Enter the code from your authenticator app.',
            'TOTP_REQUIRED',
          );
        }
        if (!(await useTotp(user, req.totp, now))) throw invalid();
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

    async changePassword(userId, req, client) {
      const user = await owner(userId);
      if (!(await verifyPassword(user.passwordHash, req.currentPassword))) {
        throw fieldError('currentPassword', 'Current password is wrong');
      }
      return prisma.$transaction(async (tx) => {
        await setPassword(tx, userId, req.newPassword, { actorId: userId, ip: client.ip });
        return sessions.create(tx, userId, client, clock());
      });
    },

    async enrollTotp(userId) {
      const user = await owner(userId);
      if (user.totpEnabled) throw new ConflictError('Two-factor sign-in is already on.');
      const secret = newTotpSecret();
      await prisma.user.update({
        where: { id: userId },
        data: { totpSecretEnc: seal(encryptionKey, secret), totpLastStep: null },
      });
      return { otpauthUrl: totpFor(secret, user.email).toString(), secret };
    },

    async confirmTotp(userId, code, ip) {
      const user = await owner(userId);
      if (user.totpEnabled || user.totpSecretEnc === null) {
        throw new ConflictError('Start two-factor setup first.');
      }
      if (!(await useTotp(user, code, clock()))) throw fieldError('code', 'That code is wrong');
      await setTotp(prisma, userId, { totpEnabled: true }, ip);
    },

    async disableTotp(userId, password, ip) {
      const user = await owner(userId);
      if (!(await verifyPassword(user.passwordHash, password))) {
        throw fieldError('password', 'Password is wrong');
      }
      await setTotp(
        prisma,
        userId,
        { totpEnabled: false, totpSecretEnc: null, totpLastStep: null },
        ip,
      );
    },
  };
}
