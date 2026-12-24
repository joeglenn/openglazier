import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { addEntry } from '../diary/index.js';

// Twilio's default opt-out and opt-in keywords; Twilio itself answers them.
const STOP = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);
const START = new Set(['START', 'UNSTOP']);

/**
 * A verified Twilio inbound SMS: an `in` message on the sender's latest open job with a pinned diary
 * entry, and STOP/START switch the customer's reminders. A replayed MessageSid is ignored.
 */
export async function handleInboundSms(
  deps: { prisma: PrismaClient; log: Logger },
  params: Readonly<Record<string, string>>,
): Promise<void> {
  const { prisma, log } = deps;
  const from = params['From'] ?? '';
  const body = params['Body'] ?? '';
  const sid = params['MessageSid'] ?? '';
  await prisma.$transaction(async (tx) => {
    if (sid !== '') {
      const { count } = await tx.webhookEvent.createMany({
        data: [{ provider: 'twilio', eventId: sid, type: 'sms.inbound' }],
        skipDuplicates: true,
      });
      if (count === 0) return;
    }
    const customer = await tx.customer.findFirst({ where: { phoneE164: from } });
    const word = body.trim().toUpperCase();
    if (STOP.has(word) || START.has(word)) {
      // Every customer on that number: Twilio's own opt-out blocks the number, not one customer.
      await tx.customer.updateMany({
        where: { phoneE164: from },
        data: { remindersOptOut: STOP.has(word), version: { increment: 1 } },
      });
    }
    const job = customer
      ? await tx.job.findFirst({
          where: { customerId: customer.id, closedAt: null },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    await tx.message.create({
      data: {
        direction: 'in',
        channel: 'sms',
        jobId: job?.id ?? null,
        customerId: customer?.id ?? null,
        to: params['To'] ?? '',
        from,
        body,
        status: 'received',
        providerRef: sid || null,
      },
    });
    if (job === null) {
      log.info({ customer: customer?.id ?? null }, 'inbound SMS with no open job');
      return;
    }
    await addEntry(tx, {
      jobId: job.id,
      kind: 'sms',
      body: `SMS from ${customer?.name ?? from} <${from}>: ${body}`,
      pinned: true,
    });
  });
}
