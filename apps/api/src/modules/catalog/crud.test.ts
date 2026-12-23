import { ProblemSchema } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';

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

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({
    method,
    url,
    cookies: auth.cookies,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });

describe('catalogue CRUD', () => {
  it('creates, lists, updates (version check) and deletes a supplier', async () => {
    const created = await req('POST', '/api/catalog/suppliers', {
      name: 'Example Glass Ltd',
      kind: 'glass',
    });
    expect(created.statusCode).toBe(201);
    const s = created.json<{ id: string; version: number; leadDays: number }>();
    expect(s).toMatchObject({ version: 0, leadDays: 0, emailOrders: null });

    expect((await req('GET', '/api/catalog/suppliers')).json()).toContainEqual(s);
    const dup = await req('POST', '/api/catalog/suppliers', {
      name: 'Example Glass Ltd',
      kind: 'both',
    });
    expect([dup.statusCode, dup.json<{ code: string }>().code]).toEqual([409, 'CONFLICT']);

    const body = { name: 'Example Glass Ltd', kind: 'both', leadDays: 3 };
    const updated = await req('PUT', `/api/catalog/suppliers/${s.id}`, { ...body, version: 0 });
    expect([updated.statusCode, updated.json()]).toEqual([
      200,
      expect.objectContaining({ kind: 'both', leadDays: 3, version: 1 }),
    ]);
    const stale = await req('PUT', `/api/catalog/suppliers/${s.id}`, { ...body, version: 0 });
    expect([stale.statusCode, stale.json<{ code: string }>().code]).toEqual([409, 'CONFLICT']);

    expect((await req('DELETE', `/api/catalog/suppliers/${s.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/catalog/suppliers/${s.id}`)).statusCode).toBe(404);
  });

  it('rejects a glass product with thicknessTicks 0 or a fraction', async () => {
    const { id } = (
      await req('POST', '/api/catalog/suppliers', { name: 'Thickness Test', kind: 'glass' })
    ).json<{ id: string }>();
    for (const thicknessTicks of [0, 3048.5]) {
      const res = await req('POST', '/api/catalog/glass-products', {
        supplierId: id,
        glassType: 'clear',
        thicknessTicks,
      });
      expect(res.statusCode).toBe(400);
      expect(ProblemSchema.parse(res.json()).errors[0]?.path).toBe('thicknessTicks');
    }
    const ok = await req('POST', '/api/catalog/glass-products', {
      supplierId: id,
      glassType: 'clear',
      thicknessTicks: 3048,
    });
    expect(ok.statusCode).toBe(201);
    // A supplier with products cannot be deleted out from under them.
    expect((await req('DELETE', `/api/catalog/suppliers/${id}`)).statusCode).toBe(409);
  });

  it('GST 5% exists after migrate, and tax codes are editable', async () => {
    const codes = (await req('GET', '/api/settings/tax-codes')).json<
      { id: string; code: string; rateBp: string; version: number }[]
    >();
    const gst = codes.find((c) => c.code === 'GST');
    expect(gst).toMatchObject({ code: 'GST', rateBp: '500', active: true });
    const pst = await req('POST', '/api/settings/tax-codes', {
      code: 'PST-BC',
      name: 'BC PST 7%',
      rateBp: '700',
    });
    expect([pst.statusCode, pst.json()]).toEqual([201, expect.objectContaining({ rateBp: '700' })]);
    const off = await req('PUT', `/api/settings/tax-codes/${gst?.id ?? ''}`, {
      code: 'GST',
      name: 'GST 5%',
      rateBp: '500',
      active: false,
      version: gst?.version,
    });
    expect(off.json()).toMatchObject({ active: false, version: 1 });
  });

  it('price books are read-only: there is no PUT', async () => {
    expect((await req('GET', '/api/catalog/price-books')).json()).toEqual([]);
    const res = await req('PUT', '/api/catalog/price-books/x', {});
    expect(res.statusCode).toBe(404);
  });
});
