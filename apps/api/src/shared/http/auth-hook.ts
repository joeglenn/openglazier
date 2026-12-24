import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';
import type { Actor } from '../audit.js';
import { csrfFor, type Session, type SessionStore } from '../../modules/account/sessions.js';
import { ConflictError, ForbiddenError, UnauthorizedError } from '../errors.js';
import { clientIp, isPrivateClient, requestIsHttps } from './client-ip.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth hook on every non-public route. */
    session: Session | null;
    /** Who is asking on a field route: the owner's session or a crew device (ADR-013). */
    principal: Principal | null;
  }
}

export const FIELD_PREFIX = '/api/field/';
export const FIELD_COOKIE = 'og_field';

export interface CrewPrincipal {
  readonly kind: 'crew';
  readonly deviceId: string;
  readonly crewMemberId: string;
  readonly name: string;
}
export type Principal = { readonly kind: 'owner'; readonly userId: string } | CrewPrincipal;

export interface FieldDeviceStore {
  /** Null when unknown, revoked, expired, or its crew member is inactive. */
  read(token: string, now: Date): Promise<CrewPrincipal | null>;
}

/** Idempotency keys are namespaced by principal (field.md, idempotency). */
export const keyScope = (p: Principal): string =>
  p.kind === 'owner' ? 'owner' : `crew:${p.crewMemberId}`;

export const SESSION_COOKIE = 'og_session';
export const CSRF_COOKIE = 'og_csrf';

/** Pre-session routes: no CSRF token exists yet, so they check Origin and the HTTPS rule instead. */
const PRE_SESSION: ReadonlySet<string> = new Set([
  'POST /api/setup',
  'POST /api/auth/login',
  'POST /api/field/pair',
]);

export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /healthz',
  'GET /readyz',
  'GET /internal/tls-allowed',
  'GET /api/files/:key',
  'GET /api/setup/status',
  'GET /api/enquiries/config',
  'POST /api/enquiries',
  ...PRE_SESSION,
  // Customer portal: the link's token is the credential (sales.md, portal).
  'GET /api/portal/:token',
  'GET /api/portal/:token/pdf',
  'POST /api/portal/:token/accept',
  'POST /api/portal/:token/decline',
  'POST /api/portal/:token/question',
  // Appointment page (scheduling.md, public routes).
  'GET /api/appointments/:token',
  'POST /api/appointments/:token/confirm',
  'POST /api/appointments/:token/request-change',
  // Read-only calendar feed (scheduling.md, calendar feed).
  'GET /api/calendar/:token',
  // Twilio inbound SMS: trusted only after its signature check (comms.md).
  'POST /api/webhooks/twilio/sms',
  // The customer's invoice page (billing.md, public routes).
  'GET /api/customer-invoices/:token',
  'GET /api/customer-invoices/:token/pdf',
  'GET /api/customer-invoices/:token/receipts/:paymentId/pdf',
  'POST /api/customer-invoices/:token/payment-preview',
  'POST /api/customer-invoices/:token/pay',
  // Trusted only after its signature check (billing.md, webhooks).
  'POST /api/webhooks/stripe',
]);

export interface AuthDeps {
  readonly config: Pick<Config, 'trustedProxies' | 'plainHttpClients'>;
  readonly sessions: SessionStore;
  readonly devices: FieldDeviceStore;
  readonly isConfigured: () => Promise<boolean>;
  readonly clock: () => Date;
}

export function readCookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/** The client as Caddy (or Vite) saw it, and whether it came in over HTTPS. */
export function clientOf(
  req: FastifyRequest,
  config: AuthDeps['config'],
): { ip: string; https: boolean; userAgent: string } {
  const header = (h: string | string[] | undefined) => (Array.isArray(h) ? h.join(',') : h);
  return {
    ip: clientIp(req.ip, header(req.headers['x-forwarded-for']), config.trustedProxies),
    https: requestIsHttps(req.ip, header(req.headers['x-forwarded-proto']), config.trustedProxies),
    userAgent: req.headers['user-agent'] ?? '',
  };
}

