import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';
import { DEFAULT_PLAIN_HTTP_CLIENTS } from './shared/http/client-ip.js';

const KEY = 'ab'.repeat(32);
const validEnv = {
  DATABASE_URL: 'postgres://og:og@localhost:5432/og',
  APP_ENCRYPTION_KEY: KEY,
  STORAGE_FS_ROOT: '/tmp/og-files',
  OG_CONFIG_DIR: '/nonexistent',
};

const dirWithKeyFile = mkdtempSync(join(tmpdir(), 'og-config-'));
writeFileSync(join(dirWithKeyFile, 'app-encryption-key'), `${KEY}\n`);
afterAll(() => {
  rmSync(dirWithKeyFile, { recursive: true });
});

describe('loadConfig', () => {
  it('lists every missing variable', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({});
    } catch (e) {
      expect((e as ConfigError).missing).toEqual(
        expect.arrayContaining(['DATABASE_URL', 'APP_ENCRYPTION_KEY']),
      );
    }
  });

  it('rejects a key that is not 32 bytes', () => {
    expect(() => loadConfig({ ...validEnv, APP_ENCRYPTION_KEY: 'abcd' })).toThrow(/32 bytes/);
  });

  it('reads APP_ENCRYPTION_KEY from /data/config when env lacks it (ADR-012 first boot)', () => {
    const c = loadConfig({
      ...validEnv,
      APP_ENCRYPTION_KEY: undefined,
      OG_CONFIG_DIR: dirWithKeyFile,
    });
    expect([c.encryptionKey.length, c.encryptionKeySource]).toEqual([32, 'file']);
  });

  it('defaults ROLE to all and CPU_POOL_THREADS to 2', () => {
    const c = loadConfig(validEnv);
    expect([c.role, c.cpuPoolThreads]).toEqual(['all', 2]);
  });

  it('defaults the proxy and plain-HTTP lists, and rejects a bad CIDR', () => {
    const c = loadConfig(validEnv);
    expect(c.trustedProxies).toEqual(['127.0.0.1/32', '::1/128']);
    expect(c.plainHttpClients).toEqual(DEFAULT_PLAIN_HTTP_CLIENTS);
    expect(() => loadConfig({ ...validEnv, TRUSTED_PROXIES: '10.0.0.0/33' })).toThrow(ConfigError);
  });

  it('PDF: no CHROMIUM_PATH is null, 2 pages, sandbox on; PDF_PAGES is 1 or 2', () => {
    const c = loadConfig(validEnv);
    expect([c.chromiumPath, c.pdfPages, c.chromiumNoSandbox]).toEqual([null, 2, false]);
    const set = loadConfig({
      ...validEnv,
      CHROMIUM_PATH: '/usr/bin/chromium',
      PDF_PAGES: '1',
      CHROMIUM_NO_SANDBOX: '1',
    });
    expect([set.chromiumPath, set.pdfPages, set.chromiumNoSandbox]).toEqual([
      '/usr/bin/chromium',
      1,
      true,
    ]);
    expect(() => loadConfig({ ...validEnv, PDF_PAGES: '3' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...validEnv, CHROMIUM_NO_SANDBOX: 'yes' })).toThrow(ConfigError);
  });

  it('SYNTHETIC seeding is off unless OG_ALLOW_SYNTHETIC=1', () => {
    expect(loadConfig(validEnv).allowSynthetic).toBe(false);
    expect(loadConfig({ ...validEnv, OG_ALLOW_SYNTHETIC: '1' }).allowSynthetic).toBe(true);
    expect(() => loadConfig({ ...validEnv, OG_ALLOW_SYNTHETIC: 'yes' })).toThrow(ConfigError);
  });

  it('Turnstile is off without keys, on with both, and refused with only one', () => {
    expect(loadConfig(validEnv).turnstile).toBeNull();
    expect(
      loadConfig({ ...validEnv, TURNSTILE_SITE_KEY: 's', TURNSTILE_SECRET_KEY: 'k' }).turnstile,
    ).toEqual({ siteKey: 's', secretKey: 'k' });
    expect(() => loadConfig({ ...validEnv, TURNSTILE_SITE_KEY: 's' })).toThrow(/both/);
  });

  it('OpenRouteService is off without a key and defaults to the api.heigit.org host', () => {
    const c = loadConfig(validEnv);
    expect([c.orsApiKey, c.orsBaseUrl]).toEqual([null, 'https://api.heigit.org/openrouteservice']);
    const set = loadConfig({
      ...validEnv,
      ORS_API_KEY: 'k',
      ORS_BASE_URL: 'http://ors.example.com/',
    });
    expect([set.orsApiKey, set.orsBaseUrl]).toEqual(['k', 'http://ors.example.com']);
    expect(() => loadConfig({ ...validEnv, ORS_BASE_URL: 'not a url' })).toThrow(ConfigError);
  });

  it('mail, Stripe, Twilio and LLM are off by default; each group is all-or-nothing', () => {
    const c = loadConfig(validEnv);
    expect([c.smtp, c.stripe, c.twilio, c.llm]).toEqual([null, null, null, null]);
    expect(() => loadConfig({ ...validEnv, SMTP_URL: 'smtp://mail.example.com:2525' })).toThrow(
      /MAIL_FROM/,
    );
    expect(() => loadConfig({ ...validEnv, SMTP_URL: 'http://mail.example.com' })).toThrow(
      ConfigError,
    );
    expect(
      loadConfig({
        ...validEnv,
        SMTP_URL: 'smtps://u:p@mail.example.com',
        MAIL_FROM: 'Shop <shop@example.com>',
      }).smtp,
    ).toEqual({ url: 'smtps://u:p@mail.example.com', from: 'Shop <shop@example.com>' });
    const stripe = {
      STRIPE_SECRET_KEY: 'sk_test_1',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
    };
    expect(loadConfig({ ...validEnv, ...stripe }).stripe).toEqual({
      secretKey: 'sk_test_1',
      publishableKey: 'pk_test_1',
      webhookSecret: 'whsec_1',
    });
    expect(() =>
      loadConfig({ ...validEnv, ...stripe, STRIPE_PUBLISHABLE_KEY: 'pk_live_1' }),
    ).toThrow(/same mode/);
    expect(() => loadConfig({ ...validEnv, STRIPE_SECRET_KEY: 'sk_test_1' })).toThrow(
      /STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET/,
    );
    expect(
      loadConfig({
        ...validEnv,
        TWILIO_ACCOUNT_SID: 'AC1',
        TWILIO_AUTH_TOKEN: 't',
        TWILIO_FROM: '+15550100000',
      }).twilio,
    ).toEqual({ accountSid: 'AC1', authToken: 't', from: '+15550100000' });
    expect(() =>
      loadConfig({
        ...validEnv,
        TWILIO_ACCOUNT_SID: 'AC1',
        TWILIO_AUTH_TOKEN: 't',
        TWILIO_FROM: 'x',
      }),
    ).toThrow(ConfigError);
    expect(
      loadConfig({ ...validEnv, LLM_BASE_URL: 'http://llm.example.com/', LLM_MODEL: 'm' }).llm,
    ).toEqual({ baseUrl: 'http://llm.example.com', model: 'm', apiKey: null });
    expect(() => loadConfig({ ...validEnv, LLM_MODEL: 'm' })).toThrow(/LLM_BASE_URL/);
  });
});

describe('backups', () => {
  it('null without BACKUP_COMMAND; dir defaults to /data/backups; repository from RESTIC_REPOSITORY', () => {
    expect(loadConfig(validEnv).backups).toBeNull();
    expect(loadConfig({ ...validEnv, BACKUP_COMMAND: '/usr/local/bin/og-backup' }).backups).toEqual(
      {
        command: '/usr/local/bin/og-backup',
        dir: '/data/backups',
        repository: null,
      },
    );
    expect(
      loadConfig({
        ...validEnv,
        BACKUP_COMMAND: '/x',
        BACKUP_DIR: '/tmp/b',
        RESTIC_REPOSITORY: 's3:https://s3.example.com/b',
      }).backups,
    ).toEqual({ command: '/x', dir: '/tmp/b', repository: 's3:https://s3.example.com/b' });
  });
});
