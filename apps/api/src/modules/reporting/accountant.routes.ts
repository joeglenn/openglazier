import { AccountantFileParamsSchema, AccountantQuerySchema } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { sendPdf } from '../sales/index.js';
import type { AccountantService } from './accountant.js';

/** docs/contracts/accountant.md v1. */
export function accountantRoutes(
  app: FastifyInstance,
  { accountant }: { accountant: AccountantService },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/api/accountant-export', { schema: { querystring: AccountantQuerySchema } }, (req) =>
    accountant.get(req.query),
  );
  r.get(
    '/api/accountant-export.pdf',
    { schema: { querystring: AccountantQuerySchema } },
    async (req, reply) => {
      const { bytes, filename } = await accountant.pdf(req.query);
      return sendPdf(reply, bytes, filename);
    },
  );
  r.get(
    '/api/accountant-export/:file',
    { schema: { params: AccountantFileParamsSchema, querystring: AccountantQuerySchema } },
    async (req, reply) => {
      const { text, filename } = await accountant.csv(req.query, req.params.file);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${filename}"`)
        .header('cache-control', 'private, no-store')
        .header('x-content-type-options', 'nosniff')
        .send(text);
    },
  );
}
