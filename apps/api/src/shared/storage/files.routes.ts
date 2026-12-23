import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { NotFoundError } from '../errors.js';
import type { ObjectStorage } from './object-storage.js';

export function filesRoutes(app: FastifyInstance, { storage }: { storage: ObjectStorage }): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  /** Signed links only (`ObjectStorage.signedUrl`); a bad or expired signature is a plain 404. */
  r.get(
    '/api/files/:key',
    {
      schema: {
        params: z.object({ key: z.string() }),
        querystring: z.object({ exp: z.coerce.number(), sig: z.string() }),
      },
    },
    async (req, reply) => {
      const { key } = req.params;
      const meta = storage.verify(key, req.query.exp, req.query.sig)
        ? await storage.head(key)
        : null;
      if (meta === null) throw new NotFoundError('File', key);
      // Opened directly, an upload is never a page of ours: no script, no same-origin access.
      // Not on PDFs: Chrome refuses to show a sandboxed PDF, and its viewer runs no page script.
      if (meta.mime !== 'application/pdf') {
        reply.header('content-security-policy', "default-src 'none'; sandbox");
      }
      return reply
        .type(meta.mime)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, max-age=3600')
        .send(await storage.get(key));
    },
  );
}
