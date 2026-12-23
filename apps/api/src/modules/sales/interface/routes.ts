import { JobInputSchema, JobItemInputSchema, updateOf } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../../../shared/http/auth-hook.js';
import type { JobService } from '../application/jobs.js';

const params = z.object({ id: z.uuid() });

/** docs/contracts/sales.md v1: the owner's routes. */
export function salesRoutes(app: FastifyInstance, { jobs }: { jobs: JobService }): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/api/jobs',
    {
      schema: {
        querystring: z.object({ q: z.string().optional(), customerId: z.uuid().optional() }),
      },
    },
    (req) => jobs.list(req.query),
  );
  r.post('/api/jobs', { schema: { body: JobInputSchema } }, async (req, reply) =>
    reply.code(201).send(await jobs.create(req.body, requireSession(req).userId)),
  );
  r.get('/api/jobs/:id', { schema: { params } }, (req) => jobs.get(req.params.id));
  r.put('/api/jobs/:id', { schema: { params, body: updateOf(JobInputSchema) } }, (req) => {
    const { version, ...input } = req.body;
    return jobs.update(req.params.id, version, input);
  });

  r.post(
    '/api/jobs/:id/items',
    { schema: { params, body: JobItemInputSchema } },
    async (req, reply) => reply.code(201).send(await jobs.addItem(req.params.id, req.body)),
  );
  r.put('/api/job-items/:id', { schema: { params, body: updateOf(JobItemInputSchema) } }, (req) => {
    const { version, ...input } = req.body;
    return jobs.updateItem(req.params.id, version, input);
  });
  r.delete('/api/job-items/:id', { schema: { params } }, async (req, reply) => {
    await jobs.removeItem(req.params.id);
    return reply.code(204).send();
  });
}
