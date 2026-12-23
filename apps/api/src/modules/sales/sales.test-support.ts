import { TEMPLATE_20x30 } from '@openglazier/core/design-modules';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Auth, DbTestApp } from '../../test-app.js';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** The owner's HTTP client for the sales tests: `raw` answers anything, the rest throw on >= 300. */
export function ownerClient(t: DbTestApp, auth: Auth) {
  const raw = (method: Method, url: string, payload?: object, headers: object = {}) =>
    t.app.inject({
      method,
      url,
      cookies: auth.cookies,
      headers: { ...auth.headers, ...headers },
      ...(payload === undefined ? {} : { payload }),
    });
  const json =
    (method: Method) =>
    async <T>(url: string, payload?: object): Promise<T> => {
      const res = await raw(method, url, payload);
      if (res.statusCode >= 300) throw new Error(`${method} ${url} → ${res.body}`);
      return res.json<T>();
    };
  return { raw, get: json('GET'), post: json('POST'), put: json('PUT') };
}

/** SYNTHETIC customer whose name has markup in it (Review Focus 4). */
export const seedCustomer = (
  prisma: PrismaClient,
  data: Partial<Prisma.CustomerCreateInput> = {},
) =>
  prisma.customer.create({
    data: {
      name: 'Smith & Sons <Ltd>',
      type: 'residential',
      email: 'smith@example.com',
      billingAddress: '1 Example St, Calgary AB',
      ...data,
    },
  });

/** A 20" × 30" test-panel design, as the designer would save it. */
export const DESIGN_BODY = { moduleId: 'test-panel', name: 'Lite', input: TEMPLATE_20x30 } as const;

export function first<T>(xs: readonly T[]): T {
  const x = xs[0];
  if (x === undefined) throw new Error('expected at least one');
  return x;
}

/** The problem's `code`. */
export const codeOf = (res: { json: () => unknown }): string =>
  (res.json() as { code: string }).code;
