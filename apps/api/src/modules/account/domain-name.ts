import { isIP } from 'node:net';
import { resolve4, resolve6 } from 'node:dns/promises';
import { DomainSchema } from '@openglazier/contracts';
import { ExternalServiceError } from '../../shared/errors.js';

/** Lowercase, no scheme, port, path or trailing dot; null if it is not a full hostname. */
export function normaliseDomain(input: string): string | null {
  const raw = input.trim();
  const url = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  const host = url?.hostname.replace(/\.$/, '') ?? '';
  if (isIP(host) !== 0) return null;
  const parsed = DomainSchema.safeParse(host);
  return parsed.success ? parsed.data : null;
}

export interface DnsLookup {
  /** A and AAAA records; empty when the name does not exist. */
  resolve(host: string): Promise<readonly string[]>;
}

const NO_RECORDS = new Set(['ENOTFOUND', 'ENODATA']);

export function createDnsLookup(): DnsLookup {
  const records = async (lookup: (h: string) => Promise<string[]>, host: string) => {
    try {
      return await lookup(host);
    } catch (err) {
      if (err instanceof Error && 'code' in err && NO_RECORDS.has(String(err.code))) return [];
      throw new ExternalServiceError('DNS', true, 'DNS lookup failed', { cause: err });
    }
  };
  return {
    async resolve(host) {
      const [v4, v6] = await Promise.all([records(resolve4, host), records(resolve6, host)]);
      return [...v4, ...v6];
    },
  };
}
