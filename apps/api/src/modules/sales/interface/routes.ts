import {
  CustomStatusInputSchema,
  JobAutoStatusSchema,
  JobInputSchema,
  JobItemInputSchema,
  LineCreateSchema,
  LineUpdateSchema,
  OptionWriteSchema,
  QuoteFlagSchema,
  QuoteHeaderUpdateSchema,
  QuoteLoseSchema,
  QuoteStatusSchema,
  QuotingSettingsSchema,
  TaskInputSchema,
  WorkOrderInputSchema,
  updateOf,
  VersionSchema,
} from '@openglazier/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../../config.js';
import { actorOf, clientOf, requireSession } from '../../../shared/http/auth-hook.js';
import { crudRoutes } from '../../catalog/routes.js';
import type { JobService } from '../application/jobs.js';
import type { QuoteService } from '../application/quotes.js';
import type { StatusService } from '../application/statuses.js';
import type { TaskService } from '../application/tasks.js';
import type { WorkOrderService } from '../application/work-orders.js';

const params = z.object({ id: z.uuid() });
const versionQuery = z.object({ version: z.coerce.number().int().nonnegative() });
const revParams = z.object({ id: z.uuid(), revNo: z.coerce.number().int().positive() });

/** The owner's own origin, for portal links before a public domain is set. */
export const originOf = (req: FastifyRequest, config: Config): string =>
  `${clientOf(req, config).https ? 'https' : 'http'}://${req.headers.host ?? 'localhost'}`;

