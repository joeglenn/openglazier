import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupStatusSchema } from '@openglazier/contracts';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createJobQueue, createQueues } from '../../shared/jobs/job-queue.js';
import { buildDbTestApp, completeSetup, resetDb } from '../../test-app.js';
import { maskRepository, readBackupStatus, runBackup } from './backups.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'og-backups-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function script(name: string, body: string): Promise<string> {
  const f = join(dir, name);
  await writeFile(f, `#!/bin/sh\n${body}\n`);
  await chmod(f, 0o755);
  return f;
}

describe('maskRepository', () => {
  it('hides user:password in s3:/rest: URLs and leaves a plain path alone', () => {
    expect(maskRepository('s3:https://key:secret@s3.example.com/b')).toBe(
      's3:https://***@s3.example.com/b',
    );
    expect(maskRepository('rest:https://u:p@backup.example.com/r')).toBe(
      'rest:https://***@backup.example.com/r',
    );
    expect(maskRepository('s3:https://s3.example.com/bucket')).toBe(
      's3:https://s3.example.com/bucket',
    );
    expect(maskRepository('/srv/restic-repo')).toBe('/srv/restic-repo');
    expect(maskRepository('rest:https://u:pa/ss@backup.example.com/r')).toBe(
      'rest:https://***@backup.example.com/r',
    );
  });
});

describe('readBackupStatus', () => {
  it('no files → all null; files → instants, bytes and the error line', async () => {
    const cfg = { command: '/bin/true', dir, repository: 's3:https://k:s@s3.example.com/b' };
    expect(await readBackupStatus(cfg)).toEqual({
      enabled: true,
      offsite: 's3:https://***@s3.example.com/b',
      lastDumpAt: null,
      lastDumpBytes: null,
      lastOffsiteAt: null,
      lastError: null,
    });
    await mkdir(join(dir, '.status'), { recursive: true });
    await writeFile(join(dir, '.status/last-dump'), '2026-12-23T09:30:00Z 123456\n');
    await writeFile(join(dir, '.status/last-offsite'), '2026-12-23T09:35:00Z\n');
    await writeFile(join(dir, '.status/last-error'), 'restic check failed\n');
    const s = BackupStatusSchema.parse(await readBackupStatus({ ...cfg, repository: null }));
    expect(s).toEqual({
      enabled: true,
      offsite: null,
      lastDumpAt: '2026-12-23T09:30:00.000Z',
      lastDumpBytes: 123456,
      lastOffsiteAt: '2026-12-23T09:35:00.000Z',
      lastError: 'restic check failed',
    });
    await rm(join(dir, '.status'), { recursive: true });
  });

  it('outside the image (no BACKUP_COMMAND) → enabled false', async () => {
    expect((await readBackupStatus(null)).enabled).toBe(false);
  });
});

describe('runBackup', () => {
  const log = pino({ level: 'silent' });
  it('a command that prints and exits 0 resolves; exit 1 rejects with its last stderr line', async () => {
    const good = await script('good.sh', 'echo dumped');
    await expect(runBackup({ command: good, dir, repository: null }, log)).resolves.toBe(undefined);
    const bad = await script(
      'bad.sh',
      'echo working; echo first >&2; echo "pg_dump failed" >&2; exit 1',
    );
    await expect(runBackup({ command: bad, dir, repository: null }, log)).rejects.toThrow(
      /^pg_dump failed$/,
    );
  });
});

describe('routes', () => {
  let db: TestDb;
  let boss: PgBoss;
  beforeAll(async () => {
    db = await startTestDb();
    boss = new PgBoss(db.url);
    await boss.start();
    await createQueues(boss);
  });
  afterAll(async () => {
    await boss.stop({ graceful: false });
    await db.stop();
  });

  it('GET /api/settings/backups → 200 BackupStatus; 401 without a session', async () => {
    await resetDb(db.prisma);
    const t = await buildDbTestApp(db, { env: { BACKUP_COMMAND: '/bin/true', BACKUP_DIR: dir } });
    try {
      const owner = await completeSetup(t);
      expect((await t.app.inject({ url: '/api/settings/backups' })).statusCode).toBe(401);
      const res = await t.app.inject({ url: '/api/settings/backups', ...owner });
      expect(res.statusCode).toBe(200);
      expect(BackupStatusSchema.parse(res.json()).enabled).toBe(true);
    } finally {
      await t.close();
    }
  });

  it('POST /api/settings/backups/run → 202 and one ops.backup job; twice → still one', async () => {
    await resetDb(db.prisma);
    const t = await buildDbTestApp(db, {
      env: { BACKUP_COMMAND: '/bin/true', BACKUP_DIR: dir },
      jobs: createJobQueue(boss),
    });
    try {
      const owner = await completeSetup(t);
      const post = () =>
        t.app.inject({ method: 'POST', url: '/api/settings/backups/run', ...owner });
      const first = await post();
      expect([first.statusCode, first.json()]).toEqual([202, { queued: true }]);
      expect((await post()).statusCode).toBe(202);
      const rows = await db.prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int n FROM pgboss.job WHERE name = 'ops.backup'`;
      expect(rows[0]?.n).toBe(1);
    } finally {
      await t.close();
    }
  });

  it('POST /api/settings/backups/run without BACKUP_COMMAND → 409 BACKUPS_UNAVAILABLE', async () => {
    await resetDb(db.prisma);
    const t = await buildDbTestApp(db);
    try {
      const owner = await completeSetup(t);
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/settings/backups/run',
        ...owner,
      });
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect([res.statusCode, res.json<{ code: string }>().code]).toEqual([
        409,
        'BACKUPS_UNAVAILABLE',
      ]);
    } finally {
      await t.close();
    }
  });
});