// The server row decides expiry; the cookie only has to outlive it (400 days is the browser cap).
const COOKIE_MAX_AGE = 400 * 86_400;

export function setSessionCookies(
  reply: FastifyReply,
  { token, csrf }: { token: string; csrf: string },
  secure: boolean,
): void {
  const flags = `Path=/; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}${secure ? '; Secure' : ''}`;
  reply.header('set-cookie', [
    `${SESSION_COOKIE}=${token}; HttpOnly; ${flags}`,
    `${CSRF_COOKIE}=${csrf}; ${flags}`,
  ]);
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.header('set-cookie', [
    `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`,
    `${CSRF_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
  ]);
}

/** Who is changing something, for `audit()`. */
export function actorOf(req: FastifyRequest, config: AuthDeps['config']): Actor {
  return { actorId: requireSession(req).userId, ip: clientOf(req, config).ip };
}

/** The session the auth hook attached; only non-public routes have one. */
export function requireSession(req: FastifyRequest): Session {
  if (req.session === null) throw new UnauthorizedError();
  return req.session;
}

/** The owner or the crew device the auth hook attached on a field route. */
export function requirePrincipal(req: FastifyRequest): Principal {
  if (req.principal === null) throw new UnauthorizedError();
  return req.principal;
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function checkPreSession(req: FastifyRequest, config: AuthDeps['config']): void {
  const client = clientOf(req, config);
  if (!client.https && !isPrivateClient(client.ip, config.plainHttpClients)) {
    throw new ForbiddenError(
      'HTTPS_REQUIRED',
      'Sign-in over plain HTTP is only allowed on your own network. Use https://.',
    );
  }
  // Normalise Host through the Origin's scheme, so `example.com:80` equals `http://example.com`.
  const origin = req.headers.origin === undefined ? undefined : URL.parse(req.headers.origin);
  const host = origin && URL.parse(`${origin.protocol}//${req.headers.host ?? ''}`)?.host;
  if (req.headers.origin !== undefined && (!origin || host !== origin.host)) {
    throw new ForbiddenError('ORIGIN_MISMATCH', 'Cross-origin request refused.');
  }
}

/**
 * Default-deny: every route not in PUBLIC_ROUTES needs a finished setup, a session and CSRF.
 * Under FIELD_PREFIX a crew device's og_field cookie also counts; everywhere else it is ignored.
 */
export function registerAuth(app: FastifyInstance, deps: AuthDeps): void {
  app.decorateRequest('session', null);
  app.decorateRequest('principal', null);
  app.addHook('onRequest', async (req) => {
    const url = req.routeOptions.url;
    if (url === undefined) return; // no such route: the 404 handler answers
    const route = `${req.method} ${url}`;
    if (PRE_SESSION.has(route)) checkPreSession(req, deps.config);
    if (PUBLIC_ROUTES.has(route)) return;
    if (!(await deps.isConfigured())) {
      throw new ConflictError('Finish setup first.', undefined, 'SETUP_REQUIRED');
    }
    const now = deps.clock();
    const token = readCookie(req, SESSION_COOKIE);
    const session = token === undefined ? null : await deps.sessions.read(token, now);
    const device =
      session === null && url.startsWith(FIELD_PREFIX) ? readCookie(req, FIELD_COOKIE) : undefined;
    const crew = device === undefined ? null : await deps.devices.read(device, now);
    // The token that authenticated is the one the CSRF value derives from.
    const credential = session !== null ? token : crew !== null ? device : undefined;
    if (credential === undefined) throw new UnauthorizedError();
    const sent = req.headers['x-csrf-token'];
    const safe = req.method === 'GET' || req.method === 'HEAD';
    if (!safe && (typeof sent !== 'string' || !sameString(sent, csrfFor(credential)))) {
      throw new ForbiddenError('CSRF_FAILED', 'Missing or invalid CSRF token.');
    }
    req.session = session;
    req.principal = session !== null ? { kind: 'owner', userId: session.userId } : crew;
  });
}
