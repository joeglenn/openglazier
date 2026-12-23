import {
  CompanySettingsSchema,
  type CompanySettings,
  type CompanySettingsUpdate,
  type DomainCheckResponse,
  type InstanceSettings,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../shared/audit.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import type { DnsLookup } from './domain-name.js';
import { profileColumns } from './setup.service.js';

export interface SettingsService {
  company(): Promise<CompanySettings>;
  updateCompany(update: CompanySettingsUpdate, actor: Actor): Promise<CompanySettings>;
  /** `bytes` are already checked to be PNG or JPEG. */
  setLogo(bytes: Uint8Array, mime: string, actor: Actor): Promise<{ logoUrl: string }>;
  instance(): Promise<InstanceSettings>;
  setDomain(domain: string | null, actor: Actor): Promise<InstanceSettings>;
  checkDomain(domain: string): Promise<DomainCheckResponse>;
}

// shortcut: a week-long signed URL, re-signed on every GET; the public portal (Phase 9) may need its own route
const LOGO_URL_TTL_S = 7 * 86_400;

const instanceOf = (row: { domain: string | null; publicBaseUrl: string | null }) => ({
  ...(row.domain === null ? {} : { domain: row.domain }),
  ...(row.publicBaseUrl === null ? {} : { publicBaseUrl: row.publicBaseUrl }),
});

export function createSettingsService(
  prisma: PrismaClient,
  storage: ObjectStorage,
  dns: DnsLookup,
  serverAddresses: readonly string[],
): SettingsService {
  const profile = () => prisma.companyProfile.findFirstOrThrow();
  const settings = () => prisma.instanceSettings.findFirstOrThrow();

  async function company(): Promise<CompanySettings> {
    const row = await profile();
    // The schema drops the NULL columns and checks the stored units.
    return CompanySettingsSchema.parse(
      Object.fromEntries(
        Object.entries({
          name: row.name,
          phone: row.phone,
          email: row.email,
          address: row.address,
          gstNumber: row.gstNumber,
          logoUrl: row.logoKey && storage.signedUrl(row.logoKey, LOGO_URL_TTL_S),
          units: row.units,
          currency: 'CAD',
          timezone: row.timezone,
        }).filter(([, v]) => v !== null),
      ),
    );
  }

  return {
    company,

    async updateCompany({ units, timezone, ...rest }, actor) {
      const { id } = await profile();
      const data = { ...profileColumns(rest), units, timezone };
      await prisma.$transaction(async (tx) => {
        await tx.companyProfile.update({ where: { id }, data });
        await audit(tx, {
          action: 'settings.company.update',
          entity: 'company_profile',
          entityId: id,
          diff: data,
          ...actor,
        });
      });
      return company();
    },

    async setLogo(bytes, mime, actor) {
      // Old logo files stay: storage is content-addressed and issued documents may point at them.
      const { key } = await storage.put(bytes, mime);
      const { id } = await profile();
      await prisma.$transaction(async (tx) => {
        await tx.companyProfile.update({ where: { id }, data: { logoKey: key } });
        await audit(tx, {
          action: 'settings.company.update',
          entity: 'company_profile',
          entityId: id,
          diff: { logoKey: key },
          ...actor,
        });
      });
      return { logoUrl: storage.signedUrl(key, LOGO_URL_TTL_S) };
    },

    async instance() {
      const row = await prisma.instanceSettings.findFirst();
      return row === null ? {} : instanceOf(row);
    },

    async setDomain(domain, actor) {
      const { id } = await settings();
      return prisma.$transaction(async (tx) => {
        const row = await tx.instanceSettings.update({
          where: { id },
          data: { domain, publicBaseUrl: domain === null ? null : `https://${domain}` },
        });
        await audit(tx, {
          action: 'settings.domain.update',
          entity: 'instance_settings',
          entityId: id,
          diff: { domain },
          ...actor,
        });
        return instanceOf(row);
      });
    },

    async checkDomain(domain) {
      const addresses = [...(await dns.resolve(domain))];
      return {
        domain,
        addresses,
        serverAddresses: [...serverAddresses],
        pointsHere: addresses.some((a) => serverAddresses.includes(a)),
      };
    },
  };
}
