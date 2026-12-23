import {
  ContactInputSchema,
  CustomerInputSchema,
  ENQUIRY_MAX_BYTES,
  ENQUIRY_MAX_PHOTOS,
  ENQUIRY_PHOTO_MAX_BYTES,
  LeadConvertSchema,
  LeadInputSchema,
  SiteInputSchema,
  type Lead,
} from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler, type JsonBodyType } from 'msw';
import { z } from 'zod';
import { guard, problem } from './catalog-handlers.js';
import { loadWork, saveWork, type WorkDb } from './work-db.js';

/**
 * Stateful MSW mock of docs/contracts/crm.md v1.1. Mock-only: no Turnstile check and no enquiry rate
 * limit; photos are kept as data: URLs, not re-encoded.
 */

type Params = Record<string, string | readonly string[] | undefined>;
export interface WorkCtx {
  db: WorkDb;
  request: Request;
  id: string;
  params: Params;
}

const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
export const notFound = (what: string) => problem(404, 'NOT_FOUND', `${what} not found`);
export const stale = (what = 'record') =>
  problem(409, 'CONFLICT', `This ${what} was changed on another device`);
export const noContent = () => new HttpResponse(null, { status: 204 });
export const now = () => new Date().toISOString();
export const created = (body: JsonBodyType) => HttpResponse.json(body, { status: 201 });

/** Guarded (unless public), `:id` checked as the api does (uuid → else 400), state saved after. */
export function withWork(fn: (c: WorkCtx) => Promise<Response> | Response, isPublic = false) {
  return async ({ request, params }: { request: Request; params: Params }) => {
    const refused = isPublic ? undefined : guard(request);
    if (refused) return refused;
    const id = params['id'] === undefined ? '' : String(params['id']);
    if (id !== '' && !z.uuid().safeParse(id).success) return invalid('id', 'Invalid UUID');
    const db = loadWork();
    const res = await fn({ db, request, id, params });
    saveWork(db);
    return res;
  };
}

export async function parseBody<S extends z.ZodType>(request: Request, schema: S) {
  const r = schema.safeParse(await request.json().catch(() => undefined));
  if (r.success) return { ok: true as const, data: r.data };
  const errors = r.error.issues.map((i) => ({
    path: i.path.map(String).join('.'),
    message: i.message,
    code: i.code,
  }));
  return {
    ok: false as const,
    res: problem(400, 'VALIDATION_FAILED', 'Request validation failed', errors),
  };
}

const versioned = (s: z.ZodObject) => s.extend({ version: z.int().nonnegative() });
const row = <T extends object>(data: T) => ({ ...data, id: crypto.randomUUID(), version: 0 });

/** Creates a job with the next number; shared by POST /jobs and lead conversion. */
export function newJob(
  db: WorkDb,
  input: { customerId: string; siteId: string | null; title: string; location: string | null },
) {
  db.seq.job += 1;
  const job = {
    ...row(input),
    number: `J-${String(db.seq.job).padStart(6, '0')}`,
    createdAt: now(),
    closedAt: null,
    customStatusId: null,
  };
  db.jobs.push(job);
  return job;
}

/** PNG, JPEG or WebP by magic bytes, as the api's sniffing. */
export function isImage(b: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  return (
    (b[0] === 0x89 && ascii(1, 4) === 'PNG') ||
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP')
  );
}

export async function dataUrl(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (const byte of bytes) s += String.fromCharCode(byte);
  return `data:${file.type || 'application/octet-stream'};base64,${btoa(s)}`;
}

function detail(db: WorkDb, id: string) {
  const c = db.customers.find((x) => x.id === id);
  return (
    c && {
      ...c,
      contacts: db.contacts.filter((x) => x.customerId === id),
      sites: db.sites.filter((x) => x.customerId === id),
    }
  );
}

