// Task 13: infra/scripts/og-host.sh start → upgrade → rollback (expand, then contract with its restore) → drill.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  attach,
  cleanup,
  derivedImage,
  docker,
  exec,
  IMAGE,
  must,
  owner,
  PREFIX,
  REPO,
  volume,
  type Owner,
} from './harness.js';

const HOST = fileURLToPath(new URL('../../../infra/scripts/og-host.sh', import.meta.url));
const NAME = `${PREFIX}host`;
let etc: string;
let env: Record<string, string>;
let repoVol: string;
const restic = { RESTIC_REPOSITORY: '/repo', RESTIC_PASSWORD: `it-${String(Date.now())}-restic` };

const host = (...args: string[]) => exec('bash', [HOST, ...args], env);
const tag = async (which: string) => (await readFile(join(etc, `${which}-tag`), 'utf8')).trim();
const runningImage = () => must('inspect', '-f', '{{.Config.Image}}', NAME);

beforeAll(async () => {
  etc = await mkdtemp(join(tmpdir(), `${PREFIX}etc-`));
  await writeFile(join(etc, 'env'), '');
  repoVol = await volume();
  // og-backup runs as og (uid 1000), so the local restic repository must be its.
  await must(
    'run',
    '--rm',
    '-v',
    `${repoVol}:/repo`,
    '--entrypoint',
    'chown',
    IMAGE,
    '1000:1000',
    '/repo',
  );
  await must('tag', IMAGE, `${REPO}:a`);
  await derivedImage('b', ['9998_it_expand']);
  await derivedImage('c', ['9998_it_expand', '9999_it_rename_contract']);
  env = {
    OG_ETC: etc,
    OG_NAME: NAME,
    OG_VOLUME: await volume(),
    OG_REPO: REPO,
    OG_PUBLISH: '127.0.0.1:18650:80',
    OG_DRILL_PORT: '18651',
    OG_MEMORY: '3g',
    OG_DOCKER_ARGS: `-v ${repoVol}:/repo`,
  };
});
afterAll(async () => {
  await cleanup();
  await rm(etc, { recursive: true, force: true });
});

describe('og-host.sh', () => {
  let o: Owner;
  let customerId: string;

  it('start a: healthy, smoke passes, current-tag written', async () => {
    const r = await host('start', 'a');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('ok   /readyz: db, storage and pdf ok');
    expect(await tag('current')).toBe('a');
    o = await owner(await attach(NAME));
    const c = await o.session.api('POST', '/api/customers', {
      name: 'SYNTHETIC Before Upgrade',
      type: 'residential',
    });
    expect(c.status).toBe(201);
    customerId = ((await c.json()) as { id: string }).id;
  });

  it('upgrade b (expand), then rollback: back on a, which starts "expand only", data kept', async () => {
    const up = await host('upgrade', 'b');
    expect(up.code, up.err).toBe(0);
    expect([await tag('current'), await tag('previous')]).toEqual(['b', 'a']);
    // Recreating on the same tag (a changed env file, docs/ops/README.md) keeps the real previous tag.
    expect((await host('upgrade', 'b')).code).toBe(0);
    expect(await tag('previous')).toBe('a');
    const back = await host('rollback');
    expect(back.code, back.err).toBe(0);
    expect(await runningImage()).toBe(`${REPO}:a`);
    expect((await docker('logs', NAME)).out).toContain(
      'this image does not know (expand only): starting',
    );
    const s = await o.login(await attach(NAME));
    expect((await s.api('GET', `/api/customers/${customerId}`)).status).toBe(200);
  });

  it('upgrade c (contract), then rollback: a refuses, og-host restores the pre-c dump and a starts', async () => {
    const up = await host('upgrade', 'c');
    expect(up.code, up.err).toBe(0);
    const s = await o.login(await attach(NAME));
    const after = await s.api('POST', '/api/customers', {
      name: 'SYNTHETIC After C',
      type: 'residential',
    });
    expect(after.status).toBe(201);
    const back = await host('rollback');
    expect(back.code, back.err).toBe(0);
    expect(back.out).toMatch(
      /refuses the newer schema; restoring \/data\/backups\/pre-it-c-\S+\.dump/,
    );
    expect(await runningImage()).toBe(`${REPO}:a`);
    const names = await (
      await (await o.login(await attach(NAME))).api('GET', '/api/customers')
    ).text();
    expect(names).toContain('SYNTHETIC Before Upgrade');
    expect(names).not.toContain('SYNTHETIC After C'); // made after the upgrade: lost, as the refusal says
  });

  it('drill: og-backup to a local restic repository, then restore it into a throwaway volume and check it', async () => {
    const backup = await docker(
      'exec',
      '-u',
      'og',
      '-e',
      `RESTIC_REPOSITORY=${restic.RESTIC_REPOSITORY}`,
      '-e',
      `RESTIC_PASSWORD=${restic.RESTIC_PASSWORD}`,
      NAME,
      'og-backup',
    );
    expect(backup.code, backup.err).toBe(0);
    await writeFile(
      join(etc, 'env'),
      Object.entries(restic)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(''),
    );
    const d = await host('drill');
    expect(d.code, d.err + d.out).toBe(0);
    expect(d.out).toContain('drill passed');
    expect((await docker('volume', 'ls', '-q', '--filter', 'name=og-drill-')).out).toBe('');
    expect((await docker('ps', '-aq', '--filter', 'name=og-drill-')).out).toBe('');
  });

  it('usage errors exit 64', async () => {
    expect((await host('upgrade')).code).toBe(64);
    expect((await host('nope')).code).toBe(64);
  });
});
