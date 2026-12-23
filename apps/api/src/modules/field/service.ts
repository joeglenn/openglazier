import {
  FIELD_DEFAULTS,
  FieldSettingsSchema,
  type FieldMe,
  type FieldSettings,
  type Units,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import type { Principal } from '../../shared/http/auth-hook.js';

/** instance_settings.field over the defaults (an empty object until the owner saves). */
export async function readFieldSettings(db: Tx | PrismaClient): Promise<FieldSettings> {
  const row = await db.instanceSettings.findFirst({ select: { field: true } });
  return FieldSettingsSchema.parse({ ...FIELD_DEFAULTS, ...(row?.field as object | undefined) });
}

export interface FieldService {
  me(p: Principal): Promise<FieldMe>;
}

export function createFieldService(deps: { prisma: PrismaClient }): FieldService {
  const { prisma } = deps;
  return {
    async me(p) {
      const [profile, settings] = await Promise.all([
        prisma.companyProfile.findFirst({ select: { timezone: true, units: true } }),
        readFieldSettings(prisma),
      ]);
      return {
        kind: p.kind,
        name: p.kind === 'owner' ? 'Owner' : p.name,
        crewMemberId: p.kind === 'owner' ? null : p.crewMemberId,
        timeZone: profile?.timezone ?? 'America/Edmonton',
        units: (profile?.units ?? 'imperial') as Units,
        stampLocation: settings.stampLocation,
      };
    },
  };
}
