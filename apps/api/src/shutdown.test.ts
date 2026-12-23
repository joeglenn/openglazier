import { setTimeout as sleep } from 'node:timers/promises';
import type { PrismaClient } from '@prisma/client';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './shared/db/test-db.js';
import { createJobQueue, createQueues, type JobQueue } from './shared/jobs/job-queue.js';
import { startWorkers } from './shared/jobs/workers.js';
import { shutdown } from './shutdown.js';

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
afterAll(() => db.stop());

async function waitForState(name: string, state: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const rows = await db.prisma.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*)::bigint n FROM pgboss.job WHERE name = ${name} AND state::text = ${state}`;
    if (rows[0]?.n === 1n) return;
    await sleep(100);
  }
  throw new Error(`no ${name} job reached ${state}`);
}

describe('shutdown', () => {
  it('shutdown waits for an in-flight job to finish', async () => {
    let finished = false;
    await startWorkers(boss, {
      noop: {
        concurrency: 1,
        handler: async () => {
          await sleep(300);
          finished = true;
        },
      },
    });
    await db.prisma.$transaction((tx) => jobs.send(tx, 'noop', { n: 1 }));
    await waitForState('noop', 'active');
    await shutdown({ boss, prisma: db.prisma });
    expect(finished).toBe(true);
  });

  it('closes the PDF pool after the CPU pool and before the database', async () => {
    const order: string[] = [];
    const prisma = {
      $disconnect: () => {
        order.push('db');
        return Promise.resolve();
      },
    } as unknown as PrismaClient;
    await shutdown({
      cpu: { destroy: () => Promise.resolve(void order.push('cpu')) },
      pdf: { close: () => Promise.resolve(void order.push('pdf')) },
      prisma,
    });
    expect(order).toEqual(['cpu', 'pdf', 'db']);
  });
});
