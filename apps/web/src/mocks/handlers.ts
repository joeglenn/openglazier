import {
  CompanySettingsUpdateSchema,
  DomainCheckRequestSchema,
  DomainUpdateSchema,
  HealthSchema,
  LOGO_MAX_BYTES,
  LoginRequestSchema,
  PasswordChangeSchema,
  ReadySchema,
  SetupRequestSchema,
  TotpConfirmSchema,
  TotpDisableSchema,
  type InstanceSettings,
} from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler } from 'msw';
import type { z } from 'zod';
import {
  MOCK_SERVER_ADDRESSES,
  MOCK_SETUP_TOKEN,
  MOCK_TOTP_CODE,
  MOCK_TOTP_SECRET,
  LOGIN_LIMIT,
  LOGIN_WINDOW_MS,
  loadDb,
  saveDb,
  type MockDb,
} from './db.js';

/**
 * Stateful MSW mock of docs/contracts/auth-setup.md v1.3. It refuses what the real api refuses.
 * Mock-only rules: the valid TOTP code is always MOCK_TOTP_CODE (no time steps, so no replay
 * check); domains starting `wrong.` resolve elsewhere and `nxdomain.` resolve to nothing; one
 * browser is one client IP, so the lockout keeps a single counter; the logo is a data: URL.
 */

const TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Content Too Large',
  429: 'Too Many Requests',
};

interface FieldError {
  path: string;
  message: string;
  code: string;
}

function problem(
  status: number,
  code: string,
  detail: string,
  errors: FieldError[] = [],
  headers: Record<string, string> = {},
) {
  return HttpResponse.json(
    {
      type: `urn:openglazier:problem:${code.toLowerCase().replaceAll('_', '-')}`,
      title: TITLES[status] ?? 'Error',
      status,
      detail,
      code,
      traceId: crypto.randomUUID(),
      errors,
    },
    { status, headers: { 'content-type': 'application/problem+json', ...headers } },
  );
}

const invalid = (errors: FieldError[]) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', errors);

async function parse<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; res: Response }> {
  const result = schema.safeParse(await request.json().catch(() => undefined));
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    res: invalid(
      result.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        message: i.message,
        code: i.code,
      })),
    ),
  };
}

/** Authenticated route: setup done, session present, CSRF header matches on non-GET. */
function guard(request: Request, db: MockDb): Response | undefined {
  if (!db.configured) return problem(409, 'SETUP_REQUIRED', 'Finish setup first.');
  if (!db.session) return problem(401, 'UNAUTHENTICATED', 'Authentication required');
  if (request.method !== 'GET' && request.headers.get('x-csrf-token') !== db.csrf) {
    return problem(403, 'CSRF_FAILED', 'Missing or invalid CSRF token.');
  }
  return undefined;
}

/** Pre-session route: HTTPS rule and Origin check instead of CSRF. */
function preSession(request: Request, db: MockDb): Response | undefined {
  if (db.httpsRequired) {
    return problem(
      403,
      'HTTPS_REQUIRED',
      'Sign-in over plain HTTP is only allowed on your network.',
    );
  }
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== location.origin) {
    return problem(403, 'ORIGIN_MISMATCH', 'Cross-origin request refused.');
  }
  return undefined;
}

function startSession(db: MockDb): void {
  db.session = true;
  db.csrf = crypto.randomUUID();
  document.cookie = `og_csrf=${db.csrf}; path=/`;
}

function instanceFor(domain: string | null | undefined): InstanceSettings {
  return domain ? { domain, publicBaseUrl: `https://${domain}` } : {};
}

export function isPngOrJpeg(bytes: Uint8Array): boolean {
  const png = [0x89, 0x50, 0x4e, 0x47];
  const jpeg = [0xff, 0xd8, 0xff];
  return [png, jpeg].some((magic) => magic.every((b, i) => bytes[i] === b));
}

/** Runs `fn` on the stored db and saves it afterwards. */
function withDb(fn: (db: MockDb, request: Request) => Promise<Response> | Response) {
  return async ({ request }: { request: Request }) => {
    const db = loadDb();
    const res = await fn(db, request);
    saveDb(db);
    return res;
  };
}

