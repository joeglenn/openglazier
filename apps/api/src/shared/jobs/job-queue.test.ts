import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../db/test-db.js';
import { createJobQueue, createQueues, type JobQueue } from './job-queue.js';

let db: TestDb;
let boss: PgBoss;
let jobs: JobQueue;
beforeAll(async () => {
  db = await startTestDb();
  boss = new PgBoss(db.url);
  await boss.start();
  await createQueues(boss);
  jobs = createJobQueue(boss);
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.stop();
});

const count = async () =>
  (
    await db.prisma.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*)::bigint n FROM pgboss.job WHERE name='noop'`
  )[0]?.n;

describe('createQueues', () => {
  it('creates the dead-letter queues and points email and sms at them', async () => {
    expect((await boss.getQueue('email.send'))?.deadLetter).toBe('email.dead');
    expect((await boss.getQueue('sms.send'))?.deadLetter).toBe('sms.dead');
  });
});

describe('JobQueue.send inside a Prisma transaction', () => {
  it('a committed transaction leaves exactly one job', async () => {
    await db.prisma.$transaction(async (tx) => {
      await jobs.send(tx, 'noop', { n: 1 });
    });
    expect(await count()).toBe(1n);
  });

  it('a rolled-back transaction leaves no job', async () => {
    await expect(
      db.prisma.$transaction(async (tx) => {
        await jobs.send(tx, 'noop', { n: 2 });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await count()).toBe(1n);
  });

  it('the job is invisible outside the transaction until it commits', async () => {
    let seenInside: bigint | undefined;
    await db.prisma.$transaction(async (tx) => {
      await jobs.send(tx, 'noop', { n: 3 });
      seenInside = await count();
    });
    expect([seenInside, await count()]).toEqual([1n, 2n]);
  });
});