/** POST /customers/:id/<children>, PUT and DELETE /<children>/:id. */
function children(
  name: 'contacts' | 'sites',
  input: z.ZodObject,
  inUse: (db: WorkDb, id: string) => boolean,
): HttpHandler[] {
  const table = (db: WorkDb) => db[name] as ({ id: string; version: number } & object)[];
  return [
    http.post(
      `/api/customers/:id/${name}`,
      withWork(async ({ db, request, id }) => {
        if (!db.customers.some((c) => c.id === id)) return notFound('Customer');
        const b = await parseBody(request, input);
        if (!b.ok) return b.res;
        const r = { ...row(b.data as object), customerId: id };
        table(db).push(r);
        return created(r);
      }),
    ),
    http.put(
      `/api/${name}/:id`,
      withWork(async ({ db, request, id }) => {
        const b = await parseBody(request, versioned(input));
        if (!b.ok) return b.res;
        const rows = table(db);
        const i = rows.findIndex((r) => r.id === id);
        const old = rows[i];
        if (old === undefined) return notFound('Record');
        if (old.version !== (b.data as { version: number }).version) return stale();
        rows[i] = { ...old, ...b.data, version: old.version + 1 };
        return HttpResponse.json(rows[i]);
      }),
    ),
    http.delete(
      `/api/${name}/:id`,
      withWork(({ db, id }) => {
        const rows = table(db);
        const i = rows.findIndex((r) => r.id === id);
        if (i < 0) return notFound('Record');
        if (inUse(db, id)) return problem(409, 'CONFLICT', 'A job uses it.');
        rows.splice(i, 1);
        return noContent();
      }),
    ),
  ];
}

