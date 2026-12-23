import { ENQUIRY_MAX_PHOTOS } from '@openglazier/contracts';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { verifyTurnstile } from './turnstile.js';

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
let GPS_JPEG: Buffer;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
  GPS_JPEG = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 0/1' } })
    .toBuffer();
});
afterAll(async () => {
  await t.close();
  await db.stop();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await db.prisma.lead.deleteMany();
});

interface Lead {
  id: string;
  version: number;
  source: string;
  status: string;
  name: string;
  customerId: string | null;
  jobId: string | null;
  photos: { url: string }[];
}
const req = (method: 'GET' | 'POST', url: string, payload?: object) =>
  t.app.inject({
    method,
    url,
    cookies: auth.cookies,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });
const leads = async () => (await req('GET', '/api/leads')).json<Lead[]>();

const boundary = 'e';
/** A public multipart POST from `client` (inject comes from a trusted proxy). */
const enquiry = (
  fields: Record<string, string>,
  photos: Buffer[] = [],
  client = '203.0.113.10',
  app = t,
) =>
  app.app.inject({
    method: 'POST',
    url: '/api/enquiries',
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-forwarded-for': client,
    },
    payload: Buffer.concat([
      ...Object.entries(fields).map(([k, v]) =>
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
      ),
      ...photos.flatMap((p) => [
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        p,
        Buffer.from('\r\n'),
      ]),
      Buffer.from(`--${boundary}--\r\n`),
    ]),
  });
const JO = { name: 'Jo', email: 'jo@example.com', jobType: 'Shower', address: '9 Example Rd' };
const pathOf = (res: { body: string }) =>
  (JSON.parse(res.body) as { errors: { path: string }[] }).errors[0]?.path;

describe('public enquiry form', () => {
  it('a web enquiry with 2 photos creates one web_form lead; photos keep no GPS', async () => {
    const res = await enquiry({ ...JO, phone: '', website: '' }, [GPS_JPEG, GPS_JPEG]);
    expect([res.statusCode, res.json()]).toEqual([201, { received: true }]);
    const [lead, ...rest] = await leads();
    expect(rest).toEqual([]);
    expect([lead?.source, lead?.status, lead?.name, lead?.photos.length]).toEqual([
      'web_form',
      'new',
      'Jo',
      2,
    ]);
    const photo = await t.app.inject({ method: 'GET', url: lead?.photos[0]?.url ?? '' });
    expect(photo.statusCode).toBe(200);
    expect((await sharp(photo.rawPayload).metadata()).exif).toBeUndefined();
  });

  it('the honeypot answers 201 and stores nothing', async () => {
    const res = await enquiry({ ...JO, website: 'http://spam.example.com' }, [GPS_JPEG]);
    expect(res.statusCode).toBe(201);
    expect(await leads()).toEqual([]);
  });

  it('an SVG "photo" is 400, a 6th photo is 400, a missing name is 400', async () => {
    const svg = await enquiry(JO, [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]);
    expect([svg.statusCode, pathOf(svg)]).toEqual([400, 'photo']);
    const six = await enquiry(JO, Array<Buffer>(ENQUIRY_MAX_PHOTOS + 1).fill(GPS_JPEG));
    expect([six.statusCode, pathOf(six)]).toEqual([400, 'photo']);
    const nameless = await enquiry({ jobType: 'Shower' });
    expect([nameless.statusCode, pathOf(nameless)]).toEqual([400, 'name']);
    expect(await leads()).toEqual([]);
  });

  it('a photo over 10 MiB, or photos over 30 MiB together, is 413 and stores nothing', async () => {
    const MiB = 1024 * 1024;
    const big = await enquiry(JO, [Buffer.alloc(10 * MiB + 1)], '203.0.113.20');
    expect([big.statusCode, big.json<{ code: string }>().code]).toEqual([413, 'REQUEST_REJECTED']);
    const many = await enquiry(JO, Array<Buffer>(4).fill(Buffer.alloc(8 * MiB)), '203.0.113.21');
    expect([many.statusCode, many.json<{ code: string }>().code]).toEqual([
      413,
      'REQUEST_REJECTED',
    ]);
    expect(await leads()).toEqual([]);
  });

  it('the 6th enquiry in an hour from one IP is 429 TOO_MANY_ATTEMPTS', async () => {
    const codes = [];
    for (let i = 0; i < 6; i += 1) codes.push((await enquiry(JO, [], '203.0.113.66')).statusCode);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
    expect((await enquiry(JO, [], '203.0.113.67')).statusCode).toBe(201);
  });

  it('GET /enquiries/config is public and has no site key until Turnstile is configured', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/enquiries/config' });
    expect(res.json()).toMatchObject({ turnstileSiteKey: null });
    expect(res.json<{ jobTypes: string[] }>().jobTypes).toContain('Shower');
  });

  it('Turnstile configured: a failed siteverify is 400 on turnstile, a passed one stores the lead', async () => {
    const tt = await buildDbTestApp(db, {
      env: { TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret-key' },
    });
    try {
      const cfg = await tt.app.inject({ method: 'GET', url: '/api/enquiries/config' });
      expect(cfg.json()).toMatchObject({ turnstileSiteKey: 'site-key' });
      const sent: string[] = [];
      vi.stubGlobal('fetch', async (_url: string, init: { body: URLSearchParams }) => {
        sent.push(init.body.toString());
        return Promise.resolve(Response.json({ success: init.body.get('response') === 'good' }));
      });
      const bad = await enquiry({ ...JO, 'cf-turnstile-response': 'bad' }, [], undefined, tt);
      expect([bad.statusCode, pathOf(bad)]).toEqual([400, 'turnstile']);
      const good = await enquiry({ ...JO, 'cf-turnstile-response': 'good' }, [], undefined, tt);
      expect(good.statusCode).toBe(201);
      expect(sent[0]).toContain('secret=secret-key');
      expect(sent[0]).toContain('remoteip=203.0.113.10');
      expect(await leads()).toHaveLength(1);
    } finally {
      await tt.close();
    }
  });
});

