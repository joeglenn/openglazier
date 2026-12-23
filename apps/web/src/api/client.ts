import { ProblemSchema, type Problem } from '@openglazier/contracts';
import type { z } from 'zod';

type ProblemCore = Pick<Problem, 'status' | 'code' | 'title' | 'detail' | 'errors' | 'traceId'>;

/** A problem+json (RFC 9457) answer from the api. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly errors: Problem['errors'];
  readonly traceId: string;
  /** Seconds from the Retry-After header, when sent. */
  readonly retryAfter: number | undefined;

  constructor(problem: ProblemCore, retryAfter: number | undefined) {
    super(problem.detail);
    this.name = 'ApiError';
    this.status = problem.status;
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
    this.errors = problem.errors;
    this.traceId = problem.traceId;
    this.retryAfter = retryAfter;
  }

  get fieldErrors(): Readonly<Record<string, string>> {
    return Object.fromEntries(this.errors.map((e) => [e.path, e.message]));
  }
}

/** The request never got an answer (offline, DNS, server down). */
export class NetworkError extends Error {
  constructor(options?: ErrorOptions) {
    super('Cannot reach the OpenGlazier server. Check your connection.', options);
    this.name = 'NetworkError';
  }
}

/** Pre-session routes check Origin instead of CSRF (contract). */
const PRE_SESSION = new Set(['/setup', '/auth/login']);

function csrfToken(): string | undefined {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith('og_csrf='));
  return cookie === undefined ? undefined : decodeURIComponent(cookie.slice('og_csrf='.length));
}

function retryAfterSeconds(header: string | null): number | undefined {
  if (header === null) return undefined;
  const seconds = /^\d+$/.test(header)
    ? Number(header)
    : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return seconds > 0 ? seconds : undefined;
}

export async function toApiError(res: Response): Promise<ApiError> {
  const retryAfter = retryAfterSeconds(res.headers.get('retry-after'));
  const parsed = ProblemSchema.safeParse(await res.json().catch(() => null));
  if (parsed.success) return new ApiError(parsed.data, retryAfter);
  return new ApiError(
    {
      status: res.status,
      code: `HTTP_${res.status}`,
      title: res.statusText || 'Error',
      detail: `The server answered ${res.status}.`,
      errors: [],
      traceId: '',
    },
    retryAfter,
  );
}

interface FetchOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** JSON-serialised, or sent as-is when FormData. */
  body?: unknown;
  schema?: z.ZodType<T>;
  headers?: Record<string, string>;
}

/** The one way the SPA talks to `/api`. Without a schema it resolves to undefined (204 routes). */
export async function apiFetch<T = undefined>(
  path: string,
  { method = 'GET', body, schema, headers: extra }: FetchOptions<T> = {},
): Promise<T> {
  const headers = new Headers({ ...extra, accept: 'application/json, application/problem+json' });
  if (method !== 'GET' && !PRE_SESSION.has(path)) {
    const token = csrfToken();
    if (token !== undefined) headers.set('x-csrf-token', token);
  }
  let payload: BodyInit | null = null;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers.set('content-type', 'application/json');
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(new URL(`/api${path}`, location.origin), {
      method,
      headers,
      body: payload,
      credentials: 'include',
    });
  } catch (err) {
    throw new NetworkError({ cause: err });
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204 || schema === undefined) return undefined as T;
  const json: unknown = await res.json();
  // Production trusts the api it ships with; dev catches contract drift early.
  return import.meta.env.DEV ? schema.parse(json) : (json as T);
}

/** TanStack Query retry policy: GETs only (mutations never retry), at most twice, never on 4xx. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return failureCount < 2 && !(error instanceof ApiError && error.status < 500);
}

/** Puts server field errors onto a Mantine form; false when there were none. */
export function applyFieldErrors(
  form: { setErrors: (errors: Record<string, string>) => void },
  error: unknown,
): boolean {
  if (!(error instanceof ApiError) || error.errors.length === 0) return false;
  form.setErrors({ ...error.fieldErrors });
  return true;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof NetworkError) return error.message;
  return 'Something went wrong.';
}