/** docs/contracts/sales.md v1: the owner's routes. */
export function salesRoutes(
  app: FastifyInstance,
  {
    jobs,
    quotes,
    statuses,
    tasks,
    workOrders,
    config,
  }: {
    jobs: JobService;
    quotes: QuoteService;
    statuses: StatusService;
    tasks: TaskService;
    workOrders: WorkOrderService;
    config: Config;
  },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/api/jobs',
    {
      schema: {
        querystring: z.object({
          q: z.string().optional(),
          customerId: z.uuid().optional(),
          status: JobAutoStatusSchema.optional(),
        }),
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

  crudRoutes(app, '/api/custom-statuses', CustomStatusInputSchema, statuses);

  r.get('/api/jobs/:id/tasks', { schema: { params } }, (req) => tasks.list(req.params.id));
  r.post('/api/jobs/:id/tasks', { schema: { params, body: TaskInputSchema } }, async (req, reply) =>
    reply.code(201).send(await tasks.create(req.params.id, req.body, requireSession(req).userId)),
  );
  r.put('/api/tasks/:id', { schema: { params, body: updateOf(TaskInputSchema) } }, (req) => {
    const { version, ...input } = req.body;
    return tasks.update(req.params.id, version, input);
  });
  r.post('/api/tasks/:id/complete', { schema: { params, body: VersionSchema } }, (req) =>
    tasks.complete(req.params.id, req.body.version),
  );
  r.post('/api/tasks/:id/reopen', { schema: { params, body: VersionSchema } }, (req) =>
    tasks.reopen(req.params.id, req.body.version),
  );
  r.delete(
    '/api/tasks/:id',
    { schema: { params, querystring: versionQuery } },
    async (req, reply) => {
      await tasks.remove(req.params.id, req.query.version);
      return reply.code(204).send();
    },
  );
  r.get(
    '/api/tasks',
    { schema: { querystring: z.object({ due: z.enum(['today', 'overdue']) }) } },
    (req) => tasks.due(req.query.due),
  );

  r.post(
    '/api/jobs/:id/work-orders',
    { schema: { params, body: WorkOrderInputSchema } },
    async (req, reply) =>
      reply
        .code(201)
        .send(await workOrders.create(req.params.id, req.body, requireSession(req).userId)),
  );
  r.get('/api/work-orders/:id', { schema: { params } }, (req) => workOrders.get(req.params.id));
  r.put(
    '/api/work-orders/:id',
    { schema: { params, body: updateOf(WorkOrderInputSchema) } },
    (req) => {
      const { version, ...input } = req.body;
      return workOrders.update(req.params.id, version, input);
    },
  );
  for (const ev of ['issue', 'complete', 'cancel'] as const) {
    r.post(`/api/work-orders/:id/${ev}`, { schema: { params, body: VersionSchema } }, (req) =>
      workOrders.move(req.params.id, req.body.version, ev, actorOf(req, config)),
    );
  }
  r.get('/api/work-orders/:id/pdf', { schema: { params } }, async (req, reply) => {
    const { bytes, filename } = await workOrders.pdf(req.params.id);
    return sendPdf(reply, bytes, filename);
  });
  // Served here, not by design: the sheet prints the job the design is on.
  r.get('/api/designs/:id/install-sheet.pdf', { schema: { params } }, async (req, reply) => {
    const { bytes, filename } = await workOrders.installSheet(req.params.id);
    return sendPdf(reply, bytes, filename);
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

  // Quote drafts
  r.post('/api/jobs/:id/quotes', { schema: { params } }, async (req, reply) =>
    reply.code(201).send(await quotes.create(req.params.id, requireSession(req).userId)),
  );
  r.get(
    '/api/quotes',
    {
      schema: {
        querystring: z.object({
          status: QuoteStatusSchema.optional(),
          flag: QuoteFlagSchema.optional(),
        }),
      },
    },
    (req) => quotes.list(req.query),
  );
  r.get('/api/quotes/:id', { schema: { params } }, (req) => quotes.get(req.params.id));
  r.put('/api/quotes/:id/revision', { schema: { params, body: QuoteHeaderUpdateSchema } }, (req) =>
    quotes.updateHeader(req.params.id, req.body),
  );
  r.post(
    '/api/quotes/:id/options',
    { schema: { params, body: OptionWriteSchema } },
    async (req, reply) => reply.code(201).send(await quotes.addOption(req.params.id, req.body)),
  );
  r.put('/api/quote-options/:id', { schema: { params, body: OptionWriteSchema } }, (req) =>
    quotes.renameOption(req.params.id, req.body),
  );
  r.delete('/api/quote-options/:id', { schema: { params, querystring: versionQuery } }, (req) =>
    quotes.removeOption(req.params.id, req.query.version),
  );
  r.post(
    '/api/quote-options/:id/lines',
    { schema: { params, body: LineCreateSchema } },
    async (req, reply) => reply.code(201).send(await quotes.addLine(req.params.id, req.body)),
  );
  r.put('/api/quote-lines/:id', { schema: { params, body: LineUpdateSchema } }, (req) =>
    quotes.updateLine(req.params.id, req.body),
  );
  r.delete('/api/quote-lines/:id', { schema: { params, querystring: versionQuery } }, (req) =>
    quotes.removeLine(req.params.id, req.query.version),
  );

  r.get('/api/settings/quoting', () => quotes.settings());
  r.put('/api/settings/quoting', { schema: { body: QuotingSettingsSchema } }, (req) =>
    quotes.updateSettings(req.body, actorOf(req, config)),
  );

  // Send and after
  r.post('/api/quotes/:id/send', { schema: { params, body: VersionSchema } }, (req) =>
    quotes.send(req.params.id, req.body.version, actorOf(req, config), originOf(req, config)),
  );
  r.post('/api/quotes/:id/revise', { schema: { params, body: VersionSchema } }, (req) =>
    quotes.revise(req.params.id, req.body.version, actorOf(req, config)),
  );
  r.post('/api/quotes/:id/duplicate', { schema: { params } }, async (req, reply) =>
    reply.code(201).send(await quotes.duplicate(req.params.id, requireSession(req).userId)),
  );
  r.post('/api/quotes/:id/lose', { schema: { params, body: QuoteLoseSchema } }, (req) =>
    quotes.lose(req.params.id, req.body, actorOf(req, config)),
  );
  r.post('/api/quotes/:id/cancel', { schema: { params, body: VersionSchema } }, (req) =>
    quotes.cancel(req.params.id, req.body.version, actorOf(req, config)),
  );
  r.post('/api/quotes/:id/links', { schema: { params } }, async (req, reply) =>
    reply.code(201).send(await quotes.link(req.params.id, originOf(req, config))),
  );
  r.post('/api/quotes/:id/links/revoke', { schema: { params } }, async (req, reply) => {
    await quotes.revokeLinks(req.params.id);
    return reply.code(204).send();
  });
  r.get('/api/quotes/:id/revisions/:revNo', { schema: { params: revParams } }, (req) =>
    quotes.revision(req.params.id, req.params.revNo),
  );
  r.get(
    '/api/quotes/:id/pdf',
    {
      schema: {
        params,
        querystring: z.object({ rev: z.coerce.number().int().positive().optional() }),
      },
    },
    async (req, reply) => {
      const { bytes, filename } = await quotes.pdf(
        req.params.id,
        req.query.rev,
        originOf(req, config),
      );
      return sendPdf(reply, bytes, filename);
    },
  );
}

/** A quote PDF for the browser's viewer: never cached, since each one carries a fresh link. */
export const sendPdf = (reply: FastifyReply, bytes: Uint8Array, filename: string) =>
  reply
    .type('application/pdf')
    .header('content-disposition', `inline; filename="${filename}"`)
    .header('cache-control', 'private, no-store')
    .header('x-content-type-options', 'nosniff')
    .send(Buffer.from(bytes));
