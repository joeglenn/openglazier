import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../../config.js';
import { originOf, sendPdf } from '../../sales/index.js';
import type { InvoicePortal } from '../application/portal.js';

// Plain strings: a pattern here would make a malformed token a 400 instead of the same 404.
const params = z.object({ token: z.string() });
const receiptParams = z.object({ token: z.string(), paymentId: z.string() });
const reads = { rateLimit: { max: 60, timeWindow: '1 minute' } };
// Writes and PDFs (a Chromium render each) get the tight limit.
const writes = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/** docs/contracts/billing.md v1, public routes: keyed by the invoice link's token, limited per client IP. */
export function invoicePortalRoutes(
  app: FastifyInstance,
  { portal, config }: { portal: InvoicePortal; config: Config },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/api/customer-invoices/:token', { config: reads, schema: { params } }, (req) =>
    portal.view(req.params.token),
  );
  r.get(
    '/api/customer-invoices/:token/pdf',
    { config: writes, schema: { params } },
    async (req, reply) => {
      const { bytes, filename } = await portal.pdf(req.params.token, originOf(req, config));
      return sendPdf(reply, bytes, filename);
    },
  );
  r.get(
    '/api/customer-invoices/:token/receipts/:paymentId/pdf',
    { config: writes, schema: { params: receiptParams } },
    async (req, reply) => {
      const { bytes, filename } = await portal.receipt(req.params.token, req.params.paymentId);
      return sendPdf(reply, bytes, filename);
    },
  );
}
