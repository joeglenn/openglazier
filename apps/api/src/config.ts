import { existsSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import { DEFAULT_PLAIN_HTTP_CLIENTS } from './shared/http/client-ip.js';

export type Role = 'all' | 'web' | 'worker';

export interface Config {
  readonly role: Role;
  readonly port: number;
  readonly databaseUrl: string;
  readonly encryptionKey: Buffer;
  readonly encryptionKeySource: 'env' | 'file';
  readonly storageRoot: string;
  readonly cpuPoolThreads: number;
  readonly trustedProxies: readonly string[];
  readonly plainHttpClients: readonly string[];
  readonly logLevel: string;
  /** What the domain check compares DNS answers with. */
  readonly serverPublicIps: readonly string[];
  /** Null: no PDFs (`/readyz` pdf: error, downloads 503). */
  readonly chromiumPath: string | null;
  readonly pdfPages: 1 | 2;
  /** Only for containers whose seccomp profile refuses Chromium's user namespace. */
  readonly chromiumNoSandbox: boolean;
  /** Null: the public enquiry form has no Cloudflare Turnstile check. */
  readonly turnstile: { readonly siteKey: string; readonly secretKey: string } | null;
  /** Null: drive times are straight-line estimates (no OpenRouteService calls). */
  readonly orsApiKey: string | null;
  readonly orsBaseUrl: string;
}

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly missing: readonly string[] = [],
  ) {
    super(message);
    this.name = 'ConfigError';
  }
}

function isCidr(s: string): boolean {
  const [addr = '', bits, ...rest] = s.split('/');
  const family = isIP(addr);
  return (
    family !== 0 &&
    rest.length === 0 &&
    bits !== undefined &&
    /^\d{1,3}$/.test(bits) &&
    Number(bits) <= (family === 4 ? 32 : 128)
  );
}

const cidrList = (fallback: readonly string[]) =>
  z
    .string()
    .optional()
    .transform((s) => (s === undefined ? [...fallback] : s.split(',').map((x) => x.trim())))
    .pipe(z.array(z.string().refine(isCidr, 'must be a CIDR such as 10.0.0.0/8')));

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  STORAGE_FS_ROOT: z.string().min(1),
  ROLE: z.enum(['all', 'web', 'worker']).default('all'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  CPU_POOL_THREADS: z.coerce.number().int().min(1).default(2),
  TRUSTED_PROXIES: cidrList(['127.0.0.1/32', '::1/128']),
  PLAIN_HTTP_CLIENTS: cidrList(DEFAULT_PLAIN_HTTP_CLIENTS),
  SERVER_PUBLIC_IPS: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().refine((ip) => isIP(ip) !== 0, 'must be an IP address'))),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CHROMIUM_PATH: z
    .string()
    .optional()
    .transform((s) => (s === undefined || s === '' ? null : s)),
  PDF_PAGES: z.enum(['1', '2']).default('2'),
  CHROMIUM_NO_SANDBOX: z.enum(['0', '1']).default('0'),
  TURNSTILE_SITE_KEY: z.string().min(1).optional(),
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  ORS_API_KEY: z.string().min(1).optional(),
  // api.openrouteservice.org was retired for api.heigit.org/<service>/<version> in 2026.
  ORS_BASE_URL: z.url().default('https://api.heigit.org/openrouteservice'),
});

const REQUIRED = ['DATABASE_URL', 'STORAGE_FS_ROOT'] as const;

/** Env wins; otherwise the key the first boot wrote to the config dir (ADR-012). */
function readKey(
  env: Readonly<Record<string, string | undefined>>,
): { hex: string; source: 'env' | 'file' } | undefined {
  const fromEnv = env['APP_ENCRYPTION_KEY'];
  if (fromEnv) return { hex: fromEnv, source: 'env' };
  const file = join(env['OG_CONFIG_DIR'] ?? '/data/config', 'app-encryption-key');
  return existsSync(file) ? { hex: readFileSync(file, 'utf8').trim(), source: 'file' } : undefined;
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const key = readKey(env);
  const missing: string[] = REQUIRED.filter((name) => !env[name]);
  if (key === undefined) missing.push('APP_ENCRYPTION_KEY');
  if (missing.length > 0) throw new ConfigError(`Missing: ${missing.join(', ')}`, missing);
  if (key === undefined || !/^[0-9a-f]{64}$/i.test(key.hex)) {
    throw new ConfigError('APP_ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
  }
  const parsed = Env.safeParse(env);
  if (!parsed.success) throw new ConfigError(z.prettifyError(parsed.error));
  const e = parsed.data;
  if ((e.TURNSTILE_SITE_KEY === undefined) !== (e.TURNSTILE_SECRET_KEY === undefined)) {
    throw new ConfigError('Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither');
  }
  return {
    role: e.ROLE,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    encryptionKey: Buffer.from(key.hex, 'hex'),
    encryptionKeySource: key.source,
    storageRoot: e.STORAGE_FS_ROOT,
    cpuPoolThreads: e.CPU_POOL_THREADS,
    trustedProxies: e.TRUSTED_PROXIES,
    plainHttpClients: e.PLAIN_HTTP_CLIENTS,
    logLevel: e.LOG_LEVEL,
    serverPublicIps: e.SERVER_PUBLIC_IPS,
    chromiumPath: e.CHROMIUM_PATH,
    pdfPages: e.PDF_PAGES === '1' ? 1 : 2,
    chromiumNoSandbox: e.CHROMIUM_NO_SANDBOX === '1',
    turnstile:
      e.TURNSTILE_SITE_KEY === undefined || e.TURNSTILE_SECRET_KEY === undefined
        ? null
        : { siteKey: e.TURNSTILE_SITE_KEY, secretKey: e.TURNSTILE_SECRET_KEY },
    orsApiKey: e.ORS_API_KEY ?? null,
    orsBaseUrl: e.ORS_BASE_URL.replace(/\/+$/, ''),
  };
}
