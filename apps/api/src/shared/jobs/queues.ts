/** Every queue and its payload. Later phases add their queues here and in QUEUE_OPTIONS. */
export interface JobData {
  readonly noop: { readonly n: number };
  /** Hourly cron: expired sessions, idempotency keys and stale lockout counters. */
  readonly 'account.sweep-sessions': Record<string, never>;
  /** Sent by modules/comms/send.ts (a `messages` row and a diary entry per message). */
  readonly 'email.send':
    | {
        readonly template:
          'quote.sent' | 'quote.follow-up' | 'quote.accepted' | 'quote.declined' | 'quote.question';
        readonly quoteId: string;
        /** Reminders only: the `reminders_sent.key` that queued it. */
        readonly reminderKey?: string;
      }
    | {
        readonly template: 'invoice.issued' | 'invoice.reminder' | 'creditnote.issued';
        readonly invoiceId: string;
        readonly reminderKey?: string;
      }
    | { readonly template: 'payment.receipt'; readonly paymentId: string }
    | { readonly template: 'visit.changed'; readonly visitId: string }
    | { readonly template: 'message.custom'; readonly messageId: string }
    | {
        readonly template: 'visit.appointment' | 'visit.confirmed' | 'visit.change-requested';
        readonly visitId: string;
      }
    // startsAt: the start it was queued for; the handler drops it once the visit has moved.
    | { readonly template: 'visit.reminder'; readonly visitId: string; readonly startsAt: string };
  /** The same templates by SMS (Twilio), plus On my way. */
  readonly 'sms.send':
    | JobData['email.send']
    | {
        readonly template: 'visit.on-my-way';
        readonly visitId: string;
        readonly etaMinutes: number | null;
      };
  /** Dead letters: pg-boss copies a job here once its retries are spent. */
  readonly 'email.dead': JobData['email.send'];
  readonly 'sms.dead': JobData['sms.send'];
  /** Cron every 15 min: queues due quote follow-ups and payment reminders once each. */
  readonly 'comms.reminder-sweep': Record<string, never>;
  /** Hourly cron: SENT/VIEWED quotes past `expires_at` become EXPIRED. */
  readonly 'sales.expire-quotes': Record<string, never>;
  /** Nightly cron and Settings → Back up now: runs BACKUP_COMMAND (og-backup in the image). */
  readonly 'ops.backup': Record<string, never>;
  /** Cron every 15 min: emails the owner about failed jobs, disk and stale offsite backups. */
  readonly 'ops.check': Record<string, never>;
}

export type QueueName = keyof JobData;
