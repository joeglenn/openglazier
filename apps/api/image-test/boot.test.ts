// Task 10: first boot, recreate, secrets, the volume lock, a crash during first boot, a Postgres major mismatch.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chinookProfile } from '@openglazier/pricing';
import { afterAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  docker,
  IMAGE,
  must,
  onVolume,
  owner,
  PREFIX,
  run,
  sql,
  uid,
  volume,
  type Instance,
  type Owner,
} from './harness.js';

afterAll(cleanup);

const randomKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
const cat = async (i: Instance, f: string) => (await i.exec('cat', f)).out;
/** Listening TCP ports as "addr:port" (hex from /proc/net/tcp*, state 0A). */
async function listeners(i: Instance): Promise<string[]> {
  const raw = (await i.exec('cat', '/proc/net/tcp', '/proc/net/tcp6')).out;
  return raw
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => f[3] === '0A')
    .map((f) => {
      const [addr = '', port = ''] = (f[1] ?? '').split(':');
      const ip =
        addr.length === 8
          ? (addr.match(/../g) ?? [])
              .reverse()
              .map((h) => parseInt(h, 16))
              .join('.')
          : addr;
      return `${ip}:${String(parseInt(port, 16))}`;
    });
}

describe('first boot and recreate', () => {
  let vol: string;
  let first: Instance;
  let o: Owner;
  let customerId: string;

  it('first boot: healthy, /readyz all ok, one setup token, no TCP 5432, nothing on :2019, datcollate C.UTF-8 (RF 11, 15)', async () => {
    vol = await volume();
    first = await run({ volume: vol });
    expect(first.exitCode, await first.logs()).toBeNull();
    const ready = await fetch(`${first.base}/readyz`);
    expect([ready.status, await ready.json()]).toEqual([
      200,
      { db: 'ok', storage: 'ok', pdf: 'ok' },
    ]);
    expect((await first.logs()).match(/Setup token/g)).toHaveLength(1);
    const ports = await listeners(first);
    expect(ports.filter((p) => p.endsWith(':5432') || p.endsWith(':2019'))).toEqual([]);
    // Only the app on loopback and Caddy on 80/443 (any address, IPv4 or IPv6).
    expect(ports.filter((p) => !/:(80|443)$/.test(p))).toEqual(['127.0.0.1:3000']);
    expect(
      await sql(first, "SELECT datcollate FROM pg_database WHERE datname = 'openglazier'"),
    ).toBe('C.UTF-8');
  });

  it('recreate on the same volume: same key and db password bytes, no second initdb, owner logs in with password + TOTP, the customer is there (RF 1)', async () => {
    o = await owner(first, { totp: true });
    const c = await o.session.api('POST', '/api/customers', {
      name: 'SYNTHETIC Recreate',
      type: 'residential',
    });
    customerId = ((await c.json()) as { id: string }).id;
    const before = [
      await cat(first, '/data/config/app-encryption-key'),
      await cat(first, '/data/config/db-password'),
      (await first.exec('stat', '-c', '%i', '/data/pgdata/PG_VERSION')).out,
    ];
    await first.remove();
    first = await run({ volume: vol });
    expect(first.exitCode, await first.logs()).toBeNull();
    expect([
      await cat(first, '/data/config/app-encryption-key'),
      await cat(first, '/data/config/db-password'),
      (await first.exec('stat', '-c', '%i', '/data/pgdata/PG_VERSION')).out,
    ]).toEqual(before);
    expect(await first.logs()).not.toContain('Setup token');
    const s = await o.login(first);
    expect((await s.api('GET', `/api/customers/${customerId}`)).status).toBe(200);
  });

  it('a second container on the same volume → stops with "Another OpenGlazier container…"; the first stays healthy (RF 4)', async () => {
    const second = await run({ volume: vol });
    expect(second.exitCode).not.toBeNull();
    expect(await second.logs()).toContain(
      'Another OpenGlazier container is using this volume. Stop it first: docker stop openglazier',
    );
    expect((await fetch(`${first.base}/readyz`)).status).toBe(200);
    // og-restore refuses the same way (75) while the volume is in use.
    const r = await docker(
      'run',
      '--rm',
      '-v',
      `${vol}:/data`,
      '--entrypoint',
      'og-restore',
      IMAGE,
      '/data/x.dump',
    );
    expect([r.code, r.err]).toEqual([
      75,
      expect.stringContaining('Another OpenGlazier container is using this volume'),
    ]);
  });

  it('the SYNTHETIC PDF price sheet imports through `openglazier import-price-sheet` (pdfjs survives pruning)', async () => {
    const sheet = fileURLToPath(
      new URL(
        '../../../fixtures/price-sheets/chinook-shower-hardware_2026-12_dealer-net.pdf',
        import.meta.url,
      ),
    );
    await must('cp', sheet, `${first.name}:/tmp/sheet.pdf`);
    const dir = await mkdtemp(join(tmpdir(), PREFIX));
    await writeFile(join(dir, 'profile.json'), JSON.stringify(chinookProfile));
    await must('cp', join(dir, 'profile.json'), `${first.name}:/tmp/profile.json`);
    await rm(dir, { recursive: true });
    await first.exec('chmod', '644', '/tmp/profile.json', '/tmp/sheet.pdf');
    const r = await first.exec(
      'openglazier',
      'import-price-sheet',
      '--supplier',
      'SYNTHETIC – Image Test Supply',
      '--profile',
      '/tmp/profile.json',
      '--effective-from',
      '2026-12-01',
      '--commit',
      '/tmp/sheet.pdf',
    );
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/39 lines: 39 added/);
    expect(r.out).toMatch(/Committed price book v1, effective 2026-12-01/);
  });

  it('env APP_ENCRYPTION_KEY different from the stored key → stops with the message, files unchanged (RF 2)', async () => {
    const key = await cat(first, '/data/config/app-encryption-key');
    await first.stop();
    const wrong = await run({ volume: vol, env: { APP_ENCRYPTION_KEY: randomKey() } });
    expect(wrong.exitCode).not.toBeNull();
    expect(await wrong.logs()).toContain(
      'APP_ENCRYPTION_KEY differs from /data/config/app-encryption-key; the TOTP secret and signed links need the stored key',
    );
    expect((await onVolume(vol, 'cat /data/config/app-encryption-key')).out).toBe(key);
  });
});

