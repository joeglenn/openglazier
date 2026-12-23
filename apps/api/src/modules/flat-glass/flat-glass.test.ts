import { ProblemSchema } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';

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
