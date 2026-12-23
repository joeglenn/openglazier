import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../db/test-db.js';
import { buildDbTestApp, seedOwner, type DbTestApp } from '../../test-app.js';
import { randomBytes } from 'node:crypto';
import { csrfFor } from '../../modules/account/sessions.js';
import { hashToken } from '../../modules/sales/index.js';
import { FIELD_PREFIX, PUBLIC_ROUTES } from './auth-hook.js';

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

  it('a crew device is 401 on every route outside /api/field/ (Review Focus 1)', async () => {
    const crew = await db.prisma.crewMember.create({ data: { name: 'Sweep', color: '#123456' } });
    const token = randomBytes(32).toString('base64url');
    await db.prisma.fieldDevice.create({
      data: {
        crewMemberId: crew.id,
        tokenHash: hashToken(token),
        label: 'test',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const device = { cookies: { og_field: token }, headers: { 'x-csrf-token': csrfFor(token) } };
    // The control: the same cookie is a valid device on a field route.
    const me = await t.app.inject({ url: '/api/field/me', ...device });
    expect(me.statusCode).toBe(200);
    const office = t.routes.filter(
      (r) => !PUBLIC_ROUTES.has(key(r)) && !r.url.startsWith(FIELD_PREFIX),
    );
    expect(office.map(key)).toContain('GET /api/jobs/:id/costing');
    for (const r of office) {
      const res = await t.app.inject({
        method: r.method,
        url: r.url.replace(/:(\w+)/g, 'x'),
        ...device,
      });
      expect([key(r), res.statusCode]).toEqual([key(r), 401]);
    }
  });

  it('PUBLIC_ROUTES lists only routes that exist', () => {
    const all = t.routes.map(key);
    for (const p of PUBLIC_ROUTES) expect(all).toContain(p);
  });
});
