import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { normaliseDomain } from './modules/account/domain-name.js';
import type { SettingsService } from './modules/account/settings.service.js';
import type { PdfRenderer } from './shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from './shared/storage/object-storage.js';

const PROBE = new TextEncoder().encode('openglazier readiness probe');

const check = (probe: () => Promise<unknown>): Promise<'ok' | 'error'> =>
  probe().then(
    () => 'ok' as const,
    () => 'error' as const,
  );

export function healthRoutes(
  app: FastifyInstance,
  deps: {
    settings: SettingsService;
    storage: ObjectStorage;
    prisma: PrismaClient;
    pdf: PdfRenderer;
  },
): void {
  const { settings, storage, prisma, pdf } = deps;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/healthz', () => ({ status: 'ok' }));

  r.get('/readyz', async (_req, reply) => {
    const ready = {
      db: await check(() => prisma.$queryRaw`SELECT 1`),
      storage: await check(async () =>
        storage.delete((await storage.put(PROBE, 'text/plain')).key),
      ),
      pdf: await check(() => pdf.ping()),
    };
    const ok = Object.values(ready).every((v) => v === 'ok');
    return reply.code(ok ? 200 : 503).send(ready);
  });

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
}
