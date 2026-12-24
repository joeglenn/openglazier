import { fromPrisma, type PgBoss, type Queue } from 'pg-boss';
import type { Tx } from '../db/prisma.js';
import type { JobData, QueueName } from './queues.js';

export interface SendOptions {
  readonly singletonKey?: string;
  readonly startAfter?: Date;
  readonly retryLimit?: number;
}

export interface JobQueue {
  send<Q extends QueueName>(tx: Tx, queue: Q, data: JobData[Q], opts?: SendOptions): Promise<void>;
}

/** The Record type makes a queue without an entry a compile error. */
const QUEUE_OPTIONS: Readonly<Record<QueueName, Omit<Queue, 'name'>>> = {
  noop: {},
  'account.sweep-sessions': {},
  'email.send': { retryLimit: 5, retryBackoff: true, retryDelay: 30, deadLetter: 'email.dead' },
  'sms.send': { retryLimit: 3, retryBackoff: true, retryDelay: 30, deadLetter: 'sms.dead' },
  'email.dead': {},
  'sms.dead': {},
  'comms.reminder-sweep': {},
  'sales.expire-quotes': {},
  // stately: at most one queued and one running, so repeated "Back up now" clicks queue one run.
  'ops.backup': { policy: 'stately', retryLimit: 1, expireInSeconds: 4 * 3600 },
  'ops.check': {},
};

/**
 * pg-boss refuses sends to a queue that does not exist; run once after `boss.start()`.
 * Queues without a dead letter go first: a `deadLetter` must name an existing queue.
 */
export async function createQueues(boss: PgBoss): Promise<void> {
  const entries = Object.entries(QUEUE_OPTIONS);
  const ordered = [
    ...entries.filter(([, o]) => o.deadLetter === undefined),
    ...entries.filter(([, o]) => o.deadLetter !== undefined),
  ];
  for (const [name, options] of ordered) {
    await boss.createQueue(name, options);
  }
}

/** The job row is written through `tx`, so it exists only if the caller's transaction commits. */
export function createJobQueue(boss: PgBoss): JobQueue {
  return {
    async send(tx, queue, data, opts = {}) {
      await boss.send(queue, data, { ...opts, db: fromPrisma(tx) });
    },
  };
}
