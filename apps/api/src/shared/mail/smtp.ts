import { createTransport } from 'nodemailer';
import { MailRejectedError, type MailTransport } from './mail-transport.js';

const TIMEOUT_MS = 10_000;

/** One pooled nodemailer transporter; an SMTP 5xx is permanent, everything else is retried. */
export function createSmtpTransport(o: { url: string; from: string }): MailTransport {
  const transporter = createTransport({
    url: o.url,
    pool: true,
    maxConnections: 2,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return {
    kind: 'smtp',
    async send(m) {
      try {
        const info = await transporter.sendMail({
          from: o.from,
          to: m.to,
          ...(m.replyTo === null ? {} : { replyTo: m.replyTo }),
          subject: m.subject,
          text: m.text,
          html: m.html,
          attachments: m.attachments.map((a) => ({
            filename: a.filename,
            content: Buffer.from(a.content),
            contentType: a.contentType,
          })),
        });
        return { messageId: info.messageId };
      } catch (err) {
        const e = err as { responseCode?: unknown; response?: unknown; message?: unknown };
        if (typeof e.responseCode === 'number' && e.responseCode >= 500) {
          throw new MailRejectedError(
            typeof e.response === 'string' ? e.response : String(e.message),
          );
        }
        throw err;
      }
    },
  };
}
