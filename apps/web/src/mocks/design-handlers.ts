import {
  DesignCreateSchema,
  DesignSolveSchema,
  DesignUpdateSchema,
  type Design,
} from '@openglazier/contracts';
import { RuleSet, resultHash } from '@openglazier/core/design-engine';
import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  solveById,
} from '@openglazier/core/design-modules';
import { drawPanelSvg, writeDxf } from '@openglazier/render';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { z } from 'zod';
import { guard, problem } from './catalog-handlers.js';
import { loadDb } from './db.js';

/**
 * Stateful MSW mock of docs/contracts/design.md v1. It "solves on the server" with the same core
 * code and context the api uses (the design's rules snapshot, the generic shower catalogue).
 */

const KEY = 'og-mock-designs';
type Stored = Omit<Design, 'clientHashMatches'>;
const load = (): Record<string, Stored> =>
  JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Stored>;
const store = (d: Stored) => {
  localStorage.setItem(KEY, JSON.stringify({ ...load(), [d.id]: d }));
};

function solve(moduleId: Design['moduleId'], input: Design['input'], rules: Design['rules']) {
  const ctx = {
    rules: RuleSet.parse(rules),
    catalog: GENERIC_SHOWER_CATALOG,
    units: loadDb().company.units,
  };
  const result = solveById(moduleId, input, ctx);
  return {
    input,
    result: result as unknown as Design['result'],
    resultHash: resultHash(result),
    moduleVersion: DESIGN_MODULES[moduleId].version,
  };
}

const withParity = (d: Stored, clientHash: string | undefined): Design =>
  clientHash === undefined ? d : { ...d, clientHashMatches: clientHash === d.resultHash };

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

type Params = Record<string, string | readonly string[] | undefined>;
/** Guarded, with `:id` checked as the api does (uuid → else 400, unknown → 404). */
function withDesign(fn: (d: Stored, request: Request) => Promise<Response> | Response) {
  return async ({ request, params }: { request: Request; params: Params }) => {
    const refused = guard(request);
    if (refused) return refused;
    const id = String(params['id']);
    if (!z.uuid().safeParse(id).success)
      return problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
        { path: 'id', message: 'Invalid UUID', code: 'invalid_format' },
      ]);
    const d = load()[id];
    return d ? fn(d, request) : problem(404, 'NOT_FOUND', `Design ${id} not found`);
  };
}

const stale = () => problem(409, 'CONFLICT', 'This design was changed on another device');
const now = () => new Date().toISOString();

export const designHandlers: HttpHandler[] = [
  http.get('/api/designs', ({ request }) => {
    const refused = guard(request);
    if (refused) return refused;
    const rows = Object.values(load()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return HttpResponse.json(
      rows.map(({ id, version, moduleId, moduleVersion, resultHash: h, updatedAt }) => ({
        id,
        version,
        moduleId,
        moduleVersion,
        resultHash: h,
        updatedAt,
      })),
    );
  }),

  http.post('/api/designs', async ({ request }) => {
    const refused = guard(request);
    if (refused) return refused;
    const b = await body(request, DesignCreateSchema);
    if (!b.ok) return b.res;
    const rules = SHOWER_DEFAULT_RULES; // the seeded active rules, as in apps/api
    const at = now();
    const d: Stored = {
      id: crypto.randomUUID(),
      version: 0,
      moduleId: b.data.moduleId,
      rules,
      ...solve(b.data.moduleId, b.data.input, rules),
      createdAt: at,
      updatedAt: at,
    };
    store(d);
    return HttpResponse.json(withParity(d, b.data.clientHash), { status: 201 });
  }),

  http.get(
    '/api/designs/:id',
    withDesign((d) => HttpResponse.json(d)),
  ),

  http.put(
    '/api/designs/:id',
    withDesign(async (d, request) => {
      const b = await body(request, DesignUpdateSchema);
      if (!b.ok) return b.res;
      if (b.data.version !== d.version) return stale();
      const next = {
        ...d,
        ...solve(d.moduleId, b.data.input, d.rules),
        version: d.version + 1,
        updatedAt: now(),
      };
      store(next);
      return HttpResponse.json(withParity(next, b.data.clientHash));
    }),
  ),

  http.post(
    '/api/designs/:id/solve',
    withDesign(async (d, request) => {
      const b = await body(request, DesignSolveSchema);
      if (!b.ok) return b.res;
      const solved = solve(d.moduleId, d.input, d.rules);
      const moved = solved.resultHash !== d.resultHash || solved.moduleVersion !== d.moduleVersion;
      const next = moved ? { ...d, ...solved, version: d.version + 1, updatedAt: now() } : d;
      if (moved) store(next);
      return HttpResponse.json(withParity(next, b.data.clientHash));
    }),
  ),

  http.get(
    '/api/designs/:id/drawing.svg',
    withDesign((d, request) => {
      const want = new URL(request.url).searchParams.get('panel');
      const panels = d.result.panels as unknown as Parameters<typeof drawPanelSvg>[0][];
      const panel = want === null ? panels[0] : panels.find((p) => p.id === want);
      if (!panel) return problem(404, 'NOT_FOUND', `Panel ${want ?? ''} not found`);
      const svg = drawPanelSvg(panel, { units: loadDb().company.units, showCutouts: true });
      return new HttpResponse(svg, { headers: { 'content-type': 'image/svg+xml' } });
    }),
  ),

  http.get(
    '/api/designs/:id/drawing.dxf',
    withDesign((d) => {
      const panels = d.result.panels as unknown as Parameters<typeof writeDxf>[0];
      return new HttpResponse(writeDxf(panels, { includeCutouts: true }), {
        headers: {
          'content-type': 'application/dxf',
          'content-disposition': `attachment; filename="design-${d.id}.dxf"`,
        },
      });
    }),
  ),
];
