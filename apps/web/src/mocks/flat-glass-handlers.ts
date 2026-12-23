import {
  DXF_MAX_BYTES,
  DxfImportProfileInputSchema,
  PanelLibraryItemInputSchema,
} from '@openglazier/contracts';
import { resultHash } from '@openglazier/core/design-engine';
import {
  DESIGN_DEFAULT_RULES,
  GENERIC_SHOWER_CATALOG,
  Piece,
  flatInputFromImport,
  solveById,
} from '@openglazier/core/design-modules';
import { DxfImportProfile, DxfReadError, readDxf } from '@openglazier/render';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { z } from 'zod';
import { guard, problem } from './catalog-handlers.js';
import { loadDb } from './db.js';

/**
 * Stateful MSW mock of docs/contracts/flat-glass.md v1. The preview runs the real `readDxf` and
 * the solve the api's `dxf.import` CpuPool task runs, with the api's active rules, so its
 * previews (and their hashes) are the real ones.
 */

const KEY = 'og-mock-flat-glass';
interface Row {
  id: string;
  version: number;
  name: string;
  [field: string]: unknown;
}
type Rows = Record<'profiles' | 'panels', Row[]>;
const load = (): Rows =>
  JSON.parse(localStorage.getItem(KEY) ?? '{"profiles":[],"panels":[]}') as Rows;
const save = (rows: Rows) => {
  localStorage.setItem(KEY, JSON.stringify(rows));
};

const issues = (e: z.ZodError, under: string[] = []) =>
  e.issues.map((i) => ({
    path: [...under, ...i.path.map(String)].join('.'),
    message: i.message,
    code: i.code,
  }));
const invalid = (errors: object[]) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', errors);

/** GET/POST/PUT/DELETE on one resource, as the api's crudRoutes + resource() answer them. */
function crud(
  path: string,
  table: keyof Rows,
  entity: string,
  input: z.ZodObject,
  field: 'profile' | 'piece',
  schema: z.ZodType,
): HttpHandler[] {
  /** The body's `field` parsed with its defaults, or the 400 the api sends. */
  async function read(request: Request, update: boolean) {
    const shape = update ? input.extend({ version: z.int() }) : input;
    const b = shape.safeParse(await request.json().catch(() => undefined));
    if (!b.success) return { res: invalid(issues(b.error)) };
    const inner = schema.safeParse(b.data[field]);
    if (!inner.success) return { res: invalid(issues(inner.error, [field])) };
    const data = b.data as { name: string; version?: number };
    return { name: data.name, version: data.version, value: inner.data };
  }
  const taken = (rows: Row[], name: string, id?: string) =>
    rows.some((r) => r.name === name && r.id !== id);
  const byId = (request: Request, id: unknown) => {
    const refused = guard(request);
    if (refused) return { res: refused };
    if (!z.uuid().safeParse(id).success)
      return { res: invalid([{ path: 'id', message: 'Invalid UUID', code: 'invalid_format' }]) };
    const rows = load();
    const row = rows[table].find((r) => r.id === id);
    return row
      ? { rows, row }
      : { res: problem(404, 'NOT_FOUND', `${entity} ${String(id)} not found`) };
  };
  return [
    http.get(path, ({ request }) => {
      const refused = guard(request);
      if (refused) return refused;
      return HttpResponse.json(load()[table].toSorted((a, b) => a.name.localeCompare(b.name)));
    }),
    http.post(path, async ({ request }) => {
      const refused = guard(request);
      if (refused) return refused;
      const b = await read(request, false);
      if ('res' in b) return b.res;
      const rows = load();
      if (taken(rows[table], b.name)) return problem(409, 'CONFLICT', `${entity} name is taken`);
      const row = { id: crypto.randomUUID(), version: 0, name: b.name, [field]: b.value };
      rows[table].push(row);
      save(rows);
      return HttpResponse.json(row, { status: 201 });
    }),
    http.put(`${path}/:id`, async ({ request, params }) => {
      const found = byId(request, params['id']);
      if ('res' in found) return found.res;
      const b = await read(request, true);
      if ('res' in b) return b.res;
      const { rows, row } = found;
      if (b.version !== row.version || taken(rows[table], b.name, row.id))
        return problem(409, 'CONFLICT', `${entity} was changed by someone else; reload it.`);
      const next = { ...row, name: b.name, [field]: b.value, version: row.version + 1 };
      rows[table] = rows[table].map((r) => (r.id === row.id ? next : r));
      save(rows);
      return HttpResponse.json(next);
    }),
    http.delete(`${path}/:id`, ({ request, params }) => {
      const found = byId(request, params['id']);
      if ('res' in found) return found.res;
      const { rows, row } = found;
      rows[table] = rows[table].filter((r) => r.id !== row.id);
      save(rows);
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export const flatGlassHandlers: HttpHandler[] = [
  ...crud(
    '/api/dxf-import-profiles',
    'profiles',
    'DXF import profile',
    DxfImportProfileInputSchema,
    'profile',
    DxfImportProfile,
  ),
  ...crud(
    '/api/panel-library',
    'panels',
    'Library panel',
    PanelLibraryItemInputSchema,
    'piece',
    Piece,
  ),

  http.post('/api/dxf-imports/preview', async ({ request }) => {
    const refused = guard(request);
    if (refused) return refused;
    const form = await request.formData();
    const file = form.get('file');
    const field = (path: string, message: string) => invalid([{ path, message, code: 'custom' }]);
    // Not `instanceof Blob`: under vitest's jsdom the body's File is Node's.
    if (file === null || typeof file === 'string' || file.size === 0)
      return field('file', 'Choose a file');
    if (file.size > DXF_MAX_BYTES)
      return problem(413, 'REQUEST_REJECTED', 'The file is larger than 10 MiB');
    const text = form.get('profile');
    if (typeof text !== 'string' || text === '') return field('profile', 'Required');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return field('profile', 'Not valid JSON');
    }
    const profile = DxfImportProfile.safeParse(json);
    if (!profile.success) return invalid(issues(profile.error, ['profile']));

    const bytes = await file.arrayBuffer();
    const source = {
      fileKey: hex(await crypto.subtle.digest('SHA-256', bytes)),
      fileName: file.name.slice(0, 255) || 'upload.dxf',
    };
    let preview;
    try {
      preview = readDxf(new TextDecoder('utf-8').decode(bytes), profile.data);
    } catch (err) {
      if (err instanceof DxfReadError) return problem(422, err.code, err.message);
      throw err;
    }
    // The api's dxf.import task, step for step.
    if (preview.pieces.length === 0 || preview.diagnostics.some((d) => d.severity === 'error'))
      return HttpResponse.json({ ...preview, source, input: null, result: null, resultHash: null });
    const { glass, edgework } = profile.data;
    const input = flatInputFromImport(preview.pieces, {
      glass,
      edgework,
      source: { kind: 'dxf', ...source },
    });
    const ctx = {
      rules: DESIGN_DEFAULT_RULES,
      catalog: GENERIC_SHOWER_CATALOG,
      units: loadDb().company.units,
    };
    const result = solveById('flat-glass', input, ctx);
    return HttpResponse.json({ ...preview, source, input, result, resultHash: resultHash(result) });
  }),
];
