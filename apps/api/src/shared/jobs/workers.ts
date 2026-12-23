import type { PgBoss } from 'pg-boss';
import type { JobData, QueueName } from './queues.js';

/** Delivery is at-least-once: every handler must be idempotent. */
export type Handler<Q extends QueueName> = (
  data: JobData[Q],
  ctx: { readonly jobId: string },
) => Promise<void>;

export type Handlers = {
  readonly [Q in QueueName]?: { readonly handler: Handler<Q>; readonly concurrency: number };
};

async function work<Q extends QueueName>(
  boss: PgBoss,
  name: Q,
  entry: NonNullable<Handlers[Q]>,
): Promise<void> {
  await boss.work<JobData[Q]>(name, { localConcurrency: entry.concurrency }, async (jobs) => {
    for (const job of jobs) await entry.handler(job.data, { jobId: job.id });
  });
}

export async function startWorkers(boss: PgBoss, handlers: Handlers): Promise<void> {
  for (const name of Object.keys(handlers) as QueueName[]) {
    const entry = handlers[name];
    if (entry !== undefined) await work(boss, name, entry);
  }
}
