// Task 10: upgrade and rollback with real images. B = A + 9998_it_expand; C = B + 9999_it_rename_contract.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  derivedImage,
  docker,
  IMAGE,
  owner,
  run,
  sql,
  volume,
  type Instance,
  type Owner,
} from './harness.js';

let B: string;
let C: string;
beforeAll(async () => {
  B = await derivedImage('b', ['9998_it_expand']);
  C = await derivedImage('c', ['9998_it_expand', '9999_it_rename_contract']);
});
afterAll(cleanup);

/** A on a fresh volume with an owner and one customer. */
async function seeded(): Promise<{ vol: string; a: Instance; o: Owner }> {
  const vol = await volume();
  const a = await run({ volume: vol });
  expect(a.exitCode, await a.logs()).toBeNull();
  const o = await owner(a);
  expect(
    (
      await o.session.api('POST', '/api/customers', {
        name: 'SYNTHETIC Before',
        type: 'residential',
      })
    ).status,
  ).toBe(201);
  return { vol, a, o };
}
const customers = async (o: Owner, i: Instance) =>
  (await (await o.login(i)).api('GET', '/api/customers')).text();

describe('upgrade and rollback', () => {
  it('A → B: pre-it-b-….dump + .migrations exist before 9998 applied; healthy; B → A: A starts and logs "expand only" (RF 5, 7)', async () => {
    const { vol, a, o } = await seeded();
    await a.remove();
    const b = await run({ volume: vol, image: B });
    expect(b.exitCode, await b.logs()).toBeNull();
    const dump = (await b.exec('sh', '-c', 'ls /data/backups/pre-it-b-*.dump')).out;
    expect(dump).toMatch(/^\/data\/backups\/pre-it-b-\S+\.dump$/);
    expect((await b.exec('cat', dump.replace(/\.dump$/, '.migrations'))).out).toBe(
      '9998_it_expand',
    );
    // The dump is readable and holds the schema from before 9998: no it_expand column in it.
    const schema = await b.exec('pg_restore', '--schema-only', '-f', '-', dump);
    expect([
      schema.code,
      schema.out.includes('CREATE TABLE public.customers'),
      schema.out.includes('it_expand'),
    ]).toEqual([0, true, false]);
    expect(
      await sql(
        b,
        "SELECT count(*) FROM _prisma_migrations WHERE migration_name = '9998_it_expand' AND finished_at IS NOT NULL",
      ),
    ).toBe('1');
    await b.remove();
    const back = await run({ volume: vol });
    expect(back.exitCode, await back.logs()).toBeNull();
    expect(await back.logs()).toContain(
      'the database has 1 migration(s) this image does not know (expand only): starting',
    );
    expect(await customers(o, back)).toContain('SYNTHETIC Before');
  });

  it('A → C → A: A stops naming the pre-it-c dump; og-restore with A on it → A healthy, data from before C (RF 7)', async () => {
    const { vol, a, o } = await seeded();
    await a.remove();
    const c = await run({ volume: vol, image: C });
    expect(c.exitCode, await c.logs()).toBeNull();
    const s = await o.login(c);
    expect(
      (await s.api('POST', '/api/customers', { name: 'SYNTHETIC After C', type: 'residential' }))
        .status,
    ).toBe(201);
    await c.remove();
    const refused = await run({ volume: vol });
    expect(refused.exitCode).not.toBeNull();
    const logs = await refused.logs();
    expect(logs).toContain('changes made since then are lost');
    const dump = /--entrypoint og-restore <this image> (\S+)/.exec(logs)?.[1] ?? '';
    expect(dump).toMatch(/^\/data\/backups\/pre-it-c-\S+\.dump$/);
    await refused.remove();
    const restore = await docker(
      'run',
      '--rm',
      '-v',
      `${vol}:/data`,
      '--entrypoint',
      'og-restore',
      IMAGE,
      dump,
    );
    expect(restore.code, restore.err).toBe(0);
    const back = await run({ volume: vol });
    expect(back.exitCode, await back.logs()).toBeNull();
    const names = await customers(o, back);
    expect(names).toContain('SYNTHETIC Before');
    expect(names).not.toContain('SYNTHETIC After C');
  });

  it('C with a full /data/backups → stops "pre-migration dump failed"; A still runs on the untouched schema (RF 5)', async () => {
    const { vol, a, o } = await seeded();
    await a.remove();
    // A 64 KiB tmpfs over backups/: the disk-full case. The database dump is far larger.
    const full = await run({
      volume: vol,
      image: C,
      args: ['--mount', 'type=tmpfs,destination=/data/backups,tmpfs-size=65536'],
    });
    expect(full.exitCode).not.toBeNull();
    expect(await full.logs()).toContain('og-migrate: pre-migration dump failed; nothing migrated');
    await full.remove();
    const back = await run({ volume: vol });
    expect(back.exitCode, await back.logs()).toBeNull();
    expect(
      await sql(back, "SELECT count(*) FROM _prisma_migrations WHERE migration_name LIKE '999%'"),
    ).toBe('0');
    expect(
      await sql(
        back,
        "SELECT count(*) FROM information_schema.columns WHERE column_name LIKE 'it_%'",
      ),
    ).toBe('0');
    expect(await customers(o, back)).toContain('SYNTHETIC Before');
  });
});
