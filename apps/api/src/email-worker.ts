import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { visitReminderDue } from './modules/scheduling/index.js';
import type { Handlers } from './shared/jobs/workers.js';

// shortcut: log-only email handler, MailTransport arrives in Phase 9 (A5).
export const emailSend = (
  prisma: PrismaClient,
  log: Logger,
): NonNullable<Handlers['email.send']> => ({
  concurrency: 2,
  handler: async (data) => {
    // A reminder queued for a start the visit no longer has is dropped (scheduling.md).
    if (data.template === 'visit.reminder' && !(await visitReminderDue(prisma, data))) return;
    log.info({ ...data }, 'email.send (not sent yet)');
  },
});
