import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DxfPreviewSchema, ProblemSchema } from '@openglazier/contracts';
import { DESIGN_DEFAULT_RULES } from '@openglazier/core/design-modules';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { createFlatGlassService } from './service.js';

const IN = 8128;
let db: TestDb;
let t: DbTestApp;
let auth: Auth;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({
    method,
    url,
    cookies: auth.cookies,
    headers: auth.headers,
    ...(payload && { payload }),
  });
const paths = (res: { json: () => unknown }) =>
  ProblemSchema.parse(res.json()).errors.map((e) => e.path);

describe('DXF import profiles', () => {
  it('create 201 → list → PUT version 0 → version 1 → stale PUT 409 → DELETE 204 → 404', async () => {
    const created = await send('POST', '/api/dxf-import-profiles', {
      name: 'Flexijet mm',
      profile: { units: 'mm' },
    });
    expect(created.statusCode).toBe(201);
    const p = created.json<{ id: string; version: number; profile: { units: string } }>();
    expect([p.version, p.profile.units]).toEqual([0, 'mm']);
    expect(p.profile).toMatchObject({ joinToleranceTicks: 127, defaultRole: 'outline' }); // defaults stored
    const list = await send('GET', '/api/dxf-import-profiles');
    expect(list.json<{ id: string }[]>().map((x) => x.id)).toContain(p.id);
    const put = { name: 'Flexijet mm', profile: { units: 'in' }, version: 0 };
    const ok = await send('PUT', `/api/dxf-import-profiles/${p.id}`, put);
    expect([ok.statusCode, ok.json<{ version: number }>().version]).toEqual([200, 1]);
    expect((await send('PUT', `/api/dxf-import-profiles/${p.id}`, put)).statusCode).toBe(409);
    expect((await send('DELETE', `/api/dxf-import-profiles/${p.id}`)).statusCode).toBe(204);
    expect((await send('DELETE', `/api/dxf-import-profiles/${p.id}`)).statusCode).toBe(404);
  });

  it('a bad profile answers 400 at profile.joinToleranceTicks', async () => {
    const res = await send('POST', '/api/dxf-import-profiles', {
      name: 'Loose',
      profile: { joinToleranceTicks: 2033 },
    });
    expect([res.statusCode, paths(res)]).toEqual([400, ['profile.joinToleranceTicks']]);
  });

  it('a duplicate name answers 409', async () => {
    const body = { name: 'Proliner', profile: {} };
    expect((await send('POST', '/api/dxf-import-profiles', body)).statusCode).toBe(201);
    expect((await send('POST', '/api/dxf-import-profiles', body)).statusCode).toBe(409);
  });
});

describe('panel library', () => {
  const piece = {
    id: 'p1',
    qty: 2,
    shape: {
      kind: 'rect',
      width: { valueTicks: 24 * IN, accuracy: 'accurate' },
      height: { valueTicks: 36 * IN, accuracy: 'accurate' },
    },
    glass: { type: 'clear', thicknessTicks: 3048 },
    edgework: 'pencil',
    features: [{ kind: 'hole', id: 'h1', center: { x: 2 * IN, y: 2 * IN }, diameterTicks: IN / 2 }],
  };

  it('a piece with a 2-vertex straight custom ring answers 400 at piece.shape.outer.vertices', async () => {
    const res = await send('POST', '/api/panel-library', {
      name: 'Bad',
      piece: {
        ...piece,
        shape: {
          kind: 'custom',
          outer: {
            vertices: [
              { x: 0, y: 0, bulge: 0 },
              { x: IN, y: 0, bulge: 0 },
            ],
          },
        },
      },
    });
    expect([res.statusCode, paths(res)]).toEqual([400, ['piece.shape.outer.vertices']]);
  });

  it('a valid piece round-trips; PUT, stale PUT, DELETE', async () => {
    const created = await send('POST', '/api/panel-library', { name: 'Vanity mirror', piece });
    expect(created.statusCode).toBe(201);
    const item = created.json<{ id: string; piece: object }>();
    expect(item.piece).toMatchObject(piece);
    const [listed] = (await send('GET', '/api/panel-library')).json<{ piece: object }[]>();
    expect(listed?.piece).toEqual(item.piece);
    const put = { name: 'Vanity mirror', piece: { ...piece, qty: 1 }, version: 0 };
    expect((await send('PUT', `/api/panel-library/${item.id}`, put)).statusCode).toBe(200);
    expect((await send('PUT', `/api/panel-library/${item.id}`, put)).statusCode).toBe(409);
    expect((await send('DELETE', `/api/panel-library/${item.id}`)).statusCode).toBe(204);
  });
});

/** SYNTHETIC fixtures (fixtures/dxf/README.md); TODO(real-data): the owner's Flexijet exports. */
const fixture = (f: string) =>
  readFileSync(new URL(`../../../../../fixtures/dxf/${f}`, import.meta.url));
