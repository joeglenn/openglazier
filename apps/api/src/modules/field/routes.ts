import { FieldVisitsQuerySchema, PairSchema } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../config.js';
import {
  CSRF_COOKIE,
  FIELD_COOKIE,
  clientOf,
  requirePrincipal,
} from '../../shared/http/auth-hook.js';
import { DEVICE_COOKIE_MAX_AGE, type DeviceService } from './devices.js';
import type { FieldService } from './service.js';

const params = z.object({ id: z.uuid() });
// The login route's limit for a public credential route (field.md, pairing).
const pairLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/** docs/contracts/field.md v1: the field app's routes under /api/field/. */
export function fieldRoutes(
  app: FastifyInstance,
  deps: { devices: DeviceService; field: FieldService; config: Config },
): void {
  const { devices, field, config } = deps;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/api/field/pair',
    { config: pairLimit, schema: { body: PairSchema } },
    async (req, reply) => {
      const client = clientOf(req, config);
      const { token, csrf, crewMemberName } = await devices.pair(req.body.token, client);
      const tail = `Max-Age=${String(DEVICE_COOKIE_MAX_AGE)}${client.https ? '; Secure' : ''}`;
      reply.header('set-cookie', [
        `${FIELD_COOKIE}=${token}; HttpOnly; Path=/api/field; SameSite=Strict; ${tail}`,
        `${CSRF_COOKIE}=${csrf}; Path=/; SameSite=Lax; ${tail}`,
      ]);
      return { crewMemberName };
    },
  );

  r.get('/api/field/me', (req) => field.me(requirePrincipal(req)));
  r.get('/api/field/visits', { schema: { querystring: FieldVisitsQuerySchema } }, (req) =>
    field.visits(requirePrincipal(req), req.query.date),
  );
  r.get('/api/field/visits/:id', { schema: { params } }, (req) =>
    field.visit(requirePrincipal(req), req.params.id),
  );
}
