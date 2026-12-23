import {
  ContactInputSchema,
  CustomerInputSchema,
  SiteInputSchema,
  updateOf,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Children, CrmService } from './service.js';

export const IdParams = z.object({ id: z.uuid() });

export function crmRoutes(app: FastifyInstance, { crm }: { crm: CrmService }): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const params = IdParams;

  r.get(
    '/api/customers',
    { schema: { querystring: z.object({ q: z.string().max(200).optional() }) } },
    (req) => crm.customers.list(req.query.q),
  );
  r.post('/api/customers', { schema: { body: CustomerInputSchema } }, async (req, reply) =>
    reply.code(201).send(await crm.customers.create(req.body)),
  );
  r.get('/api/customers/:id', { schema: { params } }, (req) => crm.customers.get(req.params.id));
  r.put(
    '/api/customers/:id',
    { schema: { params, body: updateOf(CustomerInputSchema) } },
    (req) => {
      const { version, ...input } = req.body;
      return crm.customers.update(req.params.id, version, input);
    },
  );
  r.delete('/api/customers/:id', { schema: { params } }, async (req, reply) => {
    await crm.customers.remove(req.params.id);
    return reply.code(204).send();
  });

  childRoutes(app, 'contacts', ContactInputSchema, crm.contacts);
  childRoutes(app, 'sites', SiteInputSchema, crm.sites);
}

/** `POST /customers/:id/<path>`, `PUT` and `DELETE /<path>/:id`. */
function childRoutes<S extends z.ZodObject>(
  app: FastifyInstance,
  path: string,
  input: S,
  svc: Children<z.output<S>, unknown>,
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const params = IdParams;
  r.post(`/api/customers/:id/${path}`, { schema: { params, body: input } }, async (req, reply) =>
    reply.code(201).send(await svc.create(req.params.id, req.body as z.output<S>)),
  );
  r.put(`/api/${path}/:id`, { schema: { params, body: updateOf(input) } }, (req) => {
    const { version, ...data } = req.body as z.output<S> & { version: number };
    return svc.update(req.params.id, version, data as z.output<S>);
  });
  r.delete(`/api/${path}/:id`, { schema: { params } }, async (req, reply) => {
    await svc.remove(req.params.id);
    return reply.code(204).send();
  });
}