describe('verifyTurnstile', () => {
  it('a network error or a non-JSON answer is false, never a throw', async () => {
    expect(await verifyTurnstile('k', 't', 'ip', () => Promise.reject(new Error('down')))).toBe(
      false,
    );
    expect(
      await verifyTurnstile('k', 't', 'ip', () => Promise.resolve(new Response('<html>'))),
    ).toBe(false);
  });
});

describe('leads', () => {
  it('owner leads list newest first, filter by status, and dismiss once', async () => {
    const a = (await req('POST', '/api/leads', { ...JO, source: 'phone' })).json<Lead>();
    const b = await req('POST', '/api/leads', { ...JO, name: 'Sam', source: 'walk_in' });
    expect(b.statusCode).toBe(201);
    expect((await req('POST', '/api/leads', { ...JO, source: 'web_form' })).statusCode).toBe(400);
    expect((await leads()).map((l) => l.name)).toEqual(['Sam', 'Jo']);
    const dismissed = await req('POST', `/api/leads/${a.id}/dismiss`, { version: 0 });
    expect([dismissed.statusCode, dismissed.json<Lead>().status]).toEqual([200, 'dismissed']);
    expect((await req('POST', `/api/leads/${a.id}/dismiss`, { version: 1 })).statusCode).toBe(409);
    expect(
      (await req('GET', '/api/leads?status=dismissed')).json<Lead[]>().map((l) => l.id),
    ).toEqual([a.id]);
    const missing = '00000000-0000-7000-8000-000000000000';
    expect((await req('POST', `/api/leads/${missing}/dismiss`, { version: 0 })).statusCode).toBe(
      404,
    );
  });

  it('convert makes customer + site + job + a photo diary entry, once', async () => {
    await enquiry({ ...JO, phone: '+15875550123' }, [GPS_JPEG], '203.0.113.20');
    const [lead] = await leads();
    const convert = (body: object) => req('POST', `/api/leads/${lead?.id ?? ''}/convert`, body);
    const res = await convert({ version: 0, jobTitle: 'Master ensuite shower' });
    expect(res.statusCode).toBe(201);
    const r = res.json<{ customerId: string; jobId: string }>();
    expect(await db.prisma.job.findUniqueOrThrow({ where: { id: r.jobId } })).toMatchObject({
      number: 'J-000001',
      title: 'Master ensuite shower',
      customerId: r.customerId,
    });
    expect(
      await db.prisma.customer.findUniqueOrThrow({
        where: { id: r.customerId },
        include: { sites: true },
      }),
    ).toMatchObject({
      name: 'Jo',
      email: 'jo@example.com',
      phoneE164: '+15875550123',
      sites: [{ address: '9 Example Rd' }],
    });
    const diary = await db.prisma.diaryEntry.findMany({
      where: { jobId: r.jobId },
      include: { attachments: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(diary.map((e) => [e.kind, e.body, e.attachments.map((a) => a.mime)])).toEqual([
      ['system', 'Job J-000001 created', []],
      ['photo', 'Enquiry photos', ['image/jpeg']],
    ]);
    expect((await leads())[0]).toMatchObject({
      status: 'converted',
      customerId: r.customerId,
      jobId: r.jobId,
      version: 1,
    });
    expect((await convert({ version: 1, jobTitle: 'x' })).statusCode).toBe(409);
  });

  it('convert onto an existing customer adds no customer or site; a stale version is 409', async () => {
    const lead = (await req('POST', '/api/leads', { ...JO, source: 'email' })).json<Lead>();
    const existing = await db.prisma.customer.create({
      data: { name: 'Existing', type: 'builder' },
    });
    const convert = (body: object) => req('POST', `/api/leads/${lead.id}/convert`, body);
    expect((await convert({ version: 3, jobTitle: 'x' })).statusCode).toBe(409);
    const before = await db.prisma.customer.count();
    const res = await convert({ version: 0, customerId: existing.id, jobTitle: 'Mirror' });
    const r = res.json<{ customerId: string; jobId: string }>();
    expect([res.statusCode, r.customerId, await db.prisma.customer.count()]).toEqual([
      201,
      existing.id,
      before,
    ]);
    expect(await db.prisma.diaryEntry.findMany({ where: { jobId: r.jobId } })).toMatchObject([
      { kind: 'system' },
    ]);
  });
});
