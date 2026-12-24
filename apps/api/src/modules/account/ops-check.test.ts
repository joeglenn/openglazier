import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createQueues } from '../../shared/jobs/job-queue.js';
import {
  createFakeMailTransport,
  createLogMailTransport,
} from '../../shared/mail/mail-transport.js';
import { resetDb, seedOwner } from '../../test-app.js';
import { findProblems, opsCheck } from './ops-check.js';

let db: TestDb;
let boss: PgBoss;
let dir: string;
beforeAll(async () => {
  db = await startTestDb();
  boss = new PgBoss(db.url);
  await boss.start();
  await createQueues(boss);
  dir = await mkdtemp(join(tmpdir(), 'og-ops-'));
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.stop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetDb(db.prisma);
  await db.prisma.$executeRaw`TRUNCATE reminders_sent, pgboss.job`;
  await rm(join(dir, '.status'), { recursive: true, force: true });
  await seedOwner(db.prisma);
});

const config = (env: Record<string, string> = {}) =>
  loadConfig({
    DATABASE_URL: db.url,
    APP_ENCRYPTION_KEY: 'ab'.repeat(32),
    STORAGE_FS_ROOT: dir,
    ...env,
  });
const IMAGE = { BACKUP_COMMAND: '/bin/true' };
const disk =
  (usedPercent = 50) =>
  () =>
    Promise.resolve({ blocks: 100, bavail: 100 - usedPercent });
const log = pino({ level: 'silent' });

function deps(env: Record<string, string> = {}, now = new Date(), used = 50) {
  const mail = createFakeMailTransport();
  return {
    mail,
    d: {
      prisma: db.prisma,
      config: config({ BACKUP_DIR: dir, ...env }),
      mail,
      log,
      now,
      statfs: disk(used),
    },
  };
}

async function offsiteAt(iso: string) {
  await mkdir(join(dir, '.status'), { recursive: true });
  await writeFile(join(dir, '.status/last-offsite'), `${iso}\n`);
}

describe('opsCheck', () => {
  it('no problems → nothing sent', async () => {
    const { mail, d } = deps();
    expect(await opsCheck(d)).toBe(0);
    expect(mail.sent).toEqual([]);
  });

  it('a failed pg-boss job in the last 24 h → one email to the owner; a second run the same day sends nothing', async () => {
    await boss.send('noop', { n: 1 }, { retryLimit: 0 });
    const [job] = await boss.fetch('noop');
    if (job === undefined) throw new Error('no job fetched');
    await boss.fail('noop', job.id, new Error('boom'));
    const { mail, d } = deps();
    expect(await opsCheck(d)).toBe(1);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({
      to: 'owner@example.com',
      subject: 'OpenGlazier needs attention',
    });
    expect(mail.sent[0]?.text).toMatch(/^1 background job\(s\) failed in the last 24 hours/);
    expect(await opsCheck(d)).toBe(0);
    expect(mail.sent).toHaveLength(1);
  });

  it('a mail failure forgets the day, so the next run tries again', async () => {
    const { mail, d } = deps(IMAGE);
    mail.failNext(new Error('smtp down'));
    await expect(opsCheck(d)).rejects.toThrow('smtp down');
    expect(await opsCheck(d)).toBe(1);
    expect(mail.sent).toHaveLength(1);
  });

  it('the next local day re-sends a still-open problem (America/Regina clock)', async () => {
    await db.prisma.companyProfile.create({ data: { timezone: 'America/Regina' } });
    // Both instants are the same UTC date but different Regina dates; derive that, never hard-code it.
    const late = new Date('2027-01-10T05:00:00Z');
    const early = new Date('2027-01-10T07:00:00Z');
    const day = (t: Date) => t.toLocaleDateString('en-CA', { timeZone: 'America/Regina' });
    expect(day(late)).not.toBe(day(early));
    const a = deps(IMAGE, late);
    expect(await opsCheck(a.d)).toBe(1);
    expect(await opsCheck({ ...a.d, now: new Date(late.getTime() + 60_000) })).toBe(0);
    expect(await opsCheck({ ...a.d, now: early })).toBe(1);
    expect(a.mail.sent).toHaveLength(2);
    expect(a.mail.sent[1]?.text).toMatch(/^Offsite backups are off/);
  });

  it('log mail transport (no SMTP) → a warn log, no throw', async () => {
    const lines: string[] = [];
    const spy = pino({ level: 'warn' }, { write: (s: string) => lines.push(s) });
    const { d } = deps(IMAGE);
    expect(await opsCheck({ ...d, log: spy, mail: createLogMailTransport(spy) })).toBe(1);
    const logged = lines.join('');
    expect(logged).toMatch(/OpenGlazier needs attention/);
    expect(logged).toMatch(/Offsite backups are off/);
  });
});

describe('findProblems', () => {
  it('disk 81% (fake statfs) → problem; 80% → none', async () => {
    expect(await findProblems(deps({}, new Date(), 81).d)).toEqual([
      { kind: 'disk', usedPercent: 81 },
    ]);
    expect(await findProblems(deps({}, new Date(), 80).d)).toEqual([]);
  });

  it('repository set and last-offsite 27 h ago → offsite-stale; 25 h → none; never → stale with since null', async () => {
    const now = new Date('2027-01-10T12:00:00Z');
    const env = { ...IMAGE, RESTIC_REPOSITORY: '/tmp/og-restic-test' };
    const { d } = deps(env, now);
    expect(await findProblems(d)).toEqual([{ kind: 'offsite-stale', since: null }]);
    await offsiteAt('2027-01-09T09:00:00Z');
    expect(await findProblems(d)).toEqual([
      { kind: 'offsite-stale', since: '2027-01-09T09:00:00.000Z' },
    ]);
    await offsiteAt('2027-01-09T11:00:00Z');
    expect(await findProblems(d)).toEqual([]);
  });

  it('backups set without RESTIC_REPOSITORY → offsite-missing; outside the image (backups null) → none', async () => {
    expect(await findProblems(deps(IMAGE).d)).toEqual([{ kind: 'offsite-missing' }]);
    expect(await findProblems(deps().d)).toEqual([]);
  });
});
