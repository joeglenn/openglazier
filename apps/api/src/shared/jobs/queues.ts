/** Every queue and its payload. Later phases add their queues here and in QUEUE_OPTIONS. */
export interface JobData {
  readonly noop: { readonly n: number };
  /** Hourly cron: expired sessions, idempotency keys and stale lockout counters. */
  readonly 'account.sweep-sessions': Record<string, never>;
}

export type QueueName = keyof JobData;
