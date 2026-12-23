/** Every queue and its payload. Later phases add their queues here and in QUEUE_OPTIONS. */
export interface JobData {
  readonly noop: { readonly n: number };
  /** Hourly cron: expired sessions, idempotency keys and stale lockout counters. */
  readonly 'account.sweep-sessions': Record<string, never>;
  /** shortcut: the handler only logs until MailTransport lands (Phase 9, A5). */
  readonly 'email.send':
    | {
        readonly template: 'quote.accepted' | 'quote.declined' | 'quote.question';
        readonly quoteId: string;
      }
    | {
        readonly template: 'visit.appointment' | 'visit.confirmed' | 'visit.change-requested';
        readonly visitId: string;
      }
    // startsAt: the start it was queued for; the handler drops it once the visit has moved.
    | { readonly template: 'visit.reminder'; readonly visitId: string; readonly startsAt: string };
  /** Hourly cron: SENT/VIEWED quotes past `expires_at` become EXPIRED. */
  readonly 'sales.expire-quotes': Record<string, never>;
}

export type QueueName = keyof JobData;
