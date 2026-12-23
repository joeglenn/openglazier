import {
  AppointmentChangeSchema,
  AppointmentConfirmSchema,
  BlockedTimeInputSchema,
  BlockedTimeUpdateSchema,
  CrewMemberInputSchema,
  CrewMemberUpdateSchema,
  SchedulingSettingsSchema,
  TimeLogEditSchema,
  VersionSchema,
  VisitCreateSchema,
  VisitListQuerySchema,
  VisitUpdateSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import { requireSession } from '../../shared/http/auth-hook.js';
import { originOf, sendPdf } from '../sales/index.js';
import type { AppointmentService } from './appointments.js';
import type { FeedService } from './feed.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import type { RunSheetService } from './run-sheet.js';
import type { SchedulingService } from './service.js';
import { editTimeLog, jobTimeLogs } from './time-logs.js';
import { visitFieldReport } from './visit-tasks.js';
import type { VisitService } from './visits.js';

const params = z.object({ id: z.uuid() });
// A plain string: a pattern here would make a malformed token a 400 instead of the same 404.
const tokenParams = z.object({ token: z.string() });
// The quote portal's limits (sales.md): public routes are per client IP.
const reads = { rateLimit: { max: 60, timeWindow: '1 minute' } };
const writes = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/** docs/contracts/scheduling.md: the owner's routes. */
export function schedulingRoutes(
  app: FastifyInstance,
  {
    scheduling,
    visits,
    appointments,
    feed,
    runSheet,
    prisma,
    storage,
    config,
  }: {
    scheduling: SchedulingService;
    visits: VisitService;
    appointments: AppointmentService;
    feed: FeedService;
    runSheet: RunSheetService;
    prisma: PrismaClient;
    storage: ObjectStorage;
    config: Config;
  },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { crew, blocks } = scheduling;

  // No DELETE: crew members are deactivated, never deleted.
  r.get('/api/crew-members', () => crew.list());
  r.post('/api/crew-members', { schema: { body: CrewMemberInputSchema } }, async (req, reply) =>
    reply.code(201).send(await crew.create(req.body)),
  );
  r.put('/api/crew-members/:id', { schema: { params, body: CrewMemberUpdateSchema } }, (req) => {
    const { version, ...input } = req.body;
    return crew.update(req.params.id, version, input);
  });

  r.get('/api/blocked-time', { schema: { querystring: VisitListQuerySchema } }, (req) =>
    blocks.list(req.query),
  );
  r.post('/api/blocked-time', { schema: { body: BlockedTimeInputSchema } }, async (req, reply) =>
    reply.code(201).send(await blocks.create(req.body)),
  );
  r.put('/api/blocked-time/:id', { schema: { params, body: BlockedTimeUpdateSchema } }, (req) => {
    const { version, ...input } = req.body;
    return blocks.update(req.params.id, version, input);
  });
  r.delete('/api/blocked-time/:id', { schema: { params } }, async (req, reply) => {
    await blocks.remove(req.params.id);
    return reply.code(204).send();
  });

  r.get('/api/visits', { schema: { querystring: VisitListQuerySchema } }, (req) =>
    visits.list(req.query),
  );
  r.get('/api/unscheduled-work-orders', () => visits.unscheduled());
  r.get('/api/work-orders/:id/visits', { schema: { params } }, (req) =>
    visits.forWorkOrder(req.params.id),
  );
  r.post(
    '/api/work-orders/:id/visits',
    { schema: { params, body: VisitCreateSchema } },
    async (req, reply) => reply.code(201).send(await visits.create(req.params.id, req.body)),
  );
  r.get('/api/visits/:id', { schema: { params } }, (req) => visits.get(req.params.id));
  r.put('/api/visits/:id', { schema: { params, body: VisitUpdateSchema } }, (req) =>
    visits.update(req.params.id, req.body),
  );
  r.post('/api/visits/:id/cancel', { schema: { params, body: VersionSchema } }, (req) =>
    visits.cancel(req.params.id, req.body.version),
  );

  // Field results in the office (field.md, owner routes).
  r.get('/api/jobs/:id/time-logs', { schema: { params } }, (req) =>
    jobTimeLogs(prisma, req.params.id),
  );
  r.put('/api/time-logs/:id', { schema: { params, body: TimeLogEditSchema } }, (req) =>
    editTimeLog(prisma, req.params.id, req.body),
  );
  r.get('/api/visits/:id/field', { schema: { params } }, (req) =>
    visitFieldReport(prisma, storage, req.params.id),
  );

  r.post('/api/visits/:id/appointment-link', { schema: { params } }, async (req, reply) =>
    reply.code(201).send(await appointments.link(req.params.id, originOf(req, config))),
  );

  // Public: the link's token is the credential (scheduling.md, public routes).
  r.get('/api/appointments/:token', { config: reads, schema: { params: tokenParams } }, (req) =>
    appointments.view(req.params.token),
  );
  r.post(
    '/api/appointments/:token/confirm',
    { config: writes, schema: { params: tokenParams, body: AppointmentConfirmSchema } },
    (req) => appointments.confirm(req.params.token, req.body),
  );
  r.post(
    '/api/appointments/:token/request-change',
    { config: writes, schema: { params: tokenParams, body: AppointmentChangeSchema } },
    (req) => appointments.requestChange(req.params.token, req.body),
  );

  r.get(
    '/api/run-sheet',
    {
      schema: { querystring: z.object({ date: z.iso.date(), crewMemberId: z.uuid().optional() }) },
    },
    async (req, reply) => {
      const { bytes, filename } = await runSheet.pdf(req.query.date, req.query.crewMemberId);
      return sendPdf(reply, bytes, filename);
    },
  );

  r.get('/api/calendar-feed', () => feed.status());
  r.post('/api/calendar-feed', async (req, reply) =>
    reply.code(201).send(await feed.rotate(originOf(req, config), requireSession(req).userId)),
  );
  r.delete('/api/calendar-feed', async (_req, reply) => {
    await feed.revoke();
    return reply.code(204).send();
  });
  r.get(
    '/api/calendar/:token',
    { config: reads, schema: { params: tokenParams } },
    async (req, reply) =>
      reply
        .type('text/calendar; charset=utf-8')
        .header('cache-control', 'private, max-age=300')
        .send(await feed.ics(req.params.token, originOf(req, config))),
  );

  r.get('/api/settings/scheduling', () => scheduling.settings());
  r.put('/api/settings/scheduling', { schema: { body: SchedulingSettingsSchema } }, (req) =>
    scheduling.updateSettings(req.body),
  );
}
