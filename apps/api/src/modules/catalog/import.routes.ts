import multipart from '@fastify/multipart';
import { CommitImportInputSchema, SHEET_MAX_BYTES } from '@openglazier/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Config } from '../../config.js';
import { fieldError } from '../../shared/errors.js';
import { actorOf } from '../../shared/http/auth-hook.js';
import type { ImportService, Upload } from './import.service.js';
import { IdParams } from './routes.js';

/** Text fields and the one file of a multipart form, in any order. */
export async function readForm(req: FastifyRequest) {
  const fields = new Map<string, string>();
  let file: Upload | undefined;
  for await (const part of req.parts()) {
    if (part.type === 'file') file = { fileName: part.filename, bytes: await part.toBuffer() };
    else if (typeof part.value === 'string') fields.set(part.fieldname, part.value);
  }
  const need = (name: string) => {
    const v = fields.get(name);
    if (v === undefined || v === '') throw fieldError(name, 'Required');
    return v;
  };
  return {
    need,
    file: () => {
      if (file === undefined || file.bytes.byteLength === 0)
        throw fieldError('file', 'Choose a file');
      return file;
    },
  };
}

export async function importRoutes(
  app: FastifyInstance,
  { imports, config }: { imports: ImportService; config: Config },
): Promise<void> {
  // toBuffer() answers 413 past the cap, before the sheet reaches the CpuPool.
  await app.register(multipart, { limits: { fileSize: SHEET_MAX_BYTES, files: 1, fields: 4 } });
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post('/api/catalog/imports', async (req, reply) => {
    const form = await readForm(req);
    const { run, created } = await imports.upload(form.need('profileId'), form.file());
    return reply.code(created ? 201 : 200).send(run);
  });
  r.get('/api/catalog/imports', () => imports.history());
  r.post(
    '/api/catalog/imports/:id/commit',
    { schema: { params: IdParams, body: CommitImportInputSchema.nullish() } },
    async (req, reply) => {
      const from = req.body?.effectiveFrom;
      const { result, created } = await imports.commit(
        req.params.id,
        actorOf(req, config),
        from === undefined ? undefined : new Date(`${from}T00:00:00Z`),
      );
      return reply.code(created ? 201 : 200).send(result);
    },
  );
  r.post(
    '/api/catalog/imports/:id/discard',
    { schema: { params: IdParams } },
    async (req, reply) => {
      await imports.discard(req.params.id);
      return reply.code(204).send();
    },
  );
  r.post('/api/catalog/import-profiles/check', async (req) => {
    const form = await readForm(req);
    return imports.check(form.need('profile'), form.file());
  });
}
