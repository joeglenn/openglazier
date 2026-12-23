import {
  CutoutDefInputSchema,
  GlassProductInputSchema,
  HardwareItemInputSchema,
  HardwareStyleInputSchema,
  ImportProfileInputSchema,
  SupplierInputSchema,
  TaxCodeInputSchema,
  updateOf,
} from '@openglazier/contracts';
import { ImportProfileRules } from '@openglazier/pricing';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { CatalogService, Resource } from './service.js';

export const IdParams = z.object({ id: z.uuid() });

/** The contract's input, plus the stored profile checked against the pricing schema. */
const ImportProfileBody = ImportProfileInputSchema.extend({ profile: ImportProfileRules });

function crudRoutes<S extends z.ZodObject>(
  app: FastifyInstance,
  path: string,
  input: S,
  svc: Resource<z.output<S>, unknown>,
  { deletable = true } = {},
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(path, () => svc.list());
  r.post(path, { schema: { body: input } }, async (req, reply) =>
    reply.code(201).send(await svc.create(req.body as z.output<S>)),
  );
  r.put(`${path}/:id`, { schema: { params: IdParams, body: updateOf(input) } }, (req) => {
    const { version, ...data } = req.body as z.output<S> & { version: number };
    return svc.update(req.params.id, version, data as z.output<S>);
  });
  if (deletable) {
    r.delete(`${path}/:id`, { schema: { params: IdParams } }, async (req, reply) => {
      await svc.remove(req.params.id);
      return reply.code(204).send();
    });
  }
}

export function catalogRoutes(
  app: FastifyInstance,
  { catalog }: { catalog: CatalogService },
): void {
  crudRoutes(app, '/api/catalog/suppliers', SupplierInputSchema, catalog.suppliers);
  crudRoutes(app, '/api/catalog/glass-products', GlassProductInputSchema, catalog.glassProducts);
  crudRoutes(app, '/api/catalog/hardware', HardwareItemInputSchema, catalog.hardware);
  crudRoutes(app, '/api/catalog/cutouts', CutoutDefInputSchema, catalog.cutouts);
  crudRoutes(app, '/api/catalog/styles', HardwareStyleInputSchema, catalog.styles);
  crudRoutes(app, '/api/catalog/import-profiles', ImportProfileBody, catalog.importProfiles);
  crudRoutes(app, '/api/settings/tax-codes', TaxCodeInputSchema, catalog.taxCodes, {
    deletable: false,
  });

  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/api/catalog/price-books',
    { schema: { querystring: z.object({ supplierId: z.uuid().optional() }) } },
    (req) => catalog.priceBooks(req.query.supplierId),
  );
  r.get('/api/catalog/price-books/:id', { schema: { params: IdParams } }, (req) =>
    catalog.priceBook(req.params.id),
  );
}
