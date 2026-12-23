import {
  DesignCreateSchema,
  DesignListQuerySchema,
  DesignSolveSchema,
  DesignUpdateSchema,
} from '@openglazier/contracts';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../../../shared/http/auth-hook.js';
import type { DesignService } from '../application/save-design.js';

const params = z.object({ id: z.uuid() });

const download = (reply: FastifyReply, mime: string) =>
  reply
    .type(mime)
    .header('x-content-type-options', 'nosniff')
    .header('cache-control', 'private, no-cache');

/** docs/contracts/design.md v1. Solving and drawing run in the CpuPool, never here. */
export function designRoutes(app: FastifyInstance, { designs }: { designs: DesignService }): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const actor = (req: Parameters<typeof requireSession>[0]) => requireSession(req).userId;

  r.post('/api/designs', { schema: { body: DesignCreateSchema } }, async (req, reply) =>
    reply.status(201).send(await designs.create(req.body, actor(req))),
  );
  r.get('/api/designs', { schema: { querystring: DesignListQuerySchema } }, (req) =>
    designs.list(req.query.templates === 'true'),
  );
  r.get('/api/designs/:id', { schema: { params } }, (req) => designs.get(req.params.id));
  r.put('/api/designs/:id', { schema: { params, body: DesignUpdateSchema } }, (req) =>
    designs.update(req.params.id, req.body, actor(req)),
  );
  r.post('/api/designs/:id/solve', { schema: { params, body: DesignSolveSchema } }, (req) =>
    designs.solve(req.params.id, req.body.clientHash, actor(req)),
  );
  r.get(
    '/api/designs/:id/drawing.svg',
    { schema: { params, querystring: z.object({ panel: z.string().optional() }) } },
    async (req, reply) =>
      download(reply, 'image/svg+xml')
        // Opened directly, the SVG is a document: no script, only its own <style>.
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
        .send(await designs.svg(req.params.id, req.query.panel)),
  );
  r.get('/api/designs/:id/drawing.dxf', { schema: { params } }, async (req, reply) =>
    download(reply, 'application/dxf')
      .header('content-disposition', `attachment; filename="design-${req.params.id}.dxf"`)
      .send(await designs.dxf(req.params.id)),
  );
}