export const crmHandlers: HttpHandler[] = [
  http.get(
    '/api/customers',
    withWork(({ db, request }) => {
      const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase();
      return HttpResponse.json(
        db.customers.filter((c) =>
          [c.name, c.email ?? '', c.phone ?? ''].some((v) => v.toLowerCase().includes(q)),
        ),
      );
    }),
  ),
  http.post(
    '/api/customers',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, CustomerInputSchema);
      if (!b.ok) return b.res;
      const c = row(b.data);
      db.customers.push(c);
      return created(c);
    }),
  ),
  http.get(
    '/api/customers/:id',
    withWork(({ db, id }) => {
      const d = detail(db, id);
      return d ? HttpResponse.json(d) : notFound('Customer');
    }),
  ),
  http.put(
    '/api/customers/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, CustomerInputSchema.extend({ version: z.int() }));
      if (!b.ok) return b.res;
      const i = db.customers.findIndex((c) => c.id === id);
      const old = db.customers[i];
      if (old === undefined) return notFound('Customer');
      if (old.version !== b.data.version) return stale('customer');
      db.customers[i] = { ...b.data, id, version: old.version + 1 };
      return HttpResponse.json(db.customers[i]);
    }),
  ),
  http.delete(
    '/api/customers/:id',
    withWork(({ db, id }) => {
      if (!db.customers.some((c) => c.id === id)) return notFound('Customer');
      if (db.jobs.some((j) => j.customerId === id))
        return problem(409, 'CONFLICT', 'A job uses this customer.');
      db.customers = db.customers.filter((c) => c.id !== id);
      db.contacts = db.contacts.filter((c) => c.customerId !== id);
      db.sites = db.sites.filter((s) => s.customerId !== id);
      return noContent();
    }),
  ),
  ...children('contacts', ContactInputSchema, () => false),
  ...children('sites', SiteInputSchema, (db, id) => db.jobs.some((j) => j.siteId === id)),

  http.get(
    '/api/leads',
    withWork(({ db, request }) => {
      const status = new URL(request.url).searchParams.get('status');
      return HttpResponse.json(
        db.leads.filter((l) => status === null || l.status === status).toReversed(),
      );
    }),
  ),
  http.post(
    '/api/leads',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, LeadInputSchema);
      if (!b.ok) return b.res;
      const lead: Lead = {
        ...row(b.data),
        status: 'new',
        customerId: null,
        jobId: null,
        photos: [],
        createdAt: now(),
      };
      db.leads.push(lead);
      return created(lead);
    }),
  ),
  http.post(
    '/api/leads/:id/convert',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, LeadConvertSchema);
      if (!b.ok) return b.res;
      const lead = db.leads.find((l) => l.id === id);
      if (!lead) return notFound('Lead');
      if (lead.version !== b.data.version || lead.status !== 'new') return stale('lead');
      let customerId = b.data.customerId;
      let siteId: string | null = null;
      if (customerId === undefined) {
        const c = row(
          CustomerInputSchema.parse({
            name: lead.name,
            type: 'residential',
            email: lead.email,
            phone: lead.phone,
          }),
        );
        db.customers.push(c);
        customerId = c.id;
        if (lead.address !== '') {
          const site = { ...row(SiteInputSchema.parse({ address: lead.address })), customerId };
          db.sites.push(site);
          siteId = site.id;
        }
      } else if (!db.customers.some((c) => c.id === customerId)) return notFound('Customer');
      const job = newJob(db, { customerId, siteId, title: b.data.jobTitle, location: null });
      if (lead.photos.length > 0) {
        db.diary.push({
          id: crypto.randomUUID(),
          jobId: job.id,
          kind: 'photo',
          body: `Photos from the enquiry by ${lead.name}`,
          pinned: false,
          tags: [],
          createdAt: now(),
          attachments: lead.photos.map((p) => ({
            id: crypto.randomUUID(),
            mime: p.url.slice(5, p.url.indexOf(';')),
            bytes: 0,
            tags: [],
            url: p.url,
          })),
        });
      }
      Object.assign(lead, {
        status: 'converted',
        customerId,
        jobId: job.id,
        version: lead.version + 1,
      });
      return created({ customerId, jobId: job.id });
    }),
  ),
  http.post(
    '/api/leads/:id/dismiss',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, z.object({ version: z.int().nonnegative() }));
      if (!b.ok) return b.res;
      const lead = db.leads.find((l) => l.id === id);
      if (!lead) return notFound('Lead');
      if (lead.version !== b.data.version || lead.status !== 'new') return stale('lead');
      Object.assign(lead, { status: 'dismissed', version: lead.version + 1 });
      return HttpResponse.json(lead);
    }),
  ),

  http.get(
    '/api/enquiries/config',
    withWork(
      () =>
        HttpResponse.json({
          turnstileSiteKey: null,
          jobTypes: ['Shower', 'Mirror', 'Window glass', 'Railing', 'Other'],
        }),
      true,
    ),
  ),
  http.post(
    '/api/enquiries',
    withWork(async ({ db, request }) => {
      const form = await request.formData();
      const text = Object.fromEntries(
        [...form.entries()].filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
      const b = LeadInputSchema.omit({ source: true }).safeParse({
        ...text,
        email: text['email'] === '' ? null : text['email'],
        phone: text['phone'] === '' ? null : text['phone'],
      });
      if (!b.success) {
        const [issue] = b.error.issues;
        return invalid(issue?.path.map(String).join('.') ?? '', issue?.message ?? 'Invalid');
      }
      const photos = form.getAll('photo').filter((p): p is File => p instanceof File);
      if (photos.length > ENQUIRY_MAX_PHOTOS)
        return invalid('photo', `At most ${ENQUIRY_MAX_PHOTOS} photos`);
      const urls: { url: string }[] = [];
      const total = photos.reduce((n, p) => n + p.size, 0);
      for (const p of photos) {
        if (p.size > ENQUIRY_PHOTO_MAX_BYTES || total > ENQUIRY_MAX_BYTES)
          return problem(413, 'REQUEST_REJECTED', 'The request was rejected: Content Too Large.');
        if (!isImage(new Uint8Array(await p.slice(0, 12).arrayBuffer())))
          return invalid('photo', 'Photos must be PNG, JPEG or WebP');
        urls.push({ url: await dataUrl(p) });
      }
      if ((text['website'] ?? '') === '') {
        db.leads.push({
          ...row(b.data),
          source: 'web_form',
          status: 'new',
          customerId: null,
          jobId: null,
          photos: urls,
          createdAt: now(),
        });
      }
      return created({ received: true });
    }, true),
  ),
];
