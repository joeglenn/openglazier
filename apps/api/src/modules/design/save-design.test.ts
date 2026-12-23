import type { DesignCreate } from '@openglazier/contracts';
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_RULES, resultHash, type RuleSet } from '@openglazier/core/design-engine';
import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  solveById,
  TEMPLATE_20x30,
} from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import { SAMPLE_BOOK, type PriceBook, type PriceOptions } from '@openglazier/pricing';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CpuTimeoutError, type CpuPool } from '../../shared/cpu/cpu-pool.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { createDesignRepo, createDesignService } from './index.js';

const IN = 8128;
const OPTS: PriceOptions = {
  strategy: { kind: 'cost-plus', markupBp: 5_000n },
  minMarginBp: 2_500n,
  labourRatePerHour: Money.cents(8_500n),
};
const CTX = { rules: DEFAULT_RULES, catalog: { cutouts: new Map(), hardware: new Map() } };
const HASH_20x30 = resultHash(
  solveById('test-panel', TEMPLATE_20x30, { ...CTX, units: 'imperial' }),
);

const logs: string[] = [];
let db: TestDb;
let t: DbTestApp;
let auth: Auth;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { log: pino({ level: 'warn' }, { write: (s) => logs.push(s) }) });
  auth = await completeSetup(t);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const send = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, app = t.app) =>
  app.inject({
    method,
    url,
    cookies: auth.cookies,
    headers: auth.headers,
    ...(payload && { payload }),
  });
const create = async (input: object = TEMPLATE_20x30) => {
  const res = await send('POST', '/api/designs', { moduleId: 'test-panel', input });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string; version: number; resultHash: string }>();
};

