import {
  PoLineWriteSchema,
  PoStatusSchema,
  PurchaseOrderCreateSchema,
  PurchaseOrderUpdateSchema,
  SelfCheckWriteSchema,
  VersionSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../../../shared/http/auth-hook.js';
import type { PurchaseOrderService } from '../application/purchase-orders.js';

const params = z.object({ id: z.uuid() });
const versionQuery = z.object({ version: z.coerce.number().int().nonnegative() });

/** docs/contracts/procurement.md v1. */
export function procurementRoutes(
  app: FastifyInstance,
  { pos }: { pos: PurchaseOrderService },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/api/purchase-orders',
    {
      schema: {
        querystring: z.object({
          status: PoStatusSchema.optional(),
          supplierId: z.uuid().optional(),
          jobId: z.uuid().optional(),
          overdue: z.literal('true').optional(),
        }),
      },
    },
    (req) => pos.list({ ...req.query, overdue: req.query.overdue === 'true' }),
  );
  r.post(
    '/api/jobs/:id/purchase-orders',
    { schema: { params, body: PurchaseOrderCreateSchema } },
    async (req, reply) =>
      reply
        .code(201)
        .send(await pos.createFromJob(req.params.id, req.body, requireSession(req).userId)),
  );
  r.post(
    '/api/purchase-orders',
    { schema: { body: PurchaseOrderCreateSchema.pick({ supplierId: true }) } },
    async (req, reply) =>
      reply.code(201).send(await pos.createEmpty(req.body.supplierId, requireSession(req).userId)),
  );
  r.get('/api/purchase-orders/:id', { schema: { params } }, (req) => pos.get(req.params.id));
  r.put(
    '/api/purchase-orders/:id',
    { schema: { params, body: PurchaseOrderUpdateSchema } },
    (req) => pos.update(req.params.id, req.body),
  );
  r.post(
    '/api/purchase-orders/:id/lines',
    { schema: { params, body: PoLineWriteSchema } },
    async (req, reply) => reply.code(201).send(await pos.addLine(req.params.id, req.body)),
  );
  r.put('/api/po-lines/:id', { schema: { params, body: PoLineWriteSchema } }, (req) =>
    pos.updateLine(req.params.id, req.body),
  );
  r.delete('/api/po-lines/:id', { schema: { params, querystring: versionQuery } }, (req) =>
    pos.removeLine(req.params.id, req.query.version),
  );
  r.post('/api/po-lines/:id/refresh', { schema: { params, body: VersionSchema } }, (req) =>
    pos.refreshLine(req.params.id, req.body.version),
  );
  r.put(
    '/api/purchase-orders/:id/self-check',
    { schema: { params, body: SelfCheckWriteSchema } },
    (req) => pos.setSelfCheck(req.params.id, req.body),
  );
}
