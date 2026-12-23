import { randomBytes } from 'node:crypto';
import type { FieldDevice, PairingLink } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { IllegalTransitionError } from '../../shared/domain/state-machine.js';
import { NotFoundError } from '../../shared/errors.js';
import type { FieldDeviceStore } from '../../shared/http/auth-hook.js';
import { csrfFor } from '../account/sessions.js';
import { baseUrl, findToken, hashToken, mintToken } from '../sales/index.js';

const DEVICE_TTL_MS = 180 * 86_400_000;
const PAIR_TTL_MS = 15 * 60_000;
const TOUCH_AFTER_MS = 60_000;
export const DEVICE_COOKIE_MAX_AGE = DEVICE_TTL_MS / 1000;

/** One answer for every bad, used or expired pairing token, so a guess learns nothing. */
const badLink = () => new NotFoundError('Pairing link', 'link');

/** "Android", "iPhone"…: enough for the owner to tell two phones apart in Settings. */
const labelOf = (ua: string): string =>
  ['iPhone', 'iPad', 'Android', 'Windows', 'Macintosh', 'Linux'].find((os) => ua.includes(os)) ??
  'Phone';

export function createFieldDeviceStore(prisma: PrismaClient): FieldDeviceStore {
  return {
    async read(token, now) {
      const row = await prisma.fieldDevice.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { crewMember: { select: { name: true, active: true } } },
      });
      if (row?.revokedAt !== null || row.expiresAt <= now || !row.crewMember.active) {
        return null;
      }
      if (row.lastSeenAt === null || now.getTime() - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
        // updateMany: a revoke racing this request must not turn it into a 500.
        await prisma.fieldDevice.updateMany({
          where: { id: row.id, revokedAt: null },
          data: { lastSeenAt: now, expiresAt: new Date(now.getTime() + DEVICE_TTL_MS) },
        });
      }
      return {
        kind: 'crew',
        deviceId: row.id,
        crewMemberId: row.crewMemberId,
        name: row.crewMember.name,
      };
    },
  };
}

const toDevice = (d: {
  id: string;
  crewMemberId: string;
  label: string;
  createdAt: Date;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
}): FieldDevice => ({
  id: d.id,
  crewMemberId: d.crewMemberId,
  label: d.label,
  createdAt: d.createdAt.toISOString(),
  lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
  revokedAt: d.revokedAt?.toISOString() ?? null,
});

export interface DeviceService {
  /** A single-use pairing link, valid 15 minutes; the token sits in the URL fragment. */
  pairingLink(crewMemberId: string, origin: string): Promise<PairingLink>;
  pair(
    raw: string,
    meta: { ip: string; userAgent: string },
  ): Promise<{ token: string; csrf: string; crewMemberName: string }>;
  /** Newest first. */
  list(crewMemberId: string): Promise<FieldDevice[]>;
  revoke(id: string): Promise<void>;
}

export function createDeviceService(deps: {
  prisma: PrismaClient;
  clock: () => Date;
}): DeviceService {
  const { prisma, clock } = deps;
  return {
    pairingLink: (crewMemberId, origin) =>
      prisma.$transaction(async (tx) => {
        const crew = await tx.crewMember.findUnique({ where: { id: crewMemberId } });
        if (crew === null) throw new NotFoundError('Crew member', crewMemberId);
        if (!crew.active) throw new IllegalTransitionError('inactive', 'pair');
        const now = clock();
        const { token, expiresAt } = await mintToken(
          tx,
          crewMemberId,
          now,
          'field-pair',
          new Date(now.getTime() + PAIR_TTL_MS),
        );
        return {
          url: `${await baseUrl(tx, origin)}/pair#${token}`,
          expiresAt: expiresAt.toISOString(),
        };
      }),

    pair: (raw, meta) =>
      prisma.$transaction(async (tx) => {
        const now = clock();
        const found = await findToken(tx, raw, now, 'field-pair');
        if (found === null) throw badLink();
        // Single use: only the request that revokes the token goes on.
        const used = await tx.portalToken.updateMany({
          where: { id: found.tokenId, revokedAt: null },
          data: { revokedAt: now },
        });
        const crew = await tx.crewMember.findUnique({ where: { id: found.subjectId } });
        if (used.count === 0 || crew?.active !== true) throw badLink();
        const token = randomBytes(32).toString('base64url');
        await tx.fieldDevice.create({
          data: {
            crewMemberId: crew.id,
            tokenHash: hashToken(token),
            label: labelOf(meta.userAgent),
            lastSeenAt: now,
            expiresAt: new Date(now.getTime() + DEVICE_TTL_MS),
            createdAt: now,
          },
        });
        return { token, csrf: csrfFor(token), crewMemberName: crew.name };
      }),

    async list(crewMemberId) {
      if ((await prisma.crewMember.count({ where: { id: crewMemberId } })) === 0) {
        throw new NotFoundError('Crew member', crewMemberId);
      }
      const rows = await prisma.fieldDevice.findMany({
        where: { crewMemberId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return rows.map(toDevice);
    },

    async revoke(id) {
      const d = await prisma.fieldDevice.findUnique({ where: { id } });
      if (d === null) throw new NotFoundError('Device', id);
      await prisma.fieldDevice.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: clock() },
      });
    },
  };
}