describe('design context', () => {
  it('create stores input, result, result_hash, module_version, the rules snapshot and revision 0', async () => {
    const { id } = await create();
    const row = await db.prisma.design.findUniqueOrThrow({
      where: { id },
      include: { revisions: true },
    });
    expect([row.input, row.resultHash, row.moduleVersion, row.rules, row.version]).toEqual([
      TEMPLATE_20x30,
      HASH_20x30,
      1,
      DESIGN_DEFAULT_RULES, // the seeded active rules: the defaults plus every module's params
      0,
    ]);
    expect(row.result).toMatchObject({ panels: [{ cutSize: { widthTicks: 20 * IN } }] });
    expect(row.revisions.map((r) => [r.version, r.resultHash])).toEqual([[0, HASH_20x30]]);
  });

  it('a shower saves with the result the browser computed (same rules and catalogue)', async () => {
    const [t1] = DESIGN_MODULES.shower.templates();
    if (!t1) throw new Error('no shower template');
    const clientHash = resultHash(
      solveById('shower', t1.input, {
        rules: SHOWER_DEFAULT_RULES,
        catalog: GENERIC_SHOWER_CATALOG,
        units: 'imperial',
      }),
    );
    const res = await send('POST', '/api/designs', {
      moduleId: 'shower',
      input: t1.input,
      clientHash,
    });
    expect([res.statusCode, res.json<{ clientHashMatches: boolean }>().clientHashMatches]).toEqual([
      201,
      true,
    ]);
  });

  it('a stale version → 409 CONFLICT; the current one saves revision 1', async () => {
    const { id } = await create();
    const input = { ...TEMPLATE_20x30, widthTicks: 21 * IN };
    const ok = await send('PUT', `/api/designs/${id}`, { version: 0, input });
    expect([ok.statusCode, ok.json<{ version: number }>().version]).toEqual([200, 1]);
    const stale = await send('PUT', `/api/designs/${id}`, { version: 0, input });
    expect([stale.statusCode, stale.json<{ code: string }>().code]).toEqual([409, 'CONFLICT']);
    expect(await db.prisma.designRevision.count({ where: { designId: id } })).toBe(2);
  });

  it('two racing writes of the same version: one wins, one gets 409', async () => {
    const { id } = await create();
    const put = (w: number) =>
      send('PUT', `/api/designs/${id}`, {
        version: 0,
        input: { ...TEMPLATE_20x30, widthTicks: w * IN },
      });
    const codes = (await Promise.all([put(22), put(23)])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
  });

  it('a client hash that differs is logged and the server result wins', async () => {
    const { id } = await create();
    const bad = await send('POST', `/api/designs/${id}/solve`, { clientHash: '0000000000000000' });
    expect(bad.json()).toMatchObject({ resultHash: HASH_20x30, clientHashMatches: false });
    expect(logs.join('')).toContain(`"serverHash":"${HASH_20x30}"`);
    const good = await send('POST', `/api/designs/${id}/solve`, { clientHash: HASH_20x30 });
    expect(good.json()).toMatchObject({ clientHashMatches: true, version: 0 }); // nothing moved, nothing written
  });

  it('pins the rules: a saved design re-solves with its snapshot after the defaults change', async () => {
    const { id: actor } = await db.prisma.user.findFirstOrThrow();
    let active: RuleSet = DEFAULT_RULES;
    const designs = createDesignService({
      repo: createDesignRepo(db.prisma),
      cpu: t.deps.cpu,
      log: t.deps.log,
      activeRules: () => Promise.resolve(active),
      activeBooks: () => Promise.resolve([]),
      priceOptions: () => Promise.resolve(OPTS),
      units: () => Promise.resolve('imperial'),
    });
    const input = { ...TEMPLATE_20x30, widthTicks: 100 * IN };
    const oven = (d: { result: { diagnostics: readonly { code: string }[] } }) =>
      d.result.diagnostics.some((x) => x.code === 'PANEL_EXCEEDS_OVEN');
    const saved = await designs.create({ moduleId: 'test-panel', input }, actor);
    active = {
      ...DEFAULT_RULES,
      validation: { ...DEFAULT_RULES.validation, ovenMaxLongTicks: 90 * IN },
    };

    const resolved = await designs.solve(saved.id, undefined, actor);
    const updated = await designs.update(saved.id, { version: 0, input }, actor);
    const fresh = await designs.create({ moduleId: 'test-panel', input }, actor);
    expect([oven(saved), oven(resolved), resolved.resultHash, oven(updated), oven(fresh)]).toEqual([
      false,
      false,
      saved.resultHash,
      false,
      true,
    ]);
  });

  it('a design saved by shower v1 re-solves with its pinned rules and records the module version', async () => {
    const knee = DESIGN_MODULES.shower.templates().find((x) => x.id === 'knee-wall-notched');
    if (!knee) throw new Error('no knee-wall template');
    const res = await send('POST', '/api/designs', { moduleId: 'shower', input: knee.input });
    const { id } = res.json<{ id: string }>();
    // As v1 stored it: its own (wider-gap) rules snapshot, the v1 hash and module version 1.
    const pinned = {
      ...SHOWER_DEFAULT_RULES,
      params: { ...SHOWER_DEFAULT_RULES.params, 'shower.kneeWallGapTicks': IN / 2 },
    };
    await db.prisma.design.update({
      where: { id },
      data: { rules: pinned, moduleVersion: 1, resultHash: '848530db4e336d70' },
    });
    const solved = await send('POST', `/api/designs/${id}/solve`, {});
    const expected = resultHash(
      solveById('shower', knee.input, {
        rules: pinned,
        catalog: GENERIC_SHOWER_CATALOG,
        units: 'imperial',
      }),
    );
    const moduleVersion = DESIGN_MODULES.shower.version;
    expect(solved.json()).toMatchObject({ version: 1, moduleVersion, resultHash: expected });
    const revision = await db.prisma.designRevision.findFirstOrThrow({
      where: { designId: id, version: 1 },
    });
    expect([revision.moduleVersion, revision.resultHash]).toEqual([moduleVersion, expected]);
  });

  it('a design pinned before 0008b (no transom head gap) solves at its own rules version', async () => {
    const steam = DESIGN_MODULES.shower.templates().find((x) => x.id === 'steam-transom-operable');
    if (!steam) throw new Error('no steam template');
    const res = await send('POST', '/api/designs', { moduleId: 'shower', input: steam.input });
    const { id } = res.json<{ id: string }>();
    const added = ['door-top', 'door-header', 'panel-top', 'panel-bottom'];
    const params = Object.fromEntries(
      Object.entries(DESIGN_DEFAULT_RULES.params).filter(
        ([k]) => k !== 'shower.transomHeadGapTicks',
      ),
    );
    const v1 = {
      ...DESIGN_DEFAULT_RULES,
      version: 1,
      deductions: DESIGN_DEFAULT_RULES.deductions.filter((d) => !added.includes(d.junction)),
      params,
    };
    await db.prisma.design.update({ where: { id }, data: { rules: v1 } });
    const solved = await send('POST', `/api/designs/${id}/solve`, {});
    const result = solved.json<{
      result: { diagnostics: { code: string }[]; panels: { id: string; cutSize: object }[] };
      price: object;
    }>().result;
    expect(result.diagnostics.map((d) => d.code)).not.toContain('RULE_MISSING');
    // Version 1 had no panel-bottom gap: the fixed panel keeps its 72" height.
    expect(result.panels.find((p) => p.id === 'p1')?.cutSize).toEqual({
      widthTicks: 35.25 * IN,
      heightTicks: 72 * IN,
    });
  });

  it("pins the price books at creation: a later book never moves a saved design's price", async () => {
    const { id: actor } = await db.prisma.user.findFirstOrThrow();
    const priced = (cents: bigint): PriceBook => ({
      ...SAMPLE_BOOK,
      id: `book-${String(cents)}`,
      lines: SAMPLE_BOOK.lines.map((l) => ({ ...l, cost: Money.cents(cents) })),
    });
    let books: PriceBook[] = [];
    const designs = createDesignService({
      repo: createDesignRepo(db.prisma),
      cpu: t.deps.cpu,
      log: t.deps.log,
      activeRules: () => Promise.resolve(SHOWER_DEFAULT_RULES),
      activeBooks: () => Promise.resolve(books),
      priceOptions: () => Promise.resolve(OPTS),
      units: () => Promise.resolve('imperial'),
    });
    const [t1] = DESIGN_MODULES.shower.templates();
    if (!t1) throw new Error('no shower template');
    const input = t1.input as unknown as DesignCreate['input']; // ShowerInput is plain JSON
    const sample = await designs.create({ moduleId: 'shower', input }, actor);
    books = [priced(100n)];
    const owned = await designs.create({ moduleId: 'shower', name: 'Smith ensuite', input }, actor);
    books = [priced(999n)];
    const later = await designs.update(owned.id, { version: 0, input }, actor);
    const again = await designs.get(sample.id);
    expect(sample.price.diagnostics.map((d) => d.code)).toEqual(['CATALOG_SAMPLE']);
    expect([again.price, later.price]).toEqual([sample.price, owned.price]);
    expect(owned.price.diagnostics).toEqual([]);
    expect(owned.price.sell).not.toEqual(sample.price.sell);
    expect([owned.name, later.name, sample.name]).toEqual([
      'Smith ensuite',
      'Smith ensuite',
      'Untitled design',
    ]);
    const renamed = await designs.update(
      owned.id,
      { version: 1, name: 'Smith main bath', input },
      actor,
    );
    const row = (await designs.list(false)).find((d) => d.id === owned.id);
    expect([renamed.name, row?.name, row?.sell]).toEqual([
      'Smith main bath',
      'Smith main bath',
      owned.price.sell,
    ]);
  });

  it('a solve that times out → 422 DESIGN_TIMEOUT problem+json', async () => {
    const slow: CpuPool = {
      run: () => Promise.reject(new CpuTimeoutError('design.solve', 5_000)),
      destroy: () => Promise.resolve(),
    };
    const s = await buildDbTestApp(db, { cpu: slow });
    try {
      const r = await send(
        'POST',
        '/api/designs',
        { moduleId: 'test-panel', input: TEMPLATE_20x30 },
        s.app,
      );
      expect([r.statusCode, r.json<{ code: string }>().code]).toEqual([422, 'DESIGN_TIMEOUT']);
    } finally {
      await s.close();
    }
  });

  it('draws the stored result as SVG and DXF in the CpuPool', async () => {
    const { id } = await create();
    const svg = await send('GET', `/api/designs/${id}/drawing.svg`);
    expect([svg.statusCode, svg.headers['content-type']]).toEqual([200, 'image/svg+xml']);
    expect(svg.body).toContain('>20"<');
    expect(svg.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await send('GET', `/api/designs/${id}/drawing.svg?panel=nope`)).statusCode).toBe(404);
    const dxf = await send('GET', `/api/designs/${id}/drawing.dxf`);
    expect([dxf.statusCode, dxf.headers['content-disposition']]).toEqual([
      200,
      `attachment; filename="design-${id}.dxf"`,
    ]);
    expect(dxf.body).toContain('LWPOLYLINE');
  });

  // Seeds the SAMPLE catalogue (an active Prairie book) into the shared database; no later test prices.
  it('a design created once a price book is active is priced from it: no CATALOG_SAMPLE, but SAMPLE_PRICE', async () => {
    await seedSampleCatalog(db.prisma);
    const res = await send('POST', '/api/designs', {
      moduleId: 'test-panel',
      input: TEMPLATE_20x30,
    });
    const { price } = res.json<{
      price: { diagnostics: { code: string; severity: string }[]; warnings: { key?: string }[] };
    }>();
    // The seeded books belong to SAMPLE suppliers.
    expect(price.diagnostics.map((d) => [d.severity, d.code])).toEqual([
      ['warning', 'SAMPLE_PRICE'],
    ]);
    // Prairie prices every line the 20" × 30" test panel needs.
    expect(price.warnings).toEqual([]);
  });

  it('an invalid input is stored with INPUT_INVALID diagnostics, not refused', async () => {
    const { id } = await create({ widthTicks: -1 });
    const got = await send('GET', `/api/designs/${id}`);
    const { result } = got.json<{
      result: { panels: unknown[]; diagnostics: { code: string }[] };
    }>();
    expect([result.panels, result.diagnostics[0]?.code]).toEqual([[], 'INPUT_INVALID']);
  });
});

describe('layering', () => {
  it('importing design-modules from interface/ fails depcheck (routes-no-solve)', async () => {
    const root = fileURLToPath(new URL('../../../../../', import.meta.url));
    const probe = 'apps/api/src/modules/design/interface/depcheck-probe.ts';
    await writeFile(`${root}${probe}`, "export * from '@openglazier/core/design-modules';\n");
    try {
      const run = promisify(execFile)(
        `${root}node_modules/.bin/depcruise`,
        ['--config', '.dependency-cruiser.cjs', probe],
        { cwd: root },
      );
      const failed: unknown = await run.then(
        () => null,
        (err: unknown) => err,
      );
      expect(failed).toHaveProperty('stdout', expect.stringContaining('routes-no-solve'));
    } finally {
      await rm(`${root}${probe}`);
    }
  });
});
