import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { normaliseDomain } from './modules/account/domain-name.js';
import type { SettingsService } from './modules/account/settings.service.js';
import { NotFoundError } from './shared/errors.js';
import type { ObjectStorage } from './shared/storage/object-storage.js';

export function healthRoutes(
  app: FastifyInstance,
  { settings, storage }: { settings: SettingsService; storage: ObjectStorage },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/healthz', () => ({ status: 'ok' }));

  /** Caddy's on-demand TLS ask: a certificate only for the configured domain. Never proxied. */
  r.get(
    '/internal/tls-allowed',
    { schema: { querystring: z.object({ domain: z.string().default('') }) } },
    async (req, reply) => {
      const { domain } = await settings.instance();
      const asked = normaliseDomain(req.query.domain);
      return reply.code(asked !== null && asked === domain ? 200 : 403).send();
    },
  );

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
      return reply
        .type(meta.mime)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, max-age=3600')
        .send(await storage.get(key));
    },
  );
}
