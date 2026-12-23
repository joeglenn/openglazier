import {
  BlockedTimeInputSchema,
  BlockedTimeUpdateSchema,
  CrewMemberInputSchema,
  CrewMemberUpdateSchema,
  SchedulingSettingsSchema,
  VisitListQuerySchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { SchedulingService } from './service.js';

const params = z.object({ id: z.uuid() });

/** docs/contracts/scheduling.md: the owner's routes. */
export function schedulingRoutes(
  app: FastifyInstance,
  { scheduling }: { scheduling: SchedulingService },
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

  r.get('/api/settings/scheduling', () => scheduling.settings());
  r.put('/api/settings/scheduling', { schema: { body: SchedulingSettingsSchema } }, (req) =>
    scheduling.updateSettings(req.body),
  );
}
