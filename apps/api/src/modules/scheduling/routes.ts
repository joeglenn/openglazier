import {
  BlockedTimeInputSchema,
  BlockedTimeUpdateSchema,
  CrewMemberInputSchema,
  CrewMemberUpdateSchema,
  SchedulingSettingsSchema,
  VersionSchema,
  VisitCreateSchema,
  VisitListQuerySchema,
  VisitUpdateSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { SchedulingService } from './service.js';
import type { VisitService } from './visits.js';

const params = z.object({ id: z.uuid() });

/** docs/contracts/scheduling.md: the owner's routes. */
export function schedulingRoutes(
  app: FastifyInstance,
  { scheduling, visits }: { scheduling: SchedulingService; visits: VisitService },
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

  r.get('/api/settings/scheduling', () => scheduling.settings());
  r.put('/api/settings/scheduling', { schema: { body: SchedulingSettingsSchema } }, (req) =>
    scheduling.updateSettings(req.body),
  );
}
