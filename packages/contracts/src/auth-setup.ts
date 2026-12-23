import { z } from 'zod';

/** Zod mirror of docs/contracts/auth-setup.md v1.3. Routes are relative to `/api` unless noted. */

export const PASSWORD_MIN_LENGTH = 12;
export const DEFAULT_TIMEZONE = 'America/Edmonton';
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** No SVG: logos are shown on the public portal and SVG can carry script (stored XSS). */
export const LOGO_TYPES = ['image/png', 'image/jpeg'] as const;

/** Bare hostname: lower-cased, trailing dot removed, no scheme, port or path. */
export const DomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((s) => s.replace(/\.$/, ''))
  .pipe(
    z.hostname('Enter a bare domain such as glass.example.com').refine((h) => h.includes('.'), {
      error: 'Enter a full domain such as glass.example.com',
    }),
  );

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const TimezoneSchema = z.string().refine(isTimeZone, 'Unknown time zone');
export const UnitsSchema = z.enum(['imperial', 'metric']);
/** CAD only (ADR-004). */
export const CurrencySchema = z.literal('CAD');
const Email = z.email();
const Password = z.string().min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters`);

export const CompanyProfileSchema = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  email: Email.optional(),
  address: z.string().optional(),
  gstNumber: z.string().optional(),
});

// GET /setup/status
export const SetupStatusSchema = z.object({ configured: z.boolean() });

// POST /setup
export const SetupRequestSchema = z.object({
  setupToken: z.string().min(1, 'Required'),
  owner: z.object({ email: Email, password: Password }),
  company: CompanyProfileSchema.default({}),
  units: UnitsSchema.default('imperial'),
  currency: CurrencySchema.default('CAD'),
  timezone: TimezoneSchema.default(DEFAULT_TIMEZONE),
  domain: DomainSchema.optional(),
});
export const SessionResponseSchema = z.object({ email: z.string() });

// POST /auth/login
export const LoginRequestSchema = z.object({
  email: Email,
  password: z.string().min(1, 'Required'),
  totp: z
    .string()
    .regex(/^\d{6}$/, 'Enter the 6-digit code')
    .optional(),
});

// GET /auth/me
export const MeSchema = z.object({ email: z.string(), totpEnabled: z.boolean() });

// POST /auth/password
export const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Required'),
  newPassword: Password,
});

// POST /auth/totp/enroll
export const TotpEnrollSchema = z.object({
  otpauthUrl: z.string().startsWith('otpauth://'),
  secret: z.string(),
});
// POST /auth/totp/confirm
export const TotpConfirmSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
// POST /auth/totp/disable
export const TotpDisableSchema = z.object({ password: z.string().min(1, 'Required') });

// PUT /settings/company (request); GET and PUT respond with CompanySettingsSchema
export const CompanySettingsUpdateSchema = CompanyProfileSchema.extend({
  units: UnitsSchema,
  currency: CurrencySchema,
  timezone: TimezoneSchema,
});
export const CompanySettingsSchema = CompanySettingsUpdateSchema.extend({
  logoUrl: z.string().optional(),
});
// PUT /settings/company/logo (multipart field `file`)
export const LogoResponseSchema = z.object({ logoUrl: z.string() });

// GET /settings/instance; also the PUT /settings/domain response
export const InstanceSettingsSchema = z.object({
  domain: z.string().optional(),
  publicBaseUrl: z.url().optional(),
});
// POST /settings/domain/check
export const DomainCheckRequestSchema = z.object({ domain: DomainSchema });
export const DomainCheckResponseSchema = z.object({
  domain: z.string(),
  addresses: z.array(z.string()),
  serverAddresses: z.array(z.string()),
  pointsHere: z.boolean(),
});
// PUT /settings/domain
export const DomainUpdateSchema = z.object({ domain: DomainSchema.nullable() });

/** RFC 9457 body produced by `toProblemDetails` in the api. */
export const ProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  code: z.string(),
  traceId: z.string(),
  errors: z.array(z.object({ path: z.string(), message: z.string(), code: z.string() })),
  details: z.record(z.string(), z.unknown()).optional(),
});

// GET /healthz, GET /readyz (not under /api; readyz answers 503 with the same shape when not ready)
const Check = z.enum(['ok', 'error']);
export const HealthSchema = z.object({ status: z.literal('ok') });
export const ReadySchema = z.object({ db: Check, storage: Check, pdf: Check });

/** Error codes this contract names. */
export const AuthErrorCode = {
  INVALID_SETUP_TOKEN: 'INVALID_SETUP_TOKEN',
  ALREADY_CONFIGURED: 'ALREADY_CONFIGURED',
  SETUP_REQUIRED: 'SETUP_REQUIRED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOTP_REQUIRED: 'TOTP_REQUIRED',
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
  HTTPS_REQUIRED: 'HTTPS_REQUIRED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  CSRF_FAILED: 'CSRF_FAILED',
  ORIGIN_MISMATCH: 'ORIGIN_MISMATCH',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  CONFLICT: 'CONFLICT',
  REQUEST_REJECTED: 'REQUEST_REJECTED',
} as const;

export type Units = z.infer<typeof UnitsSchema>;
export type SetupRequest = z.input<typeof SetupRequestSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type Me = z.infer<typeof MeSchema>;
export type CompanySettings = z.infer<typeof CompanySettingsSchema>;
export type CompanySettingsUpdate = z.infer<typeof CompanySettingsUpdateSchema>;
export type InstanceSettings = z.infer<typeof InstanceSettingsSchema>;
export type DomainCheckResponse = z.infer<typeof DomainCheckResponseSchema>;
export type Problem = z.infer<typeof ProblemSchema>;
