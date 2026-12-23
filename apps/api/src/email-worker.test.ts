import type { Visit } from '@openglazier/contracts';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { emailSend } from './email-worker.js';
import { ownerClient, seedCustomer } from './modules/sales/sales.test-support.js';
import { startTestDb, type TestDb } from './shared/db/test-db.js';
import { createJobQueue, createQueues } from './shared/jobs/job-queue.js';
import { startWorkers } from './shared/jobs/workers.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from './test-app.js';

const HOUR = 3_600_000;

let db: TestDb;
let boss: PgBoss;
let t: DbTestApp;
beforeAll(async () => {
  db = await startTestDb();
  boss = new PgBoss(db.url);
  await boss.start();
  await createQueues(boss);
  t = await buildDbTestApp(db, { jobs: createJobQueue(boss) });
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await t.close();
  await db.stop();
});

const settled = async () =>
  (
    await db.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint n FROM pgboss.job
      WHERE name = 'email.send' AND state NOT IN ('completed', 'failed')`
  )[0]?.n;

it('real pg-boss: a due reminder is logged once; the one queued for the start a moved visit left is dropped', async () => {
  const api = ownerClient(t, await completeSetup(t));
  const c = await seedCustomer(db.prisma);
  const job = await db.prisma.job.create({
    data: { number: 'J-W1', customerId: c.id, title: 'Shower' },
  });
  const wo = await db.prisma.workOrder.create({
    data: { jobId: job.id, number: 'WO-W1', kind: 'install', status: 'ISSUED' },
  });
  // Both under 24 h away, so each reminder is due at once (startAfter = now).
  const start = new Date(Date.now() + 3 * HOUR);
  const v = await api.post<Visit>(`/api/work-orders/${wo.id}/visits`, {
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * HOUR).toISOString(),
  });
  const moved = await api.put<Visit>(`/api/visits/${v.id}`, {
    ...v,
    startsAt: new Date(start.getTime() + 2 * HOUR).toISOString(),
    endsAt: new Date(start.getTime() + 6 * HOUR).toISOString(),
  });

  const log = pino({ level: 'silent' });
  const info = vi.spyOn(log, 'info');
  await startWorkers(boss, { 'email.send': emailSend(db.prisma, log) });
  await vi.waitFor(async () => {
    expect(await settled()).toBe(0n);
  }, 30_000);

  const reminders = info.mock.calls
    .map(([data]) => data)
    .filter((d) => (d as { template?: string }).template === 'visit.reminder');
  expect(reminders).toEqual([
    { template: 'visit.reminder', visitId: v.id, startsAt: moved.startsAt },
  ]);
});
