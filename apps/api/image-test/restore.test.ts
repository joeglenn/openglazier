// Task 10: backups and restores. A local restic repository on a second volume; RESTIC_PASSWORD is made at run time.
import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  docker,
  exec,
  IMAGE,
  must,
  owner,
  PREFIX,
  run,
  sql,
  uid,
  volume,
  type Instance,
  type Owner,
} from './harness.js';

const RESTIC = { RESTIC_REPOSITORY: '/repo', RESTIC_PASSWORD: `it-${String(Date.now())}-restic` };
const PRISMA = fileURLToPath(new URL('../prisma/', import.meta.url));
let repo: string;
let p: Instance;
let o: Owner;
let logo: Buffer;
let tmp: string;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), PREFIX));
  repo = await volume();
  // og-backup runs as og (uid 1000).
  await must(
    'run',
    '--rm',
    '-v',
    `${repo}:/repo`,
    '--entrypoint',
    'chown',
    IMAGE,
    '1000:1000',
    '/repo',
  );
  p = await run({ volume: await volume(), env: RESTIC, args: ['-v', `${repo}:/repo`] });
  expect(p.exitCode, await p.logs()).toBeNull();
  o = await owner(p, { totp: true });
  logo = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#2a6' } })
    .png()
    .toBuffer();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(logo)], { type: 'image/png' }), 'logo.png');
  expect((await o.session.api('PUT', '/api/settings/company/logo', form)).status).toBe(200);
  expect(
    (
      await o.session.api('POST', '/api/customers', {
        name: 'SYNTHETIC Restored',
        type: 'residential',
      })
    ).status,
  ).toBe(201);
});
afterAll(async () => {
  await cleanup();
  await rm(tmp, { recursive: true, force: true });
});

/** Login with password + TOTP on `i`, the customer is there and the logo is served byte for byte. */
async function sameOwnerData(i: Instance): Promise<void> {
  const s = await o.login(i);
  expect(await (await s.api('GET', '/api/customers')).text()).toContain('SYNTHETIC Restored');
  const { logoUrl } = (await (await s.api('GET', '/api/settings/company')).json()) as {
    logoUrl?: string;
  };
  expect(logoUrl).toBeDefined();
  const file = await fetch(i.base + (logoUrl ?? ''));
  expect([file.status, Buffer.from(await file.arrayBuffer()).equals(logo)]).toEqual([200, true]);
}

