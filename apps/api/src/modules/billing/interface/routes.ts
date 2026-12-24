import {
  BillingSettingsSchema,
  CreditNoteCreateSchema,
  InvoiceCreateSchema,
  InvoiceListQuerySchema,
  InvoiceUpdateSchema,
  AgingQuerySchema,
  IssueSchema,
  ManualPaymentSchema,
  RefundCreateSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../../config.js';
import { actorOf } from '../../../shared/http/auth-hook.js';
import { originOf, sendPdf } from '../../sales/index.js';
import type { PrismaClient } from '@prisma/client';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { companyToday } from '../../../shared/today.js';
import { aging } from '../application/aging.js';
import type { InvoiceService } from '../application/invoices.js';
import type { PaymentService } from '../application/payments.js';
import { receiptPdf } from '../application/portal.js';

const params = z.object({ id: z.uuid() });
const versionQuery = z.object({ version: z.coerce.number().int().nonnegative() });

/** docs/contracts/billing.md v1: the owner's routes. */
export function billingRoutes(
  app: FastifyInstance,
  {
    invoices,
    payments,
    prisma,
    storage,
    pdf,
    clock,
    config,
  }: {
    invoices: InvoiceService;
    payments: PaymentService;
    prisma: PrismaClient;
    storage: ObjectStorage;
    pdf: PdfRenderer;
    clock: () => Date;
    config: Config;
  },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get('/api/invoices', { schema: { querystring: InvoiceListQuerySchema } }, (req) =>
    invoices.list(req.query),
  );
  r.get('/api/jobs/:id/invoices', { schema: { params } }, (req) => invoices.forJob(req.params.id));
  r.post(
    '/api/jobs/:id/invoices',
    { schema: { params, body: InvoiceCreateSchema } },
    async (req, reply) => reply.code(201).send(await invoices.create(req.params.id, req.body)),
  );
  r.get('/api/invoices/:id', { schema: { params } }, (req) => invoices.get(req.params.id));
  r.put('/api/invoices/:id', { schema: { params, body: InvoiceUpdateSchema } }, (req) =>
    invoices.update(req.params.id, req.body),
  );
  r.delete(
    '/api/invoices/:id',
    { schema: { params, querystring: versionQuery } },
    async (req, reply) => {
      await invoices.remove(req.params.id, req.query.version);
      return reply.code(204).send();
    },
  );
  r.post('/api/invoices/:id/issue', { schema: { params, body: IssueSchema } }, (req) =>
    invoices.issue(req.params.id, req.body, originOf(req, config), actorOf(req, config)),
  );
  r.post(
    '/api/invoices/:id/credit-notes',
    { schema: { params, body: CreditNoteCreateSchema } },
    async (req, reply) => reply.code(201).send(await invoices.creditNote(req.params.id, req.body)),
  );
  r.post('/api/invoices/:id/link', { schema: { params } }, async (req, reply) =>
    reply.code(201).send(await invoices.link(req.params.id, originOf(req, config))),
  );
  r.get('/api/invoices/:id/pdf', { schema: { params } }, async (req, reply) => {
    const { bytes, filename } = await invoices.pdf(req.params.id, originOf(req, config));
    return sendPdf(reply, bytes, filename);
  });
  r.get('/api/settings/billing', () => invoices.settings.get());
  r.put('/api/settings/billing', { schema: { body: BillingSettingsSchema } }, (req) =>
    invoices.settings.put(req.body, actorOf(req, config)),
  );

  r.get('/api/invoices/:id/payments', { schema: { params } }, (req) =>
    payments.list(req.params.id),
  );
  r.post(
    '/api/invoices/:id/payments',
    { schema: { params, body: ManualPaymentSchema } },
    async (req, reply) => {
      const key = req.headers['idempotency-key'];
      const res = await payments.recordManual(
        req.params.id,
        req.body,
        typeof key === 'string' ? key : undefined,
        actorOf(req, config),
      );
      return reply.code(res.status).send(res.body);
    },
  );
  r.post(
    '/api/payments/:id/refunds',
    { schema: { params, body: RefundCreateSchema } },
    async (req, reply) =>
      reply.code(201).send(await payments.refund(req.params.id, req.body, actorOf(req, config))),
  );
  r.get('/api/payments/:id/receipt.pdf', { schema: { params } }, async (req, reply) => {
    const { bytes, filename } = await receiptPdf(prisma, storage, pdf, req.params.id);
    return sendPdf(reply, bytes, filename);
  });
  r.get('/api/aging', { schema: { querystring: AgingQuerySchema } }, async (req) =>
    aging(prisma, req.query.asOf ?? (await companyToday(prisma, clock()))),
  );
}
