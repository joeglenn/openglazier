import {
  CompanySettingsSchema,
  type CompanySettings,
  type CompanySettingsUpdate,
  type DomainCheckResponse,
  type InstanceSettings,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import type { DnsLookup } from './domain-name.js';
import { profileColumns } from './setup.service.js';

export interface SettingsService {
  company(): Promise<CompanySettings>;
  updateCompany(update: CompanySettingsUpdate): Promise<CompanySettings>;
  /** `bytes` are already checked to be PNG or JPEG. */
  setLogo(bytes: Uint8Array, mime: string): Promise<{ logoUrl: string }>;
  instance(): Promise<InstanceSettings>;
  setDomain(domain: string | null): Promise<InstanceSettings>;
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

    async updateCompany({ units, timezone, ...rest }) {
      const { id } = await profile();
      await prisma.companyProfile.update({
        where: { id },
        data: { ...profileColumns(rest), units, timezone },
      });
      return company();
    },

    async setLogo(bytes, mime) {
      // Old logo files stay: storage is content-addressed and issued documents may point at them.
      const { key } = await storage.put(bytes, mime);
      const { id } = await profile();
      await prisma.companyProfile.update({ where: { id }, data: { logoKey: key } });
      return { logoUrl: storage.signedUrl(key, LOGO_URL_TTL_S) };
    },

    async instance() {
      const row = await prisma.instanceSettings.findFirst();
      return row === null ? {} : instanceOf(row);
    },

    async setDomain(domain) {
      const { id } = await settings();
      const row = await prisma.instanceSettings.update({
        where: { id },
        data: { domain, publicBaseUrl: domain === null ? null : `https://${domain}` },
      });
      return instanceOf(row);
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
