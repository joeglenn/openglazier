import {
  CommitImportInputSchema,
  CutoutDefInputSchema,
  GlassProductInputSchema,
  HardwareItemInputSchema,
  HardwareStyleInputSchema,
  ImportProfileInputSchema,
  ImportRunSchema,
  ImportRunSummarySchema,
  PriceBookSummarySchema,
  SHEET_MAX_BYTES,
  SupplierInputSchema,
  TaxCodeInputSchema,
  type ImportRun,
  type PriceBookLineDto,
  type RowErrorDto,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import {
  diffBooks,
  ImportFormatError,
  ImportProfileRules,
  runImport,
  type PriceBookLine,
  type RawTable,
} from '@openglazier/pricing';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { z } from 'zod';
import { loadCatalog, saveCatalog, type CatalogDb } from './catalog-db.js';
import { loadDb } from './db.js';

/**
 * Stateful MSW mock of docs/contracts/catalog.md v1, beside the auth mock (handlers.ts). It runs the
 * real `runImport` and `diffBooks` from packages/pricing. Mock-only rule: it reads CSV sheets only.
 */

const TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Content Too Large',
  422: 'Unprocessable Content',
  503: 'Service Unavailable',
};

export function problem(status: number, code: string, detail: string, errors: object[] = []) {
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
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}
const fieldError = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const notFound = (what: string) => problem(404, 'NOT_FOUND', `${what} not found`);
const conflict = (detail: string) => problem(409, 'CONFLICT', detail);
const noContent = () => new HttpResponse(null, { status: 204 });

/** The same guard as the auth mock: setup done, a session, and CSRF on non-GET. */
export function guard(request: Request): Response | undefined {
  const auth = loadDb();
  if (!auth.configured) return problem(409, 'SETUP_REQUIRED', 'Finish setup first.');
  if (!auth.session) return problem(401, 'UNAUTHENTICATED', 'Authentication required');
  if (request.method !== 'GET' && request.headers.get('x-csrf-token') !== auth.csrf) {
    return problem(403, 'CSRF_FAILED', 'Missing or invalid CSRF token.');
  }
  return undefined;
}

interface Ctx {
  db: CatalogDb;
  request: Request;
  params: Record<string, string | readonly string[] | undefined>;
}
function authed(fn: (c: Ctx) => Promise<Response> | Response) {
  return async ({ request, params }: { request: Request; params: Ctx['params'] }) => {
    const refused = guard(request);
    if (refused) return refused;
    const db = loadCatalog();
    const res = await fn({ db, request, params });
    saveCatalog(db);
    return res;
  };
}