/** Wraps `fn` in the authenticated-route guard. */
function authed(fn: (db: MockDb, request: Request) => Promise<Response> | Response) {
  return withDb((db, request) => guard(request, db) ?? fn(db, request));
}

const noContent = () => new HttpResponse(null, { status: 204 });

export const handlers: HttpHandler[] = [
  http.get('/healthz', () => HttpResponse.json(HealthSchema.parse({ status: 'ok' }))),
  http.get('/readyz', () =>
    HttpResponse.json(ReadySchema.parse({ db: 'ok', storage: 'ok', pdf: 'ok' })),
  ),

  http.get(
    '/api/setup/status',
    withDb((db) => HttpResponse.json({ configured: db.configured })),
  ),

  http.post(
    '/api/setup',
    withDb(async (db, request) => {
      const refused = preSession(request, db);
      if (refused) return refused;
      const body = await parse(request, SetupRequestSchema);
      if (!body.ok) return body.res;
      if (db.configured) return problem(409, 'ALREADY_CONFIGURED', 'Setup is already done.');
      const { setupToken, owner, company, units, currency, timezone, domain } = body.data;
      if (setupToken !== MOCK_SETUP_TOKEN || Date.now() >= db.setupTokenExpiresAt) {
        return problem(403, 'INVALID_SETUP_TOKEN', 'The setup token is wrong.');
      }
      Object.assign(db, {
        configured: true,
        owner: { ...owner, email: owner.email.toLowerCase() },
        company: { ...company, units, currency, timezone },
        instance: instanceFor(domain),
      });
      startSession(db);
      return HttpResponse.json({ email: owner.email.toLowerCase() }, { status: 201 });
    }),
  ),

  http.post(
    '/api/auth/login',
    withDb(async (db, request) => {
      const refused = preSession(request, db);
      if (refused) return refused;
      const body = await parse(request, LoginRequestSchema);
      if (!body.ok) return body.res;
      // Every attempt counts; the window runs from its first attempt.
      const now = Date.now();
      if (now - db.loginWindowStart >= LOGIN_WINDOW_MS) {
        db.loginWindowStart = now;
        db.loginAttempts = 0;
      }
      db.loginAttempts += 1;
      if (db.loginAttempts > LOGIN_LIMIT) {
        const wait = Math.max(1, Math.ceil((db.loginWindowStart + LOGIN_WINDOW_MS - now) / 1000));
        return problem(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts.', [], {
          'retry-after': String(wait),
        });
      }
      const { email, password, totp } = body.data;
      const passwordOk = db.owner?.email === email.toLowerCase() && db.owner.password === password;
      if (passwordOk && db.totpEnabled && totp === undefined) {
        return problem(401, 'TOTP_REQUIRED', 'Enter the code from your authenticator app.');
      }
      if (!passwordOk || (db.totpEnabled && totp !== MOCK_TOTP_CODE)) {
        return problem(401, 'INVALID_CREDENTIALS', 'Email, password or code is wrong.');
      }
      db.loginAttempts = 0;
      startSession(db);
      return HttpResponse.json({ email: email.toLowerCase() });
    }),
  ),

  http.post(
    '/api/auth/logout',
    authed((db) => {
      db.session = false;
      db.csrf = null;
      document.cookie = 'og_csrf=; path=/; max-age=0';
      return noContent();
    }),
  ),

  http.get(
    '/api/auth/me',
    authed((db) =>
      HttpResponse.json({ email: db.owner?.email ?? '', totpEnabled: db.totpEnabled }),
    ),
  ),

  http.post(
    '/api/auth/password',
    authed(async (db, request) => {
      const body = await parse(request, PasswordChangeSchema);
      if (!body.ok) return body.res;
      if (db.owner?.password !== body.data.currentPassword) {
        return invalid([
          { path: 'currentPassword', message: 'Current password is wrong', code: 'custom' },
        ]);
      }
      db.owner.password = body.data.newPassword;
      startSession(db);
      return noContent();
    }),
  ),

  http.post(
    '/api/auth/totp/enroll',
    authed((db) => {
      if (db.totpEnabled) return problem(409, 'CONFLICT', 'Two-factor sign-in is already on.');
      db.totpPending = true;
      const label = encodeURIComponent(`OpenGlazier:${db.owner?.email ?? ''}`);
      return HttpResponse.json({
        otpauthUrl: `otpauth://totp/${label}?secret=${MOCK_TOTP_SECRET}&issuer=OpenGlazier`,
        secret: MOCK_TOTP_SECRET,
      });
    }),
  ),

  http.post(
    '/api/auth/totp/confirm',
    authed(async (db, request) => {
      const body = await parse(request, TotpConfirmSchema);
      if (!body.ok) return body.res;
      if (!db.totpPending) return problem(409, 'CONFLICT', 'Start two-factor setup first.');
      if (body.data.code !== MOCK_TOTP_CODE) {
        return invalid([{ path: 'code', message: 'That code is wrong', code: 'custom' }]);
      }
      db.totpPending = false;
      db.totpEnabled = true;
      return noContent();
    }),
  ),

  http.post(
    '/api/auth/totp/disable',
    authed(async (db, request) => {
      const body = await parse(request, TotpDisableSchema);
      if (!body.ok) return body.res;
      if (db.owner?.password !== body.data.password) {
        return invalid([{ path: 'password', message: 'Password is wrong', code: 'custom' }]);
      }
      db.totpEnabled = false;
      return noContent();
    }),
  ),

  http.get(
    '/api/settings/company',
    authed((db) => HttpResponse.json(db.company)),
  ),

  http.put(
    '/api/settings/company',
    authed(async (db, request) => {
      const body = await parse(request, CompanySettingsUpdateSchema);
      if (!body.ok) return body.res;
      db.company = { ...body.data, ...(db.company.logoUrl ? { logoUrl: db.company.logoUrl } : {}) };
      return HttpResponse.json(db.company);
    }),
  ),

  http.put(
    '/api/settings/company/logo',
    authed(async (db, request) => {
      const file = (await request.formData()).get('file');
      if (!(file instanceof Blob)) {
        return invalid([{ path: 'file', message: 'Choose a file', code: 'custom' }]);
      }
      if (file.size > LOGO_MAX_BYTES) {
        return problem(413, 'REQUEST_REJECTED', 'The request was rejected: Content Too Large.');
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      // The api sniffs bytes; the browser-sent type is not trusted.
      if (!isPngOrJpeg(bytes)) {
        return invalid([{ path: 'file', message: 'Logo must be a PNG or JPEG', code: 'custom' }]);
      }
      const type = bytes[0] === 0x89 ? 'image/png' : 'image/jpeg';
      db.company.logoUrl = `data:${type};base64,${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))}`;
      return HttpResponse.json({ logoUrl: db.company.logoUrl });
    }),
  ),

  http.get(
    '/api/settings/instance',
    authed((db) => HttpResponse.json(db.instance)),
  ),

  http.post(
    '/api/settings/domain/check',
    authed(async (_db, request) => {
      const body = await parse(request, DomainCheckRequestSchema);
      if (!body.ok) return body.res;
      const { domain } = body.data;
      const addresses = domain.startsWith('nxdomain.')
        ? []
        : domain.startsWith('wrong.')
          ? ['198.51.100.7']
          : MOCK_SERVER_ADDRESSES;
      return HttpResponse.json({
        domain,
        addresses,
        serverAddresses: MOCK_SERVER_ADDRESSES,
        pointsHere: addresses.some((a) => MOCK_SERVER_ADDRESSES.includes(a)),
      });
    }),
  ),

  http.put(
    '/api/settings/domain',
    authed(async (db, request) => {
      const body = await parse(request, DomainUpdateSchema);
      if (!body.ok) return body.res;
      db.instance = instanceFor(body.data.domain);
      return HttpResponse.json(db.instance);
    }),
  ),

  http.all('/api/*', () => problem(404, 'NOT_FOUND', 'No such route in the mock api.')),
];