describe('backups and restore', () => {
  it('Back up now through a logged-in session: nightly dump + restic snapshot; .status files; Settings → Backups shows both times', async () => {
    const s = await o.login();
    const run = await s.api('POST', '/api/settings/backups/run');
    expect([run.status, await run.json()]).toEqual([202, { queued: true }]);
    let status: Record<string, unknown> = {};
    for (let i = 0; i < 180 && (status['lastOffsiteAt'] ?? null) === null; i++) {
      await sleep(1000);
      status = (await (await s.api('GET', '/api/settings/backups')).json()) as Record<
        string,
        unknown
      >;
    }
    expect(status).toMatchObject({ enabled: true, offsite: '/repo', lastError: null });
    expect(status['lastDumpAt']).toEqual(expect.any(String));
    expect(status['lastOffsiteAt']).toEqual(expect.any(String));
    expect(status['lastDumpBytes']).toBeGreaterThan(0);
    expect((await p.exec('ls', '/data/backups/.status')).out.split('\n')).toEqual([
      'last-dump',
      'last-offsite',
    ]);
    const snaps = await docker('exec', '-u', 'og', p.name, 'restic', 'snapshots', '--json');
    const paths = (JSON.parse(snaps.out) as { paths: string[] }[]).flatMap((x) => x.paths);
    expect(paths).toEqual(expect.arrayContaining(['/data/backups', '/data/files', '/data/config']));
  });

  it('new host: og-restore --from-restic latest on an empty volume → verify-key ok, login with password + TOTP, the logo is served (RF 8)', async () => {
    const vol = await volume();
    const env = Object.entries(RESTIC).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
    const r = await docker(
      'run',
      '--rm',
      '-v',
      `${vol}:/data`,
      '-v',
      `${repo}:/repo`,
      ...env,
      '--entrypoint',
      'og-restore',
      IMAGE,
      '--from-restic',
      'latest',
    );
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('The key opens the stored TOTP secret.');
    const n = await run({ volume: vol });
    expect(n.exitCode, await n.logs()).toBeNull();
    expect((await n.exec('openglazier', 'verify-key')).code).toBe(0);
    await sameOwnerData(n);
  });

  it('import: dump + files + key from instance P into a fresh volume → login with TOTP, files served; a wrong key → exit 1 with the verify-key message (RF 8)', async () => {
    const dir = join(tmp, 'import');
    await must(
      'exec',
      '-u',
      'og',
      p.name,
      'sh',
      '-c',
      '. /usr/local/lib/og/env.sh && pg_dump -Fc -Z0 -f /tmp/openglazier.dump',
    );
    await must('cp', `${p.name}:/tmp/openglazier.dump`, join(tmp, 'openglazier.dump'));
    await must('cp', `${p.name}:/data/files`, join(tmp, 'files'));
    await must('cp', `${p.name}:/data/config/app-encryption-key`, join(tmp, 'app-encryption-key'));
    for (const f of ['openglazier.dump', 'files', 'app-encryption-key'])
      await cp(join(tmp, f), join(dir, f), { recursive: true });
    const imp = (vol: string, from: string) =>
      docker(
        'run',
        '--rm',
        '-v',
        `${vol}:/data`,
        '-v',
        `${from}:/import:ro`,
        '--entrypoint',
        'og-restore',
        IMAGE,
        '--import',
        '/import',
      );
    const vol = await volume();
    const r = await imp(vol, dir);
    expect(r.code, r.err).toBe(0);
    const q = await run({ volume: vol });
    expect(q.exitCode, await q.logs()).toBeNull();
    expect(await q.logs()).not.toContain('Setup token');
    await sameOwnerData(q);

    const wrong = join(tmp, 'wrong');
    await cp(dir, wrong, { recursive: true });
    await writeFile(
      join(wrong, 'app-encryption-key'),
      `${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}\n`,
    );
    const bad = await imp(await volume(), wrong);
    expect(bad.code).toBe(1);
    expect(bad.out + bad.err).toContain('APP_ENCRYPTION_KEY does not open the stored TOTP secret');
  });

  it('import: a postgres:16-alpine dump owned by role og, one migration behind → restored as openglazier, the pending migration applies after a pre-dump', async () => {
    // The preview's shape: prisma migrate deploy into postgres:16-alpine, with the newest migration not yet released.
    const all = (await readdir(join(PRISMA, 'migrations'))).filter((m) => /^\d/.test(m)).sort();
    const newest = all.at(-1) ?? '';
    const prisma = join(tmp, 'prisma');
    await cp(PRISMA, prisma, { recursive: true });
    await rm(join(prisma, 'migrations', newest), { recursive: true });
    const pg = uid('pg');
    await must(
      'run',
      '-d',
      '--name',
      pg,
      '-p',
      '127.0.0.1::5432',
      '-e',
      'POSTGRES_USER=og',
      '-e',
      'POSTGRES_PASSWORD=og',
      '-e',
      'POSTGRES_DB=og',
      'postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93',
    );
    for (
      let i = 0;
      i < 60 && (await docker('exec', pg, 'pg_isready', '-U', 'og', '-h', '127.0.0.1')).code !== 0;
      i++
    )
      await sleep(1000);
    const url = `postgresql://og:og@${(await must('port', pg, '5432/tcp')).split('\n')[0] ?? ''}/og`;
    const bin = fileURLToPath(new URL('../node_modules/.bin/prisma', import.meta.url));
    const deploy = await exec(
      bin,
      ['migrate', 'deploy', '--schema', join(prisma, 'schema.prisma')],
      { DATABASE_URL: url },
    );
    expect(deploy.code, deploy.err + deploy.out).toBe(0);
    await must(
      'exec',
      pg,
      'pg_dump',
      '-Fc',
      '-Z0',
      '-U',
      'og',
      '-f',
      '/tmp/openglazier.dump',
      'og',
    );
    const dir = join(tmp, 'alpine');
    await must('cp', `${pg}:/tmp/openglazier.dump`, join(tmp, 'alpine.dump'));
    await cp(join(tmp, 'alpine.dump'), join(dir, 'openglazier.dump'));
    const vol = await volume();
    const r = await docker(
      'run',
      '--rm',
      '-v',
      `${vol}:/data`,
      '-v',
      `${dir}:/import:ro`,
      '--entrypoint',
      'og-restore',
      IMAGE,
      '--import',
      '/import',
    );
    expect(r.code, r.err).toBe(0);
    const i = await run({ volume: vol });
    expect(i.exitCode, await i.logs()).toBeNull();
    const logs = await i.logs();
    expect(logs).toMatch(
      /og-migrate: dumped to \/data\/backups\/pre-\S+\.dump[\s\S]*og-migrate: applied /,
    );
    expect(logs).toContain(`og-migrate: applied ${newest}`);
    expect(
      await sql(i, "SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public'"),
    ).toBe('openglazier');
    expect(
      await sql(i, 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL'),
    ).toBe(String(all.length));
  });
});
