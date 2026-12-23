import multipart from '@fastify/multipart';
import {
  ENQUIRY_MAX_BYTES,
  ENQUIRY_MAX_PHOTOS,
  ENQUIRY_PHOTO_MAX_BYTES,
  LeadConvertSchema,
  LeadInputSchema,
  LeadStatusSchema,
  type EnquiryConfig,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../config.js';
import { fieldError, ValidationError } from '../../shared/errors.js';
import { actorOf, clientOf } from '../../shared/http/auth-hook.js';
import type { LeadService } from './leads.service.js';
import { IdParams } from './routes.js';
import { verifyTurnstile } from './turnstile.js';

const JOB_TYPES = [
  'Shower',
  'Mirror',
  'Glass wall',
  'Backsplash',
  'Window or door glass',
  'Railing',
  'Storefront',
  'Other',
];
const EnquiryFields = LeadInputSchema.omit({ source: true });

export async function leadsRoutes(
  app: FastifyInstance,
  { leads, config }: { leads: LeadService; config: Config },
): Promise<void> {
  // One file over the cap, so a 6th photo is our 400 rather than the plugin's 413.
  await app.register(multipart, {
    limits: { fileSize: ENQUIRY_PHOTO_MAX_BYTES, files: ENQUIRY_MAX_PHOTOS + 1, fields: 20 },
  });
  const r = app.withTypeProvider<ZodTypeProvider>();
  const params = IdParams;

  r.get(
    '/api/leads',
    { schema: { querystring: z.object({ status: LeadStatusSchema.optional() }) } },
    (req) => leads.list(req.query.status),
  );
  r.post('/api/leads', { schema: { body: LeadInputSchema } }, async (req, reply) =>
    reply.code(201).send(await leads.create(req.body, actorOf(req, config).actorId)),
  );
  r.post(
    '/api/leads/:id/convert',
    { schema: { params, body: LeadConvertSchema } },
    async (req, reply) =>
      reply
        .code(201)
        .send(await leads.convert(req.params.id, req.body, actorOf(req, config).actorId)),
  );
  r.post(
    '/api/leads/:id/dismiss',
    { schema: { params, body: z.object({ version: z.int().nonnegative() }) } },
    (req) => leads.dismiss(req.params.id, req.body.version),
  );

  r.get('/api/enquiries/config', (): EnquiryConfig => ({
    turnstileSiteKey: config.turnstile?.siteKey ?? null,
    jobTypes: JOB_TYPES,
  }));
  r.post(
    '/api/enquiries',
    { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const fields: Record<string, string> = {};
      const photos: Buffer[] = [];
      let total = 0;
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (photos.length === ENQUIRY_MAX_PHOTOS) {
            throw fieldError('photo', `At most ${String(ENQUIRY_MAX_PHOTOS)} photos`);
          }
          const photo = await part.toBuffer(); // 413 past ENQUIRY_PHOTO_MAX_BYTES
          total += photo.length;
          if (total > ENQUIRY_MAX_BYTES) throw new app.multipartErrors.RequestFileTooLargeError();
          photos.push(photo);
        } else if (typeof part.value === 'string' && part.value !== '') {
          // An empty field is an absent one, so a blank email is null rather than invalid.
          fields[part.fieldname] = part.value;
        }
      }
      // A bot filled the hidden field: look accepted, keep nothing.
      if (fields['website'] !== undefined) return reply.code(201).send({ received: true });
      const parsed = EnquiryFields.safeParse(fields);
      if (!parsed.success) throw new ValidationError(parsed.error);
      if (config.turnstile !== null) {
        const passed = await verifyTurnstile(
          config.turnstile.secretKey,
          fields['cf-turnstile-response'] ?? '',
          clientOf(req, config).ip,
        );
        if (!passed) throw fieldError('turnstile', 'The spam check failed; try again.');
      }
      await leads.enquire(parsed.data, photos);
      return reply.code(201).send({ received: true });
    },
  );
}
