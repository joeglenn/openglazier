import {
  applyHardwareProfile,
  HardwareProfile,
  type RuleSet,
} from '@openglazier/core/design-engine';
import { DESIGN_DEFAULT_RULES } from '@openglazier/core/design-modules';
import type { PrismaClient } from '@prisma/client';
import { audit } from '../../../shared/audit.js';

/** The rules a new design pins: the defaults, overridden by the owner's hardware profile if loaded. */
export async function activeDesignRules(prisma: PrismaClient): Promise<RuleSet> {
  const row = await prisma.instanceSettings.findFirst({ select: { hardwareProfile: true } });
  if (!row || row.hardwareProfile === null) return DESIGN_DEFAULT_RULES;
  return applyHardwareProfile(DESIGN_DEFAULT_RULES, HardwareProfile.parse(row.hardwareProfile));
}

/**
 * Validates and stores a hardware profile (owner-only: the CLI). Saved designs keep the rules they
 * pinned, so only new designs see it; a profile must raise the loaded one's version.
 */
export async function loadHardwareProfile(
  prisma: PrismaClient,
  text: string,
): Promise<
  | { readonly ok: true; readonly profile: HardwareProfile }
  | { readonly ok: false; readonly errors: readonly string[] }
> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`not JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const parsed = HardwareProfile.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'profile'}: ${i.message}`),
    };
  }
  const profile = parsed.data;
  return prisma.$transaction(async (tx) => {
    const row = await tx.instanceSettings.findFirst({
      select: { id: true, hardwareProfile: true },
    });
    if (row === null) return { ok: false as const, errors: ['OpenGlazier is not set up yet'] };
    const loaded = HardwareProfile.safeParse(row.hardwareProfile);
    if (loaded.success && profile.version <= loaded.data.version) {
      return {
        ok: false as const,
        errors: [
          `version ${String(profile.version)} is not above the loaded ${loaded.data.name} version ${String(loaded.data.version)}`,
        ],
      };
    }
    await tx.instanceSettings.update({
      where: { id: row.id },
      data: { hardwareProfile: profile },
    });
    await audit(tx, {
      action: 'settings.hardware-profile.load',
      entity: 'HardwareProfile',
      entityId: row.id,
      diff: {
        name: profile.name,
        version: profile.version,
        styles: profile.styles.length,
        items: profile.items.length,
        cutouts: profile.cutouts.length,
      },
      actorId: null,
    });
    return { ok: true as const, profile };
  });
}
