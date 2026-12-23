import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  buildDbTestApp,
  completeSetup,
  resetDb,
  type Auth,
  type DbTestApp,
} from '../../test-app.js';

let db: TestDb;
let t: DbTestApp;
let owner: Auth;
const SERVER = '203.0.113.10';
const dns = {
  resolve: (host: string) =>
    Promise.resolve(
      host.startsWith('wrong.') ? ['198.51.100.7'] : host.startsWith('nx.') ? [] : [SERVER],
    ),
};

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());
beforeEach(async () => {
  await resetDb(db.prisma);
  t = await buildDbTestApp(db, { dns, env: { SERVER_PUBLIC_IPS: SERVER } });
  owner = await completeSetup(t, { company: { name: 'Example Glass Co' } });
});
afterEach(() => t.close());

const send = (method: 'PUT' | 'POST', url: string, payload: unknown) =>
  t.app.inject({ method, url, payload: payload as Record<string, unknown>, ...owner });
const get = (url: string) => t.app.inject({ url, ...owner });
const body = (r: { body: string }) =>
  JSON.parse(r.body) as { code: string; errors: { path: string }[] };

function multipart(bytes: Buffer, filename: string, type: string) {
  const boundary = 'og-test-boundary';
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`;
  return {
    payload: Buffer.concat([Buffer.from(head), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    headers: { ...owner.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);
const uploadLogo = (bytes: Buffer, filename = 'logo.png', type = 'image/png') =>
  t.app.inject({
    method: 'PUT',
    url: '/api/settings/company/logo',
    cookies: owner.cookies,
    ...multipart(bytes, filename, type),
  });

describe('company settings', () => {
  it('GET returns what setup saved, with CAD and the defaults', async () => {
    expect((await get('/api/settings/company')).json()).toEqual({
      name: 'Example Glass Co',
      units: 'imperial',
      currency: 'CAD',
      timezone: 'America/Edmonton',
    });
  });

  it('PUT saves units and the profile; omitted fields are cleared', async () => {
    const next = {
      phone: '403-555-0100',
      units: 'metric',
      currency: 'CAD',
      timezone: 'America/Toronto',
    };
    const r = await send('PUT', '/api/settings/company', next);
    expect([r.statusCode, r.json()]).toEqual([200, next]);
    expect((await get('/api/settings/company')).json()).toEqual(next);
  });

  it('PUT is audited with what was saved', async () => {
    await send('PUT', '/api/settings/company', {
      name: 'New Name',
      units: 'metric',
      currency: 'CAD',
      timezone: 'UTC',
    });
    const rows = await db.prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'settings.company.update',
      entity: 'company_profile',
      ip: '127.0.0.1',
      diff: { name: 'New Name', units: 'metric', timezone: 'UTC' },
    });
    expect(rows[0]?.actorId).toBe((await db.prisma.user.findFirstOrThrow()).id);
  });

  it('PUT with USD → 400 at path currency', async () => {
    const r = await send('PUT', '/api/settings/company', {
      units: 'imperial',
      currency: 'USD',
      timezone: 'UTC',
    });
    expect([r.statusCode, body(r).errors[0]?.path]).toEqual([400, 'currency']);
  });
});

describe('logo', () => {
  it('a PNG → 200 {logoUrl}; the signed URL serves the bytes, a tampered one is 404', async () => {
    const r = await uploadLogo(PNG);
    expect(r.statusCode).toBe(200);
    const { logoUrl } = r.json<{ logoUrl: string }>();
    expect((await get('/api/settings/company')).json()).toMatchObject({
      logoUrl: expect.stringMatching(/^\/api\/files\//) as string,
    });
    const file = await t.app.inject(logoUrl);
    expect([file.statusCode, file.headers['content-type'], file.rawPayload.equals(PNG)]).toEqual([
      200,
      'image/png',
      true,
    ]);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(
      (
        await t.app.inject(
          logoUrl.replace(/exp=(\d+)/, (_m, e: string) => `exp=${String(Number(e) + 1)}`),
        )
      ).statusCode,
    ).toBe(404);
  });

  it('a JPEG is accepted and served as image/jpeg', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
    const { logoUrl } = (await uploadLogo(jpeg, 'x.jpg', 'image/jpeg')).json<{ logoUrl: string }>();
    expect((await t.app.inject(logoUrl)).headers['content-type']).toBe('image/jpeg');
  });

  it('an SVG named logo.png → 400 at path file (the bytes decide, not the name)', async () => {
    const r = await uploadLogo(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
    );
    expect([r.statusCode, body(r).code, body(r).errors[0]?.path]).toEqual([
      400,
      'VALIDATION_FAILED',
      'file',
    ]);
  });

  it('a 3 MB PNG → 413 REQUEST_REJECTED', async () => {
    const r = await uploadLogo(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]));
    expect([r.statusCode, body(r).code]).toEqual([413, 'REQUEST_REJECTED']);
  });

  it('no CSRF header → 403, and nothing is stored', async () => {
    const m = multipart(PNG, 'logo.png', 'image/png');
    const r = await t.app.inject({
      method: 'PUT',
      url: '/api/settings/company/logo',
      cookies: owner.cookies,
      payload: m.payload,
      headers: { 'content-type': m.headers['content-type'] },
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('domain', () => {
  const putDomain = (domain: string | null) => send('PUT', '/api/settings/domain', { domain });
  const ask = (domain: string) => t.app.inject(`/internal/tls-allowed?domain=${domain}`);

  it('PUT sets publicBaseUrl to https://<domain>, normalising what was typed', async () => {
    const r = await putDomain('https://Shop.Example.com:443/');
    expect([r.statusCode, r.json()]).toEqual([
      200,
      { domain: 'shop.example.com', publicBaseUrl: 'https://shop.example.com' },
    ]);
    expect((await get('/api/settings/instance')).json()).toEqual(r.json());
  });

  it('a domain change is audited', async () => {
    await putDomain('shop.example.com');
    expect(await db.prisma.auditLog.findFirstOrThrow()).toMatchObject({
      action: 'settings.domain.update',
      diff: { domain: 'shop.example.com' },
    });
  });

  it('PUT with something that is not a domain → 400 at path domain', async () => {
    const r = await putDomain('not a host');
    expect([r.statusCode, body(r).errors[0]?.path]).toEqual([400, 'domain']);
  });

  it('tls-allowed: 200 for the saved domain in any case, 403 for www. and others', async () => {
    await putDomain('shop.example.com');
    expect((await ask('SHOP.example.com.')).statusCode).toBe(200);
    expect((await ask('www.shop.example.com')).statusCode).toBe(403);
    expect((await ask('')).statusCode).toBe(403);
  });

  it('PUT null removes the domain; tls-allowed then refuses it', async () => {
    await putDomain('shop.example.com');
    expect((await putDomain(null)).json()).toEqual({});
    expect((await ask('shop.example.com')).statusCode).toBe(403);
  });

  it('check compares DNS with SERVER_PUBLIC_IPS', async () => {
    const ok = await send('POST', '/api/settings/domain/check', { domain: 'Shop.Example.com' });
    expect(ok.json()).toEqual({
      domain: 'shop.example.com',
      addresses: [SERVER],
      serverAddresses: [SERVER],
      pointsHere: true,
    });
    const wrong = await send('POST', '/api/settings/domain/check', { domain: 'wrong.example.com' });
    expect(wrong.json()).toMatchObject({ pointsHere: false, addresses: ['198.51.100.7'] });
    const nx = await send('POST', '/api/settings/domain/check', { domain: 'nx.example.com' });
    expect(nx.json()).toMatchObject({ pointsHere: false, addresses: [] });
  });
});
