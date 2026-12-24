import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// og-migrate (the image's Prisma-free migration runner) runs inside the Postgres Testcontainer
// (BusyBox sh, psql, pg_dump), against one fresh database per test.
const API_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = fileURLToPath(
  new URL('../../../../../infra/image/rootfs/usr/local/bin/og-migrate', import.meta.url),
);

let c: StartedPostgreSqlContainer;
let n = 0;

beforeAll(async () => {
  c = await new PostgreSqlContainer('postgres:16-alpine').withLabels({ 'og-test': 'p13' }).start();
  await c.copyFilesToContainer([{ source: SCRIPT, target: '/og-migrate' }]);
  await c.copyDirectoriesToContainer([{ source: `${API_ROOT}prisma/migrations`, target: '/m' }]);
});
afterAll(async () => {
  await c.stop();
});

async function sh(cmd: string, user = 'root') {
  return c.exec(['sh', '-c', cmd], { user });
}
async function ok(cmd: string, user = 'root'): Promise<string> {
  const r = await sh(cmd, user);
  expect(r.exitCode, r.output).toBe(0);
  return r.stdout;
}
const sql = (db: string, q: string) =>
  ok(`psql -X -At -v ON_ERROR_STOP=1 -U ${c.getUsername()} -d ${db} -c ${JSON.stringify(q)}`);

/** A fresh database, a backups dir owned by postgres and a dir of synthetic migrations. */
async function fresh(migrations: Record<string, string> = {}) {
  n += 1;
  const db = `t${String(n)}`;
  const dir = `/s/${db}`;
  const backups = `/b/${db}`;
  await sql('postgres', `CREATE DATABASE ${db}`);
  await ok(`mkdir -p ${backups} ${dir} && chown postgres ${backups}`);
  for (const [name, body] of Object.entries(migrations)) await put(`${dir}/${name}`, body);
  return { db, dir, backups };
}
async function put(folder: string, body: string) {
  await c.copyContentToContainer([{ content: body, target: `${folder}/migration.sql` }]);
}
function migrate(t: { db: string; backups: string }, dir: string, version = 'dev') {
  return c.exec(['sh', '/og-migrate', dir], {
    user: 'postgres',
    env: {
      PGHOST: '/var/run/postgresql',
      PGUSER: c.getUsername(),
      PGPASSWORD: c.getPassword(),
      PGDATABASE: t.db,
      BACKUP_DIR: t.backups,
      OG_VERSION: version,
    },
  });
}
const rows = (db: string) =>
  sql(
    db,
    'SELECT migration_name, checksum, applied_steps_count, finished_at IS NOT NULL, logs IS NULL, rolled_back_at IS NULL FROM "_prisma_migrations" ORDER BY 1',
  );
/** pg_dump's header and its random \restrict key differ between any two dumps. */
const schema = async (db: string) =>
  (await ok(`pg_dump --schema-only --no-owner -U ${c.getUsername()} ${db}`))
    .split('\n')
    .filter((l) => !l.startsWith('--') && !/^\\(un)?restrict /.test(l))
    .join('\n');

const A = {
  '0001_a': 'CREATE TABLE "a" ("id" int);\n',
  '0002_b': 'CREATE TABLE "b" ("id" int);\n',
};

