import {
  PortalAcceptSchema,
  PortalDeclineSchema,
  PortalQuestionSchema,
} from '@openglazier/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../../config.js';
import type { SessionStore } from '../../account/sessions.js';
import { SESSION_COOKIE, clientOf, readCookie } from '../../../shared/http/auth-hook.js';
import type { PortalService } from '../application/portal.js';
import { originOf, sendPdf } from './routes.js';

// A plain string: a pattern here would make a malformed token a 400 instead of the same 404.
const params = z.object({ token: z.string() });
const reads = { rateLimit: { max: 60, timeWindow: '1 minute' } };
// Writes and PDFs (a Chromium render each) get the tight limit.
const writes = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/** docs/contracts/sales.md v1, portal: public, keyed by the link's token, limited per client IP. */
export function portalRoutes(
  app: FastifyInstance,
  deps: {
    portal: PortalService;
    sessions: SessionStore;
    config: Config;
    clock: () => Date;
  },
): void {
  const { portal, config } = deps;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const isOwner = async (req: FastifyRequest) => {
    const token = readCookie(req, SESSION_COOKIE);
    return token !== undefined && (await deps.sessions.read(token, deps.clock())) !== null;
  };

  r.get('/api/portal/:token', { config: reads, schema: { params } }, async (req) =>
    portal.view(req.params.token, await isOwner(req)),
  );
  r.get('/api/portal/:token/pdf', { config: writes, schema: { params } }, async (req, reply) => {
    const { bytes, filename } = await portal.pdf(req.params.token, originOf(req, config));
    return sendPdf(reply, bytes, filename);
  });
  r.post(
    '/api/portal/:token/accept',
    { config: writes, schema: { params, body: PortalAcceptSchema } },
    (req) => portal.accept(req.params.token, req.body, clientOf(req, config)),
  );
  r.post(
    '/api/portal/:token/decline',
    { config: writes, schema: { params, body: PortalDeclineSchema } },
    (req) => portal.decline(req.params.token, req.body, clientOf(req, config)),
  );
  r.post(
    '/api/portal/:token/question',
    { config: writes, schema: { params, body: PortalQuestionSchema } },
    async (req, reply) => {
      await portal.question(req.params.token, req.body);
      return reply.code(204).send();
    },
  );
}
