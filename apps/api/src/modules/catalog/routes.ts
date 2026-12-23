import multipart from '@fastify/multipart';
import {
  CutoutDefInputSchema,
  GlassProductInputSchema,
  HardwareItemInputSchema,
  HardwareStyleInputSchema,
  ImportProfileInputSchema,
  ItemCategoryInputSchema,
  LOGO_MAX_BYTES,
  SupplierInputSchema,
  TaxCodeInputSchema,
  updateOf,
} from '@openglazier/contracts';
import { ImportProfileRules } from '@openglazier/pricing';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../config.js';
import { fieldError } from '../../shared/errors.js';
import { actorOf } from '../../shared/http/auth-hook.js';
import { sniffImage } from '../../shared/media/sniff.js';
import type { CatalogService, Resource } from './service.js';

export const IdParams = z.object({ id: z.uuid() });

/** The contract's input, plus the stored profile checked against the pricing schema. */
const ImportProfileBody = ImportProfileInputSchema.extend({ profile: ImportProfileRules });

export function crudRoutes<S extends z.ZodObject>(
  app: FastifyInstance,
  path: string,
  input: S,
  svc: Resource<z.output<S>, unknown>,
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
  r.delete(`${path}/:id`, { schema: { params: IdParams } }, async (req, reply) => {
    await svc.remove(req.params.id);
    return reply.code(204).send();
  });
}

export async function catalogRoutes(
  app: FastifyInstance,
  { catalog, config }: { catalog: CatalogService; config: Config },
): Promise<void> {
  await app.register(multipart, { limits: { fileSize: LOGO_MAX_BYTES, files: 1 } });
  crudRoutes(app, '/api/catalog/suppliers', SupplierInputSchema, catalog.suppliers);
  crudRoutes(app, '/api/catalog/glass-products', GlassProductInputSchema, catalog.glassProducts);
  crudRoutes(app, '/api/catalog/hardware', HardwareItemInputSchema, catalog.hardware);
  crudRoutes(app, '/api/catalog/cutouts', CutoutDefInputSchema, catalog.cutouts);
  crudRoutes(app, '/api/catalog/styles', HardwareStyleInputSchema, catalog.styles);
  crudRoutes(app, '/api/catalog/import-profiles', ImportProfileBody, catalog.importProfiles);
  crudRoutes(app, '/api/settings/tax-codes', TaxCodeInputSchema, catalog.taxCodes);
  crudRoutes(app, '/api/catalog/item-categories', ItemCategoryInputSchema, catalog.itemCategories);

  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/api/catalog/price-books',
    { schema: { querystring: z.object({ supplierId: z.uuid().optional() }) } },
    (req) => catalog.priceBooks(req.query.supplierId),
  );
  r.put('/api/catalog/item-categories/:id/image', { schema: { params: IdParams } }, async (req) => {
    const file = await req.file();
    if (file === undefined) throw fieldError('file', 'Choose a file');
    const bytes = await file.toBuffer(); // throws 413 past LOGO_MAX_BYTES
    const mime = sniffImage(bytes);
    if (mime === undefined) throw fieldError('file', 'Image must be a PNG or JPEG');
    return catalog.setItemCategoryImage(req.params.id, bytes, mime);
  });
  r.get('/api/catalog/price-books/:id', { schema: { params: IdParams } }, (req) =>
    catalog.priceBook(req.params.id),
  );
  r.post('/api/catalog/price-books/:id/retire', { schema: { params: IdParams } }, (req) =>
    catalog.retireBook(req.params.id, actorOf(req, config)),
  );
  r.post('/api/catalog/price-books/:id/restore', { schema: { params: IdParams } }, (req) =>
    catalog.restoreBook(req.params.id, actorOf(req, config)),
  );
}
