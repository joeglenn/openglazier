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
interface Row {
  id: string;
  version: number;
  name: string;
}
const post = async (url: string, body: object) => {
  const res = await req('POST', url, body);
  expect([url, res.statusCode]).toEqual([url, 201]);
  return res.json<Row>();
};
const get = async <T = Row[]>(url: string) => (await req('GET', url)).json<T>();

describe('crm customers, contacts and sites', () => {
  it('creates a customer, finds it by part of its name or phone digits', async () => {
    const c = await post('/api/customers', {
      name: 'Smith & Sons',
      type: 'builder',
      phone: '+15875550100',
      priceLevelBp: '-1000',
      creditLimit: { cents: '500000' },
    });
    expect(c).toMatchObject({
      version: 0,
      phone: '+15875550100',
      priceLevelBp: '-1000',
      creditLimit: { cents: '500000' },
      province: 'AB',
      remindersOptOut: false,
    });
    await post('/api/customers', { name: 'Jones', type: 'residential', email: 'j@example.com' });
    expect((await get('/api/customers?q=smith')).map((x) => x.name)).toEqual(['Smith & Sons']);
    expect((await get('/api/customers?q=5550100')).map((x) => x.name)).toEqual(['Smith & Sons']);
    expect((await get('/api/customers?q=EXAMPLE.com')).map((x) => x.name)).toEqual(['Jones']);
    expect((await get('/api/customers')).length).toBe(2);
  });

  it('search treats %, _ and \\ typed by the user as plain characters', async () => {
    for (const name of ['100% Glass', 'Glass_Co', 'Back\\slash Glass'])
      await post('/api/customers', { name, type: 'commercial' });
    const names = async (q: string) =>
      (await get(`/api/customers?q=${encodeURIComponent(q)}`)).map((x) => x.name);
    expect(await names('%')).toEqual(['100% Glass']);
    expect(await names('_')).toEqual(['Glass_Co']);
    expect(await names('\\')).toEqual(['Back\\slash Glass']);
  });

  it('a stale PUT is 409 and changes nothing', async () => {
    const c = await post('/api/customers', { name: 'Stale Co', type: 'commercial' });
    const body = { name: 'Fresh Co', type: 'commercial', version: 0 };
    const first = await req('PUT', `/api/customers/${c.id}`, body);
    expect([first.statusCode, first.json<Row>().version]).toEqual([200, 1]);
    const stale = await req('PUT', `/api/customers/${c.id}`, { ...body, name: 'Lost' });
    expect([stale.statusCode, stale.json<{ code: string }>().code]).toEqual([409, 'CONFLICT']);
    expect((await get<Row>(`/api/customers/${c.id}`)).name).toBe('Fresh Co');
    const missing = '00000000-0000-7000-8000-000000000000';
    expect((await req('PUT', `/api/customers/${missing}`, body)).statusCode).toBe(404);
  });

  it('a customer with a job cannot be deleted (409), one with only a site can (204)', async () => {
    const used = await post('/api/customers', { name: 'Has Job', type: 'residential' });
    await db.prisma.job.create({
      data: { number: 'J-T1', customerId: used.id, title: 'Shower' },
    });
    const res = await req('DELETE', `/api/customers/${used.id}`);
    expect([res.statusCode, res.json<{ code: string }>().code]).toEqual([409, 'CONFLICT']);

    const free = await post('/api/customers', { name: 'No Job', type: 'residential' });
    await post(`/api/customers/${free.id}/sites`, { address: '1 Main St' });
    await post(`/api/customers/${free.id}/contacts`, { name: 'Pat' });
    expect((await req('DELETE', `/api/customers/${free.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/customers/${free.id}`)).statusCode).toBe(404);
  });

  it('GET /customers/:id returns its contacts and sites; they update and delete', async () => {
    const c = await post('/api/customers', { name: 'Detail Ltd', type: 'commercial' });
    const contact = await post(`/api/customers/${c.id}/contacts`, {
      name: 'Alex',
      role: 'Site super',
      phone: '+15875550111',
    });
    const site = await post(`/api/customers/${c.id}/sites`, {
      address: '200 Example Ave',
      lat: 51.05,
      lng: -114.07,
    });
    expect(await get(`/api/customers/${c.id}`)).toMatchObject({
      name: 'Detail Ltd',
      contacts: [{ id: contact.id, name: 'Alex', customerId: c.id, phone: '+15875550111' }],
      sites: [{ id: site.id, address: '200 Example Ave', lat: 51.05, lng: -114.07 }],
    });
    const put = await req('PUT', `/api/contacts/${contact.id}`, { name: 'Alexis', version: 0 });
    expect([put.statusCode, put.json<Row>().name]).toEqual([200, 'Alexis']);
    expect(
      (await req('PUT', `/api/contacts/${contact.id}`, { name: 'x', version: 0 })).statusCode,
    ).toBe(409);
    const sitePut = await req('PUT', `/api/sites/${site.id}`, {
      address: '201 Example Ave',
      version: 0,
    });
    expect(sitePut.json<{ address: string }>().address).toBe('201 Example Ave');
    expect((await req('DELETE', `/api/contacts/${contact.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/sites/${site.id}`)).statusCode).toBe(204);
    expect(await get(`/api/customers/${c.id}`)).toMatchObject({ contacts: [], sites: [] });
  });

  it('a site a job uses cannot be deleted; a contact for a missing customer is 404', async () => {
    const c = await post('/api/customers', { name: 'Site In Use', type: 'residential' });
    const site = await post(`/api/customers/${c.id}/sites`, { address: '3 Main St' });
    await db.prisma.job.create({
      data: { number: 'J-T2', customerId: c.id, siteId: site.id, title: 'Mirror' },
    });
    expect((await req('DELETE', `/api/sites/${site.id}`)).statusCode).toBe(409);
    const missing = '00000000-0000-7000-8000-000000000000';
    expect(
      (await req('POST', `/api/customers/${missing}/contacts`, { name: 'x' })).statusCode,
    ).toBe(404);
    expect((await req('GET', `/api/customers/${missing}`)).statusCode).toBe(404);
  });
});
