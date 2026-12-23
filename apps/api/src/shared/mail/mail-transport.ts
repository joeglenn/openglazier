import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';

export interface MailMessage {
  readonly to: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly attachments: readonly {
    readonly filename: string;
    readonly content: Uint8Array;
    readonly contentType: string;
  }[];
}

/** Permanent (an SMTP 5xx): the handler records the failure and does not retry. */
export class MailRejectedError extends Error {
  constructor(readonly response: string) {
    super(response);
    this.name = 'MailRejectedError';
  }
}

/** MailTransport port (spec §2.4): SMTP when configured, else the log adapter. */
export interface MailTransport {
  readonly kind: 'smtp' | 'log';
  /** Throws MailRejectedError (permanent) or anything else (pg-boss retries). */
  send(m: MailMessage): Promise<{ readonly messageId: string }>;
}

export function createFakeMailTransport(): MailTransport & {
  readonly sent: MailMessage[];
  failNext(err: Error): void;
} {
  const sent: MailMessage[] = [];
  const failures: Error[] = [];
  return {
    kind: 'smtp',
    sent,
    failNext: (err) => failures.push(err),
    send(m) {
      const err = failures.shift();
      if (err) return Promise.reject(err);
      sent.push(m);
      return Promise.resolve({ messageId: `<fake-${String(sent.length)}@example.com>` });
    },
  };
}

/** SMTP_URL unset: logs who and what, never the body (it can hold links that are credentials). */
export function createLogMailTransport(log: Logger): MailTransport {
  return {
    kind: 'log',
    send(m) {
      log.info({ to: m.to, subject: m.subject }, 'email not sent: SMTP_URL is not set');
      return Promise.resolve({ messageId: `log-${randomUUID()}` });
    },
  };
}