describe('og-migrate (spec §8.3)', () => {
  it('gives the same schema and _prisma_migrations rows as prisma migrate deploy', async () => {
    const viaPrisma = await fresh();
    const url = c.getConnectionUri().replace(/\/[^/]+$/, `/${viaPrisma.db}`);
    await promisify(execFile)(`${API_ROOT}node_modules/.bin/prisma`, ['migrate', 'deploy'], {
      cwd: API_ROOT,
      env: { ...process.env, DATABASE_URL: url },
    });
    const viaScript = await fresh();
    const r = await migrate(viaScript, '/m');
    expect(r.exitCode, r.output).toBe(0);
    expect(r.stdout).toContain('og-migrate: applied 0001_account');
    expect(await rows(viaScript.db)).toBe(await rows(viaPrisma.db));
    expect(await schema(viaScript.db)).toBe(await schema(viaPrisma.db));
  });

  it('takes a readable pre-<version>-<utc>.dump and .migrations sidecar before applying, and none when up to date', async () => {
    const t = await fresh(A);
    const r = await migrate(t, t.dir, '1.2.3');
    expect(r.exitCode, r.output).toBe(0);
    const dump = (await ok(`ls ${t.backups}/pre-1.2.3-*.dump`)).trim();
    expect(dump).toMatch(/pre-1\.2\.3-\d{8}T\d{6}Z\.dump$/);
    expect(r.stdout).toContain(`og-migrate: dumped to ${dump}`);
    // Taken before the first DDL: the dump has neither the migrations' tables nor the bookkeeping.
    expect(await ok(`pg_restore -l ${dump}`)).not.toMatch(/TABLE public (a|b|_prisma_migrations) /);
    expect(await ok(`cat ${dump.replace(/\.dump$/, '.migrations')}`)).toBe('0001_a\n0002_b\n');
    const again = await migrate(t, t.dir, '1.2.3');
    expect(again.exitCode, again.output).toBe(0);
    expect(again.stdout).toContain('og-migrate: schema up to date');
    expect((await ok(`ls ${t.backups}`)).trim().split('\n')).toHaveLength(2);
  });

  it('a failing migration applies nothing: no row, no partial table; exit 1; the next run applies it once fixed', async () => {
    const t = await fresh({ ...A, '0002_b': 'CREATE TABLE "b" ("id" int);\nSELECT 1/0;\n' });
    const r = await migrate(t, t.dir);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain('division by zero');
    expect(r.stderr).toContain('og-migrate: 0002_b failed');
    expect(await sql(t.db, "SELECT to_regclass('b') IS NULL")).toBe('t\n');
    expect(await sql(t.db, 'SELECT migration_name FROM "_prisma_migrations"')).toBe('0001_a\n');
    await put(`${t.dir}/0002_b`, A['0002_b']);
    const fixed = await migrate(t, t.dir);
    expect(fixed.exitCode, fixed.output).toBe(0);
    expect(fixed.stdout).toContain('og-migrate: applied 0002_b');
    expect(await sql(t.db, 'SELECT count(*) FROM "_prisma_migrations"')).toBe('2\n');
  });

  it('a full or read-only BACKUP_DIR: exit 1, nothing migrated', async () => {
    const t = await fresh(A);
    await ok(`chown root ${t.backups} && chmod 555 ${t.backups}`);
    const r = await migrate(t, t.dir);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain('og-migrate: pre-migration dump failed; nothing migrated');
    expect(
      await sql(
        t.db,
        "SELECT to_regclass('a') IS NULL AND to_regclass('_prisma_migrations') IS NULL",
      ),
    ).toBe('t\n');
  });

  it('an unknown expand migration in the database: starts (exit 0) and says so', async () => {
    const t = await fresh(A);
    expect((await migrate(t, t.dir)).exitCode).toBe(0);
    await ok(`mkdir -p ${t.dir}-old && cp -r ${t.dir}/0001_a ${t.dir}-old/`);
    const r = await migrate(t, `${t.dir}-old`);
    expect(r.exitCode, r.output).toBe(0);
    expect(r.stdout).toContain(
      'og-migrate: the database has 1 migration(s) this image does not know (expand only): starting',
    );
  });

  it('an unknown _contract migration: exit 75, names the pre-…dump whose sidecar lists it', async () => {
    const t = await fresh(A);
    expect((await migrate(t, t.dir, '1.0.0')).exitCode).toBe(0);
    await put(`${t.dir}/0003_drop_b_contract`, 'DROP TABLE "b";\n');
    expect((await migrate(t, t.dir, '1.1.0')).exitCode).toBe(0);
    const dump = (await ok(`ls ${t.backups}/pre-1.1.0-*.dump`)).trim();
    await ok(`mkdir -p ${t.dir}-old && cp -r ${t.dir}/0001_a ${t.dir}/0002_b ${t.dir}-old/`);
    const refused = await migrate(t, `${t.dir}-old`, '1.0.0');
    expect(refused.exitCode, refused.output).toBe(75);
    expect(refused.stderr).toContain('0003_drop_b_contract');
    expect(refused.stderr).toContain(`--entrypoint og-restore <this image> ${dump}`);
    expect(refused.stderr).toContain('changes made since then are lost');
  });

  it('a Prisma-failed row (finished_at NULL): exit 1 with its name', async () => {
    const t = await fresh(A);
    expect((await migrate(t, t.dir)).exitCode).toBe(0);
    await sql(
      t.db,
      `INSERT INTO "_prisma_migrations" (id, checksum, migration_name) VALUES ('x', 'y', '0003_half_done')`,
    );
    const r = await migrate(t, t.dir);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain('og-migrate: migration 0003_half_done failed earlier');
  });

  it('keeps the newest 3 pre-migration dumps', async () => {
    const t = await fresh();
    for (const v of [1, 2, 3, 4, 5]) {
      await put(`${t.dir}/000${String(v)}_m`, `CREATE TABLE "m${String(v)}" ("id" int);\n`);
      const r = await migrate(t, t.dir, `v${String(v)}`);
      expect(r.exitCode, r.output).toBe(0);
      await new Promise((done) => setTimeout(done, 1100)); // distinct mtimes for the newest-first sort
    }
    expect(
      (await ok(`cd ${t.backups} && ls`))
        .trim()
        .split('\n')
        .map((f) => f.replace(/-\d{8}T\d{6}Z/, '')),
    ).toEqual([
      'pre-v3.dump',
      'pre-v3.migrations',
      'pre-v4.dump',
      'pre-v4.migrations',
      'pre-v5.dump',
      'pre-v5.migrations',
    ]);
  });
});