describe('secrets and data directory guards on fresh volumes', () => {
  let keyed: string;

  it('env key on a fresh volume → written to /data/config once; the same env next boot → starts (RF 2)', async () => {
    keyed = await volume();
    const key = randomKey();
    const a = await run({ volume: keyed, env: { APP_ENCRYPTION_KEY: key } });
    expect(a.exitCode, await a.logs()).toBeNull();
    expect(await cat(a, '/data/config/app-encryption-key')).toBe(key);
    await a.remove();
    const b = await run({ volume: keyed, env: { APP_ENCRYPTION_KEY: key } });
    expect(b.exitCode, await b.logs()).toBeNull();
    await b.remove();
  });

  it('PG_VERSION 17 in pgdata → stops naming the major-upgrade doc, nothing touched (RF 9)', async () => {
    await onVolume(keyed, 'echo 17 >/data/pgdata/PG_VERSION');
    const listing = 'ls -lR --full-time /data/pgdata /data/config | sha256sum';
    const before = (await onVolume(keyed, listing)).out;
    const i = await run({ volume: keyed });
    expect(i.exitCode).not.toBeNull();
    expect(await i.logs()).toContain(
      'The data directory is PostgreSQL 17; this image runs 16. See docs/ops/README.md, Postgres major upgrade',
    );
    expect((await onVolume(keyed, listing)).out).toBe(before);
  });

  it('killed during first boot (docker kill while initdb runs) → the next boot completes (RF 3)', async () => {
    const vol = await volume();
    const name = uid('crash');
    await must('run', '-d', '--name', name, '-v', `${vol}:/data`, IMAGE);
    let caught = false;
    for (let i = 0; i < 600 && !caught; i++) {
      caught = (await docker('exec', name, 'test', '-d', '/data/pgdata.init')).code === 0;
    }
    await must('kill', name);
    expect(caught, 'saw pgdata.init/ before initdb finished').toBe(true);
    // The kill left a half-made pgdata.init/ and no pgdata/: the next boot redoes initdb.
    expect(
      (await onVolume(vol, 'test -d /data/pgdata.init && test ! -e /data/pgdata && echo partial'))
        .out,
    ).toBe('partial');
    const again = await run({ volume: vol });
    expect(again.exitCode, await again.logs()).toBeNull();
    expect((await fetch(`${again.base}/readyz`)).status).toBe(200);
  });
});
