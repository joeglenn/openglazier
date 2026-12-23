import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../db/test-db.js';
import { buildDbTestApp, seedOwner, type DbTestApp } from '../../test-app.js';
import { PUBLIC_ROUTES } from './auth-hook.js';

let db: TestDb;
let t: DbTestApp;
beforeAll(async () => {
  db = await startTestDb();
  await seedOwner(db.prisma);
  t = await buildDbTestApp(db);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const key = (r: { method: string; url: string }) => `${r.method} ${r.url}`;

describe('route table', () => {
  it('every route outside PUBLIC_ROUTES returns 401 without a session', async () => {
    const protectedRoutes = t.routes.filter((r) => !PUBLIC_ROUTES.has(key(r)));
    expect(protectedRoutes.map(key)).toContain('GET /api/auth/me');
    for (const r of protectedRoutes) {
      const res = await t.app.inject({ method: r.method, url: r.url.replace(/:(\w+)/g, 'x') });
      expect([key(r), res.statusCode]).toEqual([key(r), 401]);
    }
  });

  it('PUBLIC_ROUTES lists only routes that exist', () => {
    const all = t.routes.map(key);
    for (const p of PUBLIC_ROUTES) expect(all).toContain(p);
  });
});
