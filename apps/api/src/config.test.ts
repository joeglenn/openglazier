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
});
