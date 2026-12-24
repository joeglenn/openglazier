import {
  MessageSchema,
  type DraftRequest,
  type Message,
  type MessageCreate,
  type OnMyWay,
  type OnMyWayResult,
} from '@openglazier/contracts';
import type { Message as MessageRow, PrismaClient } from '@prisma/client';
import { DomainError, NotFoundError, fieldError } from '../../shared/errors.js';
import type { JobQueue } from '../../shared/jobs/job-queue.js';
import type { LlmDrafter } from '../../shared/llm/llm-drafter.js';
import type { RoutingService } from '../scheduling/index.js';
import { VISIT_INCLUDE } from '../scheduling/index.js';
import { renderTemplate, templateFor } from './templates.js';

export const toMessage = (r: MessageRow): Message =>
  MessageSchema.parse({ ...r, at: r.createdAt.toISOString() });

export interface MessageService {
  list(jobId: string): Promise<Message[]>;
  create(jobId: string, body: MessageCreate): Promise<Message>;
  draft(jobId: string, req: DraftRequest): Promise<{ body: string }>;
  onMyWay(visitId: string, from: OnMyWay): Promise<OnMyWayResult>;
}

const smsOff = () =>
  new DomainError('SMS_NOT_CONFIGURED', 'Text messages are off: set up Twilio first.');
const DIARY_LINES = 5;

export function createMessageService(deps: {
  prisma: PrismaClient;
  jobs: JobQueue;
  smsConfigured: boolean;
  routing: RoutingService;
  llm: LlmDrafter | null;
  clock: () => Date;
}): MessageService {
  const { prisma, jobs, smsConfigured } = deps;
  const jobWithCustomer = async (id: string) => {
    const job = await prisma.job.findUnique({ where: { id }, include: { customer: true } });
    if (job === null) throw new NotFoundError('Job', id);
    return job;
  };

  return {
    async list(jobId) {
      await jobWithCustomer(jobId);
      const rows = await prisma.message.findMany({
        where: { jobId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return rows.map(toMessage);
    },

    async create(jobId, { channel, subject, body }) {
      const { customer } = await jobWithCustomer(jobId);
      if (channel === 'email' && !subject?.trim())
        throw fieldError('subject', 'An email needs a subject');
      if (channel === 'sms' && !smsConfigured) throw smsOff();
      const to = channel === 'email' ? customer.email : customer.phoneE164;
      if (to === null) {
        throw new DomainError(
          'NO_ADDRESS',
          `${customer.name} has no ${channel === 'email' ? 'email address' : 'mobile number'}.`,
        );
      }
      return prisma.$transaction(async (tx) => {
        const row = await tx.message.create({
          data: {
            direction: 'out',
            channel,
            template: 'message.custom',
            jobId,
            customerId: customer.id,
            to,
            from: '',
            subject: channel === 'email' ? (subject?.trim() ?? null) : null,
            body,
            status: 'queued',
          },
        });
        const data = { template: 'message.custom', messageId: row.id } as const;
        if (channel === 'email') await jobs.send(tx, 'email.send', data);
        else await jobs.send(tx, 'sms.send', data);
        return toMessage(row);
      });
    },

    async draft(jobId, { channel, intent }) {
      const job = await jobWithCustomer(jobId);
      if (deps.llm === null) throw new NotFoundError('Drafting', 'not configured');
      // shortcut: only notes and system lines, with dollar amounts masked; email/sms entries hold
      // addresses and whole messages. Revisit if drafts ever need more context.
      const lines = await prisma.diaryEntry.findMany({
        where: { jobId, kind: { in: ['note', 'system'] } },
        orderBy: { createdAt: 'desc' },
        take: DIARY_LINES,
      });
      const first = job.customer.name.trim().split(/\s+/)[0] ?? '';
      const system = [
        'You write short, friendly, plain-text messages from a small glass installation company to its customer.',
        'Never mention prices, amounts, addresses or anything not in the notes. Reply with the message text only, no subject line.',
        channel === 'sms' ? 'Keep it under 300 characters.' : 'Keep it under 120 words.',
      ].join(' ');
      const prompt = [
        `Job: ${job.title}`,
        `Customer first name: ${first}`,
        'Recent job notes (newest first):',
        ...lines.map((l) => `- ${l.body.replace(/\$\s?[\d,]+(\.\d+)?/g, '[amount]')}`),
        `What the owner wants to say: ${intent}`,
      ].join('\n');
      return { body: await deps.llm.draft(system, prompt) };
    },

    async onMyWay(visitId, from) {
      const v = await prisma.visit.findUnique({ where: { id: visitId }, include: VISIT_INCLUDE });
      if (v === null) throw new NotFoundError('Visit', visitId);
      const { customer, site } = v.workOrder.job;
      if (customer.phoneE164 === null) {
        throw new DomainError('NO_PHONE', `${customer.name} has no mobile number.`);
      }
      const eta =
        from.lat !== undefined &&
        from.lng !== undefined &&
        site &&
        site.lat !== null &&
        site.lng !== null
          ? (
              await deps.routing.minutes(
                { lat: from.lat, lng: from.lng },
                { lat: site.lat, lng: site.lng },
                deps.clock(),
              )
            ).minutes
          : null;
      if (smsConfigured) {
        await prisma.$transaction((tx) =>
          jobs.send(tx, 'sms.send', { template: 'visit.on-my-way', visitId, etaMinutes: eta }),
        );
        return { sent: true, etaMinutes: eta, smsUri: null };
      }
      const company = await prisma.companyProfile.findFirst({ select: { name: true } });
      const t = await templateFor(prisma, 'sms', 'visit.on-my-way');
      const text = renderTemplate(t?.body ?? '', {
        company: company?.name ?? '',
        customer: customer.name,
        etaMinutes: eta === null ? 'a few' : String(eta),
      });
      return {
        sent: false,
        etaMinutes: eta,
        smsUri: `sms:${customer.phoneE164}?&body=${encodeURIComponent(text)}`,
      };
    },
  };
}
