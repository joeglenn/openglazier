import type { ZodError } from 'zod';

/** Plan §2.7. HTTP mapping lives here so the Fastify error handler stays a thin adapter. */

type ZodIssue = ZodError['issues'][number];
export type ErrorDetails = Readonly<Record<string, unknown>>;

export abstract class AppError extends Error {
  abstract readonly status: number;

  constructor(
    readonly code: string,
    message: string,
    readonly details?: ErrorDetails,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
  }

  /** Text safe to show to the client. */
  get publicDetail(): string {
    return this.message;
  }
}

/** A business rule was violated. */
export class DomainError extends AppError {
  readonly status: number = 422;
}

export class NotFoundError extends AppError {
  readonly status = 404;

  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super('NOT_FOUND', `${entity} ${id} not found`, { entity, id });
  }
}

export class ValidationError extends AppError {
  readonly status: number = 400;
  readonly issues: readonly ZodIssue[];

  constructor(
    source: ZodError | readonly ZodIssue[],
    message = 'Request validation failed',
    code = 'VALIDATION_FAILED',
  ) {
    super(code, message);
    this.issues = 'issues' in source ? source.issues : source;
  }
}

/** A 400 that points at one input, for checks a schema cannot make (e.g. a wrong password). */
export function fieldError(path: string, message: string): ValidationError {
  return new ValidationError([{ code: 'custom', path: [path], message, input: undefined }]);
}

/** Optimistic-lock version mismatch, a uniqueness clash, or the instance is in the wrong setup state. */
export class ConflictError extends AppError {
  readonly status = 409;

  constructor(
    message: string,
    details?: ErrorDetails,
    code:
      | 'CONFLICT'
      | 'ALREADY_CONFIGURED'
      | 'SETUP_REQUIRED'
      | 'REVISION_LOCKED'
      | 'QUOTE_EXPIRED'
      | 'PO_LOCKED'
      | 'ALREADY_CLOCKED_IN'
      | 'BACKUPS_UNAVAILABLE' = 'CONFLICT',
  ) {
    super(code, message, details);
  }
}

export class UnauthorizedError extends AppError {
  readonly status = 401;

  constructor(
    message = 'Authentication required',
    code: 'UNAUTHENTICATED' | 'INVALID_CREDENTIALS' | 'TOTP_REQUIRED' = 'UNAUTHENTICATED',
  ) {
    super(code, message);
  }
}

/** Login lockout; the error handler turns `retryAfterSeconds` into a Retry-After header. */
export class TooManyAttemptsError extends AppError {
  readonly status = 429;

  constructor(readonly retryAfterSeconds: number) {
    super('TOO_MANY_ATTEMPTS', 'Too many attempts. Try again later.');
  }
}

export class ForbiddenError extends AppError {
  readonly status = 403;

  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- narrows the allowed codes
  constructor(
    code: 'INVALID_SETUP_TOKEN' | 'HTTPS_REQUIRED' | 'CSRF_FAILED' | 'ORIGIN_MISMATCH',
    message: string,
  ) {
    super(code, message);
  }
}

export class ExternalServiceError extends AppError {
  readonly status: 502 | 503;

  constructor(
    readonly provider: string,
    readonly retriable: boolean,
    message: string,
    options?: ErrorOptions,
  ) {
    super('EXTERNAL_SERVICE_ERROR', message, undefined, options);
    this.status = retriable ? 503 : 502;
  }

  override get publicDetail(): string {
    return this.retriable
      ? `${this.provider} is temporarily unavailable`
      : `${this.provider} request failed`;
  }
}

export interface ProblemFieldError {
  readonly path: string;
  readonly message: string;
  readonly code: string;
}

/** RFC 9457 problem details (`application/problem+json`). */
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly code: string;
  readonly traceId: string;
  readonly errors: readonly ProblemFieldError[];
  readonly details?: ErrorDetails;
}

const TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  409: 'Conflict',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

function problemType(code: string): string {
  return `urn:openglazier:problem:${code.toLowerCase().replaceAll('_', '-')}`;
}

function fieldErrors(issues: readonly ZodIssue[]): ProblemFieldError[] {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

/**
 * A Fastify error (code FST_*, e.g. FST_ERR_CTP_INVALID_JSON) that already knows it is the
 * client's fault. Other libraries' statusCode (e.g. an unwrapped Stripe 401) stays a 500.
 */
function clientStatus(err: unknown): number | undefined {
  if (!(err instanceof Error) || !('statusCode' in err) || !('code' in err)) return undefined;
  const { statusCode, code } = err;
  if (typeof code !== 'string' || !code.startsWith('FST_')) return undefined;
  return Number.isInteger(statusCode) && Number(statusCode) >= 400 && Number(statusCode) < 500
    ? Number(statusCode)
    : undefined;
}

/**
 * Anything that is not an AppError is a bug: reveal nothing about it. Framework 4xx errors keep
 * their status but never their message, which may echo the request body.
 */
export function toProblemDetails(err: unknown, traceId: string): ProblemDetails {
  const status = clientStatus(err);
  if (status !== undefined) {
    const title = TITLES[status] ?? 'Client Error';
    return {
      type: 'about:blank',
      title,
      status,
      detail: `The request was rejected: ${title}.`,
      code: 'REQUEST_REJECTED',
      traceId,
      errors: [],
    };
  }
  if (!(err instanceof AppError)) {
    return {
      type: 'about:blank',
      title: TITLES[500] ?? 'Internal Server Error',
      status: 500,
      detail: 'An unexpected error occurred.',
      code: 'INTERNAL_ERROR',
      traceId,
      errors: [],
    };
  }
  const problem: ProblemDetails = {
    type: problemType(err.code),
    title: TITLES[err.status] ?? 'Error',
    status: err.status,
    detail: err.publicDetail,
    code: err.code,
    traceId,
    errors: err instanceof ValidationError ? fieldErrors(err.issues) : [],
  };
  return err.details === undefined ? problem : { ...problem, details: err.details };
}