async function body<S extends z.ZodType>(request: Request, schema: S) {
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

interface Row {
  id: string;
  version: number;
}
const param = (c: Ctx) => String(c.params['id']);

function crud(
  path: string,
  input: z.ZodObject,
  table: (db: CatalogDb) => Row[],
  unique: (row: object) => string,
): HttpHandler[] {
  const clash = (rows: Row[], data: object, self?: string) =>
    rows.some((r) => r.id !== self && unique(r) === unique(data));
  return [
    http.get(
      path,
      authed(({ db }) => HttpResponse.json(table(db))),
    ),
    http.post(
      path,
      authed(async ({ db, request }) => {
        const b = await body(request, input);
        if (!b.ok) return b.res;
        if (clash(table(db), b.data))
          return conflict('That value is already used by another record.');
        const row = { ...b.data, id: crypto.randomUUID(), version: 0 };
        table(db).push(row);
        return HttpResponse.json(row, { status: 201 });
      }),
    ),
    http.put(
      `${path}/:id`,
      authed(async (c) => {
        const b = await body(c.request, input.extend({ version: z.number().int() }));
        if (!b.ok) return b.res;
        const rows = table(c.db);
        const i = rows.findIndex((r) => r.id === param(c));
        const old = rows[i];
        if (old === undefined) return notFound('Record');
        if (old.version !== (b.data as { version: number }).version)
          return conflict('Changed by someone else; reload it.');
        if (clash(rows, b.data, old.id))
          return conflict('That value is already used by another record.');
        const row = { ...b.data, id: old.id, version: old.version + 1 };
        rows[i] = row;
        return HttpResponse.json(row);
      }),
    ),
    http.delete(
      `${path}/:id`,
      authed((c) => {
        const rows = table(c.db);
        const i = rows.findIndex((r) => r.id === param(c));
        if (i < 0) return notFound('Record');
        rows.splice(i, 1);
        return noContent();
      }),
    ),
  ];
}

/** shortcut: a bare CSV splitter (quoted newlines shift row numbers); the api uses csv-parse. */
export function splitCsv(text: string): RawTable {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text.charAt(i + 1) === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      rows.push([...row, cell.replace(/\r$/, '')]);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  const clean = rows.map((r) => (r.length === 1 && r[0] === '' ? [] : r));
  return { rows: clean, sourceRows: clean.map((_, i) => i + 1), origin: {} };
}

// The api's DTO mapping (import.service.ts), repeated for the mock.
const money = (m: Money) => ({ cents: m.cents.toString() });
const lineDto = (l: PriceBookLine): PriceBookLineDto => ({ ...l, cost: money(l.cost) });
const lineOf = (l: PriceBookLineDto): PriceBookLine => ({ ...l, cost: Money.fromJSON(l.cost) });

/** Parses `file` with a profile, or answers the api's 400/422 problem. */
async function parseSheet(
  rulesJson: unknown,
  file: FormDataEntryValue | null,
  ids: { id: string; supplierId: string; version: number },
) {
  if (!(file instanceof Blob) || file.size === 0)
    return { res: fieldError('file', 'Choose a file') };
  if (file.size > SHEET_MAX_BYTES) {
    return {
      res: problem(413, 'REQUEST_REJECTED', 'The request was rejected: Content Too Large.'),
    };
  }
  const rules = ImportProfileRules.safeParse(rulesJson);
  if (!rules.success) {
    return {
      res: problem(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        rules.error.issues.map((i) => ({
          path: ['profile', ...i.path].join('.'),
          message: i.message,
          code: i.code,
        })),
      ),
    };
  }
  if (rules.data.source !== 'csv') {
    return { res: problem(422, 'SHEET_UNREADABLE', 'The mock api reads CSV sheets only.') };
  }
  try {
    const result = runImport([splitCsv(await file.text())], { ...rules.data, ...ids });
    const errors: RowErrorDto[] = result.errors.map((e) => ({ ...e }));
    return { result, errors };
  } catch (err) {
    if (err instanceof ImportFormatError) return { res: problem(422, err.code, err.detail) };
    throw err;
  }
}

async function sha256(file: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Parsing drops the mock-only fields, as the api's response schemas would.
const summaryOf = (run: ImportRun) => ImportRunSummarySchema.parse(run);
const publicRun = (run: ImportRun) => ImportRunSchema.parse(run);

const unique = {
  name: (r: object) => ('name' in r ? String(r.name) : ''),
  sku: (r: object) => ('sku' in r ? String(r.sku) : ''),
  code: (r: object) => ('code' in r ? String(r.code) : ''),
  glass: (r: object) =>
    'glassType' in r && 'thicknessTicks' in r && 'supplierId' in r
      ? `${String(r.supplierId)}|${String(r.glassType)}|${String(r.thicknessTicks)}`
      : '',
};

export const catalogHandlers: HttpHandler[] = [
  ...crud('/api/catalog/suppliers', SupplierInputSchema, (db) => db.suppliers, unique.name),
  ...crud('/api/catalog/glass-products', GlassProductInputSchema, (db) => db.glass, unique.glass),
  ...crud('/api/catalog/hardware', HardwareItemInputSchema, (db) => db.hardware, unique.sku),
  ...crud('/api/catalog/cutouts', CutoutDefInputSchema, (db) => db.cutouts, unique.name),
  ...crud('/api/catalog/styles', HardwareStyleInputSchema, (db) => db.styles, unique.name),
  ...crud(
    '/api/catalog/import-profiles',
    ImportProfileInputSchema.extend({ profile: ImportProfileRules }),
    (db) => db.profiles,
    unique.name,
  ),
  ...crud('/api/settings/tax-codes', TaxCodeInputSchema, (db) => db.taxCodes, unique.code),

  http.get(
    '/api/catalog/price-books',
    authed(({ db, request }) => {
      const supplierId = new URL(request.url).searchParams.get('supplierId');
      const books = db.books.filter((b) => supplierId === null || b.supplierId === supplierId);
      return HttpResponse.json(books.toReversed().map((b) => PriceBookSummarySchema.parse(b)));
    }),
  ),
  http.get(
    '/api/catalog/price-books/:id',
    authed((c) => {
      const book = c.db.books.find((b) => b.id === param(c));
      return book ? HttpResponse.json(book) : notFound('Price book');
    }),
  ),
  ...(['retire', 'restore'] as const).map((action) =>
    http.post(
      `/api/catalog/price-books/:id/${action}`,
      authed((c) => {
        const book = c.db.books.find((b) => b.id === param(c));
        if (!book) return notFound('Price book');
        const [from, to] =
          action === 'retire' ? (['active', 'retired'] as const) : (['retired', 'active'] as const);
        if (book.status !== from)
          return conflict(`This price book is ${book.status}, not ${from}.`);
        const active = c.db.books.some((b) => b.supplierId === book.supplierId && b.status === to);
        if (to === 'active' && active) {
          return conflict('This supplier has an active price book; retire it first.');
        }
        book.status = to;
        return HttpResponse.json(PriceBookSummarySchema.parse(book));
      }),
    ),
  ),

  http.post(
    '/api/catalog/import-profiles/check',
    authed(async ({ request }) => {
      const form = await request.formData();
      let rules: unknown;
      try {
        const text = form.get('profile');
        rules = JSON.parse(typeof text === 'string' ? text : '');
      } catch {
        return fieldError('profile', 'Not valid JSON');
      }
      const parsed = await parseSheet(rules, form.get('file'), {
        id: 'check',
        supplierId: 'check',
        version: 1,
      });
      if ('res' in parsed) return parsed.res;
      const { result, errors } = parsed;
      return HttpResponse.json({
        summary: { lines: result.lines.length, errors: errors.length },
        errors,
        lines: result.lines.slice(0, 100).map(lineDto),
      });
    }),
  ),

  http.post(
    '/api/catalog/imports',
    authed(async ({ db, request }) => {
      const form = await request.formData();
      const profileId = form.get('profileId');
      if (typeof profileId !== 'string' || profileId === '')
        return fieldError('profileId', 'Required');
      const profile = db.profiles.find((p) => p.id === profileId);
      if (profile === undefined) return notFound('Import profile');
      const file = form.get('file');
      const sha = file instanceof Blob ? await sha256(file) : '';
      const same = db.runs.find(
        (r) =>
          r.profileId === profileId &&
          r.profileVersion === profile.version &&
          r.sha256 === sha &&
          r.status === 'previewed',
      );
      if (same) return HttpResponse.json(publicRun(same));
      const { id, supplierId, version } = profile;
      const parsed = await parseSheet(profile.profile, file, { id, supplierId, version });
      if ('res' in parsed) return parsed.res;
      const { result, errors } = parsed;
      const base = db.books.find((b) => b.supplierId === supplierId && b.status === 'active');
      const diff = diffBooks(base?.lines.map(lineOf) ?? null, result.lines);
      const run: CatalogDb['runs'][number] = {
        id: crypto.randomUUID(),
        profileId,
        profileVersion: version,
        supplierId,
        fileName: file instanceof File ? file.name : 'sheet.csv',
        sha256: sha,
        status: 'previewed',
        createdAt: new Date().toISOString(),
        summary: { lines: result.lines.length, errors: errors.length },
        errors,
        diff: {
          added: diff.added.map(lineDto),
          removed: diff.removed.map(lineDto),
          changed: diff.changed.map((ch) => ({
            ...ch,
            from: money(ch.from),
            to: money(ch.to),
            pctBp: ch.pctBp.toString(),
          })),
          unchanged: diff.unchanged,
        },
        minBillable: result.minBillable ?? null,
        baseVersion: base?.version ?? null,
        basePriceBookId: base?.id ?? null,
        lines: result.lines.map(lineDto),
      };
      db.runs.push(run);
      return HttpResponse.json(publicRun(run), { status: 201 });
    }),
  ),

  http.get(
    '/api/catalog/imports',
    authed(({ db }) => HttpResponse.json(db.runs.toReversed().map(summaryOf))),
  ),

  http.post(
    '/api/catalog/imports/:id/commit',
    authed(async (c) => {
      const input = await body(c.request, CommitImportInputSchema.nullish());
      if (!input.ok) return input.res;
      const run = c.db.runs.find((r) => r.id === param(c));
      if (run === undefined) return notFound('Import run');
      if (run.status !== 'previewed') return conflict(`This import is already ${run.status}.`);
      const active = c.db.books.find(
        (b) => b.supplierId === run.supplierId && b.status === 'active',
      );
      if ((active?.id ?? null) !== run.basePriceBookId) {
        return conflict('The price book changed since this preview. Upload the sheet again.');
      }
      run.status = 'committed';
      const { added, removed, changed } = run.diff;
      const same = JSON.stringify(run.minBillable) === JSON.stringify(active?.minBillable ?? null);
      if (active && same && added.length + removed.length + changed.length === 0) {
        return HttpResponse.json({ priceBookId: active.id, version: active.version });
      }
      if (active) active.status = 'retired';
      const version =
        Math.max(
          0,
          ...c.db.books.filter((b) => b.supplierId === run.supplierId).map((b) => b.version),
        ) + 1;
      const book = {
        id: crypto.randomUUID(),
        supplierId: run.supplierId,
        version,
        status: 'active' as const,
        effectiveFrom: new Date(
          input.data?.effectiveFrom === undefined
            ? Date.now()
            : `${input.data.effectiveFrom}T00:00:00Z`,
        ).toISOString(),
        sourceImportRunId: run.id,
        minBillable: run.minBillable,
        lineCount: run.lines.length,
        lines: run.lines,
      };
      c.db.books.push(book);
      return HttpResponse.json({ priceBookId: book.id, version }, { status: 201 });
    }),
  ),

  http.post(
    '/api/catalog/imports/:id/discard',
    authed((c) => {
      const run = c.db.runs.find((r) => r.id === param(c));
      if (run === undefined) return notFound('Import run');
      if (run.status !== 'previewed') return conflict(`This import is already ${run.status}.`);
      run.status = 'discarded';
      return noContent();
    }),
  ),
];
