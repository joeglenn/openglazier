import {
  LoginRequestSchema,
  PasswordChangeSchema,
  TotpConfirmSchema,
  TotpDisableSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Config } from '../../config.js';
import {
  SESSION_COOKIE,
  clearSessionCookies,
  clientOf,
  readCookie,
  requireSession,
  setSessionCookies,
} from '../../shared/http/auth-hook.js';
import type { AuthService } from './auth.service.js';
import type { SessionStore } from './sessions.js';

export function authRoutes(
  app: FastifyInstance,
  deps: { auth: AuthService; sessions: SessionStore; config: Config },
): void {
  const { auth, sessions, config } = deps;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post('/api/auth/login', { schema: { body: LoginRequestSchema } }, async (req, reply) => {
    const client = clientOf(req, config);
    const { email, ...session } = await auth.login(
      req.body,
      client,
      readCookie(req, SESSION_COOKIE),
    );
    setSessionCookies(reply, session, client.https);
    return { email };
  });

  r.post('/api/auth/logout', async (req, reply) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token !== undefined) await sessions.destroy(token);
    clearSessionCookies(reply);
    return reply.code(204).send();
  });

  r.get('/api/auth/me', (req) => auth.me(requireSession(req).userId));

  r.post('/api/auth/password', { schema: { body: PasswordChangeSchema } }, async (req, reply) => {
    const client = clientOf(req, config);
    const session = await auth.changePassword(requireSession(req).userId, req.body, client);
    setSessionCookies(reply, session, client.https);
    return reply.code(204).send();
  });

  r.post('/api/auth/totp/enroll', (req) => auth.enrollTotp(requireSession(req).userId));

  r.post('/api/auth/totp/confirm', { schema: { body: TotpConfirmSchema } }, async (req, reply) => {
    await auth.confirmTotp(requireSession(req).userId, req.body.code, clientOf(req, config).ip);
    return reply.code(204).send();
  });

  r.post('/api/auth/totp/disable', { schema: { body: TotpDisableSchema } }, async (req, reply) => {
    await auth.disableTotp(requireSession(req).userId, req.body.password, clientOf(req, config).ip);
    return reply.code(204).send();
  });
}
