import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SetupRequestSchema } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import { ConflictError, ForbiddenError } from '../../shared/errors.js';
import { hashPassword } from './password.js';
import type { SessionStore } from './sessions.js';

export type SetupInput = z.output<typeof SetupRequestSchema>;

export interface SetupService {
  status(): Promise<{ configured: boolean }>;
  /** A fresh token (the old one stops working) while unconfigured; null once configured. */
  ensureSetupToken(): Promise<string | null>;
  complete(
    req: SetupInput,
    meta: { ip: string; userAgent: string },
  ): Promise<{ email: string; token: string; csrf: string }>;
}

export const SETUP_TOKEN_TTL_MS = 24 * 3_600_000;

/** Absent optional fields become NULL columns. */
export function profileColumns(c: SetupInput['company']) {
  return {
    name: c.name ?? null,
    phone: c.phone ?? null,
    email: c.email ?? null,
    address: c.address ?? null,
    gstNumber: c.gstNumber ?? null,
  };
}

const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest();

interface LockedRow {
  id: string;
  setup_completed_at: Date | null;
  setup_token_hash: string;
  setup_token_expires_at: Date | null;
}

export function createSetupService(
  prisma: PrismaClient,
  sessions: SessionStore,
  clock: () => Date,
): SetupService {
  return {
    async status() {
      const done = await prisma.instanceSettings.count({
        where: { setupCompletedAt: { not: null } },
      });
      return { configured: done > 0 };
    },

    async ensureSetupToken() {
      const token = randomBytes(24).toString('base64url');
      const data = {
        setupTokenHash: sha256(token).toString('hex'),
        setupTokenExpiresAt: new Date(clock().getTime() + SETUP_TOKEN_TTL_MS),
      };
      return prisma.$transaction(async (tx) => {
        const row = await tx.instanceSettings.findFirst();
        if (row?.setupCompletedAt) return null;
        if (row) await tx.instanceSettings.update({ where: { id: row.id }, data });
        else await tx.instanceSettings.create({ data });
        return token;
      });
    },

    complete(req, meta) {
      const now = clock();
      return prisma.$transaction(async (tx) => {
        // The row lock makes concurrent setups queue here; the loser then sees setup_completed_at.
        const [row] = await tx.$queryRaw<LockedRow[]>`
          SELECT id, setup_completed_at, setup_token_hash, setup_token_expires_at
          FROM instance_settings LIMIT 1 FOR UPDATE`;
        if (row?.setup_completed_at) {
          throw new ConflictError('Setup is already done.', undefined, 'ALREADY_CONFIGURED');
        }
        const stored = Buffer.from(row?.setup_token_hash ?? '', 'hex');
        const sent = sha256(req.setupToken);
        const valid =
          row !== undefined &&
          stored.length === sent.length &&
          timingSafeEqual(stored, sent) &&
          row.setup_token_expires_at !== null &&
          row.setup_token_expires_at > now;
        if (!valid) {
          throw new ForbiddenError(
            'INVALID_SETUP_TOKEN',
            'The setup token is wrong or expired. Run `openglazier setup-token` for a new one.',
          );
        }
        const email = req.owner.email.toLowerCase();
        const user = await tx.user.create({
          data: { email, passwordHash: await hashPassword(req.owner.password) },
        });
        await tx.companyProfile.create({
          data: {
            ...profileColumns(req.company),
            units: req.units,
            timezone: req.timezone,
            createdBy: user.id,
          },
        });
        await tx.instanceSettings.update({
          where: { id: row.id },
          data: {
            domain: req.domain ?? null,
            publicBaseUrl: req.domain === undefined ? null : `https://${req.domain}`,
            setupCompletedAt: now,
            setupTokenHash: '',
            setupTokenExpiresAt: null,
          },
        });
        return { email, ...(await sessions.create(tx, user.id, meta, now)) };
      });
    },
  };
}
