import { SetupRequestSchema } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Config } from '../../config.js';
import { clientOf, setSessionCookies } from '../../shared/http/auth-hook.js';
import type { SetupService } from './setup.service.js';

export function setupRoutes(
  app: FastifyInstance,
  { setup, config }: { setup: SetupService; config: Config },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/api/setup/status', () => setup.status());
  r.post('/api/setup', { schema: { body: SetupRequestSchema } }, async (req, reply) => {
    const client = clientOf(req, config);
    const { email, ...session } = await setup.complete(req.body, client);
    setSessionCookies(reply, session, client.https);
    return reply.code(201).send({ email });
  });
}