const boundary = 'dxf';
const form = (file: Buffer | undefined, profile = '{}') =>
  Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="profile"\r\n\r\n${profile}\r\n`,
    ),
    ...(file
      ? [
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="m.dxf"\r\nContent-Type: application/dxf\r\n\r\n`,
          ),
          file,
          Buffer.from('\r\n'),
        ]
      : []),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
const preview = (file: Buffer | undefined, profile?: string) =>
  t.app.inject({
    method: 'POST',
    url: '/api/dxf-imports/preview',
    cookies: auth.cookies,
    headers: { ...auth.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: form(file, profile),
  });
const problemCode = (res: { json: () => unknown }) => ProblemSchema.parse(res.json()).code;

describe('DXF preview', () => {
  it('lwpoly-arch-in.dxf → 1 piece cut 292608 × 536448; the file is stored under its sha256', async () => {
    const bytes = fixture('lwpoly-arch-in.dxf');
    const res = await preview(bytes);
    expect(res.statusCode).toBe(200);
    const p = DxfPreviewSchema.parse(res.json());
    const sha = createHash('sha256').update(bytes).digest('hex');
    expect(p.source).toEqual({ fileKey: sha, fileName: 'm.dxf' });
    expect(await t.deps.storage.head(sha)).toMatchObject({ bytes: bytes.byteLength });
    expect([p.units.used, p.pieces.length, p.diagnostics]).toEqual(['in', 1, []]);
    expect(p.input).toMatchObject({ mode: 'pieces', source: { kind: 'dxf', fileKey: sha } });
    expect(p.result?.panels.map((x) => x['cutSize'])).toEqual([
      { widthTicks: 292608, heightTicks: 536448 },
    ]);
  });

  it('"Create design": POST /api/designs with the preview input stores the preview resultHash', async () => {
    const p = DxfPreviewSchema.parse((await preview(fixture('lwpoly-arch-in.dxf'))).json());
    const res = await send('POST', '/api/designs', {
      moduleId: 'flat-glass',
      input: p.input,
      clientHash: p.resultHash,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      moduleId: 'flat-glass',
      resultHash: p.resultHash,
      clientHashMatches: true,
      rules: DESIGN_DEFAULT_RULES,
    });
  });

  it.each([
    ['corrupt-truncated.dxf', fixture('corrupt-truncated.dxf'), 'DXF_CORRUPT'],
    ['AC1032 bytes', Buffer.from('AC1032\u0000\u0000binary'), 'DXF_IS_DWG'],
  ])('%s → 422 %s', async (_, bytes, code) => {
    const res = await preview(bytes);
    expect([res.statusCode, problemCode(res)]).toEqual([422, code]);
  });

  it('vertical-plane-in.dxf (per-entity errors only) → 200, DXF_NOT_FLAT, input null', async () => {
    const p = DxfPreviewSchema.parse((await preview(fixture('vertical-plane-in.dxf'))).json());
    expect(p.diagnostics.map((d) => d.code)).toContain('DXF_NOT_FLAT');
    expect([p.input, p.result, p.resultHash]).toEqual([null, null, null]);
  });

  it('no file, or a profile that is not a profile → 400 at that field', async () => {
    const none = await preview(undefined);
    expect([none.statusCode, paths(none)]).toEqual([400, ['file']]);
    const bad = await preview(fixture('lwpoly-arch-in.dxf'), '{"units":"yd"}');
    expect([bad.statusCode, paths(bad)]).toEqual([400, ['profile.units']]);
    const junk = await preview(fixture('lwpoly-arch-in.dxf'), '{');
    expect([junk.statusCode, paths(junk)]).toEqual([400, ['profile']]);
  });

  it('a file over 10 MiB → 413', async () => {
    const res = await preview(Buffer.alloc(10 * 1024 * 1024 + 1, 0x20));
    expect([res.statusCode, problemCode(res)]).toEqual([413, 'REQUEST_REJECTED']);
  });

  it('a read over the time limit → CPU_TIMEOUT', async () => {
    const svc = createFlatGlassService({
      prisma: db.prisma,
      cpu: t.deps.cpu,
      storage: t.deps.storage,
      activeRules: () => Promise.resolve(DESIGN_DEFAULT_RULES),
      units: () => Promise.resolve('imperial'),
      timeoutMs: 1,
    });
    // 20 000 LINEs: far more than 1 ms of reading on any machine.
    const lines = Array.from(
      { length: 20_000 },
      (_, i) => `0\nLINE\n8\n0\n10\n${String(i)}\n20\n0\n11\n${String(i)}\n21\n1\n`,
    );
    const bytes = Buffer.from(`0\nSECTION\n2\nENTITIES\n${lines.join('')}0\nENDSEC\n0\nEOF\n`);
    await expect(svc.preview({ fileName: 'm.dxf', bytes }, '{}')).rejects.toMatchObject({
      code: 'CPU_TIMEOUT',
      status: 422,
    });
  });
});
