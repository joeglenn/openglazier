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

  it('item categories: 5 SYNTHETIC seeds, CRUD with unique field keys, a PNG image', async () => {
    const seeded = (await req('GET', '/api/catalog/item-categories')).json<{ name: string }[]>();
    expect(seeded.map((c) => c.name)).toContain('Framed shower');
    expect(seeded).toHaveLength(5);
    const fields = [{ key: 'width', label: 'Width', type: 'length' }];
    const made = await req('POST', '/api/catalog/item-categories', { name: 'Tabletop', fields });
    expect([made.statusCode, made.json()]).toEqual([
      201,
      expect.objectContaining({ name: 'Tabletop', fields, imageUrl: null, version: 0 }),
    ]);
    const dupKeys = await req('POST', '/api/catalog/item-categories', {
      name: 'Dup',
      fields: [...fields, ...fields],
    });
    expect(dupKeys.statusCode).toBe(400);
    const { id } = made.json<{ id: string }>();
    const boundary = 'b';
    const upload = (bytes: Buffer) =>
      t.app.inject({
        method: 'PUT',
        url: `/api/catalog/item-categories/${id}/image`,
        cookies: auth.cookies,
        headers: { ...auth.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const img = await upload(png);
    expect([img.statusCode, img.json<{ imageUrl: string }>().imageUrl]).toEqual([
      200,
      expect.stringMatching(/^\/api\/files\//),
    ]);
    // A served file can never run as a page of ours (spec §6 item 8).
    const file = await t.app.inject({ url: img.json<{ imageUrl: string }>().imageUrl });
    expect([file.statusCode, file.headers['content-security-policy']]).toEqual([
      200,
      "default-src 'none'; sandbox",
    ]);
    expect((await upload(Buffer.from('<svg/>'))).statusCode).toBe(400);
    expect((await req('DELETE', `/api/catalog/item-categories/${id}`)).statusCode).toBe(204);
  });

  it('price books are read-only: there is no PUT', async () => {
    expect((await req('GET', '/api/catalog/price-books')).json()).toEqual([]);
    const res = await req('PUT', '/api/catalog/price-books/x', {});
    expect(res.statusCode).toBe(404);
  });
});
