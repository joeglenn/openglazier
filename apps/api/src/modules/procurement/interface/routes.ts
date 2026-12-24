import {
  PoLineWriteSchema,
  PoReceiveSchema,
  PoStatusSchema,
  PurchaseOrderCreateSchema,
  ReworkFaultSchema,
  ReworkInputSchema,
  PurchaseOrderUpdateSchema,
  SelfCheckWriteSchema,
  IDEMPOTENCY_HEADER,
  StockUseSchema,
  VersionSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../../config.js';
import { actorOf, requireSession } from '../../../shared/http/auth-hook.js';
import type { PurchaseOrderService } from '../application/purchase-orders.js';
import type { ReworkService } from '../application/reworks.js';
import type { StockService } from '../application/stock.js';

const params = z.object({ id: z.uuid() });
const versionQuery = z.object({ version: z.coerce.number().int().nonnegative() });

/** docs/contracts/procurement.md v1. */
export function procurementRoutes(
  app: FastifyInstance,
  {
    pos,
    reworks,
    stock,
    config,
  }: { pos: PurchaseOrderService; reworks: ReworkService; stock: StockService; config: Config },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/api/jobs/:id/stock-uses',
    { schema: { params, body: StockUseSchema } },
    async (req, reply) => {
      const key = req.headers[IDEMPOTENCY_HEADER];
      const res = await stock.use(
        req.params.id,
        req.body,
        typeof key === 'string' ? key : undefined,
      );
      return reply.code(res.status).send(res.body);
    },
  );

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

  r.post('/api/purchase-orders/:id/send', { schema: { params, body: VersionSchema } }, (req) =>
    pos.send(req.params.id, req.body.version, actorOf(req, config)),
  );
  r.post(
    '/api/purchase-orders/:id/acknowledge',
    { schema: { params, body: VersionSchema } },
    (req) => pos.acknowledge(req.params.id, req.body.version),
  );
  r.post('/api/purchase-orders/:id/receive', { schema: { params, body: PoReceiveSchema } }, (req) =>
    pos.receive(req.params.id, req.body, actorOf(req, config)),
  );
  r.post('/api/purchase-orders/:id/cancel', { schema: { params, body: VersionSchema } }, (req) =>
    pos.cancel(req.params.id, req.body.version, actorOf(req, config)),
  );
  r.get('/api/purchase-orders/:id/pdf', { schema: { params } }, async (req, reply) => {
    const { bytes, filename } = await pos.pdf(req.params.id);
    return reply
      .type('application/pdf')
      .header('content-disposition', `inline; filename="${filename}"`)
      .header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .send(Buffer.from(bytes));
  });
  r.get('/api/purchase-orders/:id/dxf', { schema: { params } }, async (req, reply) => {
    const { text, filename } = await pos.dxf(req.params.id);
    return reply
      .type('application/dxf')
      .header('content-disposition', `attachment; filename="${filename}"`)
      .header('cache-control', 'private, no-store')
      .send(text);
  });

  r.post(
    '/api/po-lines/:id/rework',
    { schema: { params, body: ReworkInputSchema } },
    async (req, reply) =>
      reply.code(201).send(await reworks.rework(req.params.id, req.body, actorOf(req, config))),
  );
  r.get(
    '/api/reworks',
    { schema: { querystring: z.object({ fault: ReworkFaultSchema.optional() }) } },
    (req) => reworks.list(req.query.fault),
  );
  r.get('/api/jobs/:id/costing', { schema: { params } }, (req) => reworks.costing(req.params.id));
}
