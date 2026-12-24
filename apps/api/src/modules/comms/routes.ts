import { timingSafeEqual } from 'node:crypto';
import {
  DraftRequestSchema,
  MessageCreateSchema,
  MessageTemplateUpdateSchema,
  OnMyWaySchema,
  RemindersSettingsSchema,
  TestEmailSchema,
  type Integrations,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Config } from '../../config.js';
import { AppError } from '../../shared/errors.js';
import { actorOf } from '../../shared/http/auth-hook.js';
import type { MailTransport } from '../../shared/mail/mail-transport.js';
import { twilioSignature } from '../../shared/sms/twilio.js';
import type { MessageService } from './messages.js';
import { readReminders, saveReminders } from './reminders.js';
import { handleInboundSms } from './sms-inbound.js';
import { listTemplates, resetTemplate, saveTemplate, templateKey } from './templates.js';

const params = z.object({ id: z.uuid() });
// Plain strings: an unknown channel or key is the contract's 404, not a 400.
const templateParams = z.object({ channel: z.string(), key: z.string() });
// Twilio retries and bursts; trusted only after the signature check.
const webhooks = { rateLimit: { max: 600, timeWindow: '1 minute' } };
export const TWILIO_SMS_PATH = '/api/webhooks/twilio/sms';

class BadSignatureError extends AppError {
  readonly status = 403;

  constructor() {
    super('FORBIDDEN', 'The request signature does not match.');
  }
}

const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** docs/contracts/comms.md v1: the job's messages, drafts, On my way and the Twilio webhook. */
export function commsRoutes(
  app: FastifyInstance,
  deps: {
    messages: MessageService;
    prisma: PrismaClient;
    config: Config;
    log: Logger;
    mail: MailTransport;
    llmConfigured: boolean;
  },
): void {
  const { messages, prisma, config, mail } = deps;
  const r = app.withTypeProvider<ZodTypeProvider>();
  // Scoped to this plugin: Twilio posts a form.
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    },
  );

  r.get('/api/jobs/:id/messages', { schema: { params } }, (req) => messages.list(req.params.id));
  r.post(
    '/api/jobs/:id/messages',
    { schema: { params, body: MessageCreateSchema } },
    async (req, reply) => reply.code(201).send(await messages.create(req.params.id, req.body)),
  );
  r.post('/api/jobs/:id/message-drafts', { schema: { params, body: DraftRequestSchema } }, (req) =>
    messages.draft(req.params.id, req.body),
  );
  r.post('/api/visits/:id/on-my-way', { schema: { params, body: OnMyWaySchema } }, (req) =>
    messages.onMyWay(req.params.id, req.body),
  );

  r.get('/api/settings/message-templates', () => listTemplates(prisma));
  r.put(
    '/api/settings/message-templates/:channel/:key',
    { schema: { params: templateParams, body: MessageTemplateUpdateSchema } },
    (req) => {
      const { channel, key } = templateKey(req.params.channel, req.params.key);
      return saveTemplate(prisma, channel, key, req.body, actorOf(req, config));
    },
  );
  r.delete(
    '/api/settings/message-templates/:channel/:key',
    { schema: { params: templateParams } },
    async (req, reply) => {
      const { channel, key } = templateKey(req.params.channel, req.params.key);
      await resetTemplate(prisma, channel, key, actorOf(req, config));
      return reply.code(204).send();
    },
  );
  r.get('/api/settings/reminders', () => readReminders(prisma));
  r.put('/api/settings/reminders', { schema: { body: RemindersSettingsSchema } }, (req) =>
    saveReminders(prisma, req.body, actorOf(req, config)),
  );
  r.get('/api/settings/integrations', (): Integrations => ({
    mail: mail.kind,
    stripe: config.stripe && (config.stripe.secretKey.startsWith('sk_live_') ? 'live' : 'test'),
    sms: config.twilio !== null,
    llm: deps.llmConfigured,
  }));
  r.post(
    '/api/settings/integrations/test-email',
    { schema: { body: TestEmailSchema } },
    async (req) => {
      if (mail.kind === 'log') {
        return {
          ok: false,
          error: 'Sending is off: SMTP_URL is not set, so emails are only logged.',
        };
      }
      try {
        await mail.send({
          to: req.body.to,
          replyTo: null,
          subject: 'OpenGlazier test email',
          text: 'This is a test email from OpenGlazier. If you can read it, sending works.',
          html: '<p>This is a test email from OpenGlazier. If you can read it, sending works.</p>',
          attachments: [],
        });
        return { ok: true, error: null };
      } catch (err) {
        // The owner needs the SMTP reply text to fix the settings (comms.md, deliverability).
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  r.post(
    TWILIO_SMS_PATH,
    { config: webhooks, schema: { body: z.record(z.string(), z.string()) } },
    async (req, reply) => {
      const settings = await prisma.instanceSettings.findFirst({ select: { publicBaseUrl: true } });
      const base = settings?.publicBaseUrl ?? null;
      const given = req.headers['x-twilio-signature'];
      // The URL Twilio signed is the public one, not the address behind Caddy.
      const valid =
        config.twilio !== null &&
        base !== null &&
        typeof given === 'string' &&
        sameText(
          given,
          twilioSignature(config.twilio.authToken, `${base}${TWILIO_SMS_PATH}`, req.body),
        );
      if (!valid) throw new BadSignatureError();
      await handleInboundSms(deps, req.body);
      return reply.type('text/xml').send('<Response/>');
    },
  );
}
