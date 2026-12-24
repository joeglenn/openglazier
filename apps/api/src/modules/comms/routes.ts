import { timingSafeEqual } from 'node:crypto';
import { DraftRequestSchema, MessageCreateSchema, OnMyWaySchema } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Config } from '../../config.js';
import { AppError } from '../../shared/errors.js';
import { twilioSignature } from '../../shared/sms/twilio.js';
import type { MessageService } from './messages.js';
import { handleInboundSms } from './sms-inbound.js';

const params = z.object({ id: z.uuid() });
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
  deps: { messages: MessageService; prisma: PrismaClient; config: Config; log: Logger },
): void {
  const { messages, prisma, config } = deps;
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
