import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
let jobA: string;
let jobB: string;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
  const customer = await db.prisma.customer.create({
    data: { name: 'Diary', type: 'residential' },
  });
  const job = (number: string) =>
    db.prisma.job.create({ data: { number, customerId: customer.id, title: 'Shower' } });
  jobA = (await job('J-T1')).id;
  jobB = (await job('J-T2')).id;
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

interface Entry {
  id: string;
  jobId: string;
  jobNumber: string;
  kind: string;
  body: string;
  pinned: boolean;
  attachments: { mime: string; bytes: number; tags: string[]; url: string }[];
}
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({
    method,
    url,
    cookies: auth.cookies,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });
const get = async (url: string) => (await req('GET', url)).json<Entry[]>();
const note = async (body: string, extra: object = {}, job = jobA) => {
  const res = await req('POST', `/api/jobs/${job}/diary`, { body, ...extra });
  expect(res.statusCode).toBe(201);
  return res.json<Entry>();
};

const boundary = 'b';
const upload = (job: string, file: Buffer, fields: Record<string, string> = {}) =>
  t.app.inject({
    method: 'POST',
    url: `/api/jobs/${job}/diary/files`,
    cookies: auth.cookies,
    headers: { ...auth.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        Object.entries(fields)
          .map(
            ([k, v]) =>
              `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
          )
          .join('') +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x"\r\nContent-Type: image/svg+xml\r\n\r\n`,
      ),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });

describe('job diary', () => {
  it('pinned entries come first, then newest first; ?kind= filters', async () => {
    await note('old');
    await note('pinned', { pinned: true });
    await note('new');
    const all = await get(`/api/jobs/${jobA}/diary`);
    expect(all.map((e) => e.body)).toEqual(['pinned', 'new', 'old']);
    expect(all[0]).toMatchObject({ jobId: jobA, jobNumber: 'J-T1', kind: 'note', attachments: [] });
    expect(await get(`/api/jobs/${jobA}/diary?kind=photo`)).toEqual([]);
    const missing = '00000000-0000-7000-8000-000000000000';
    expect((await req('GET', `/api/jobs/${missing}/diary`)).statusCode).toBe(404);
    expect((await req('POST', `/api/jobs/${missing}/diary`, { body: 'x' })).statusCode).toBe(404);
  });

  it('unpinning keeps the entry; there is no edit or delete route', async () => {
    const e = await note('pin me', { pinned: true }, jobB);
    const res = await req('PUT', `/api/diary/${e.id}/pin`, { pinned: false });
    expect([res.statusCode, res.json<Entry>().pinned, res.json<Entry>().body]).toEqual([
      200,
      false,
      'pin me',
    ]);
    expect((await req('DELETE', `/api/diary/${e.id}`)).statusCode).toBe(404);
    expect((await req('PUT', `/api/diary/${e.id}`, { body: 'edited' })).statusCode).toBe(404);
  });

  it('search finds a note across jobs by word stem and filters by kind and job', async () => {
    await note('Tempered glass arrived', {}, jobA);
    await note('Measure booked', {}, jobB);
    expect((await get('/api/diary/search?q=temper')).map((e) => e.jobId)).toEqual([jobA]);
    expect(await get('/api/diary/search?q=temper&kind=system')).toEqual([]);
    expect(await get(`/api/diary/search?q=measure&jobId=${jobA}`)).toEqual([]);
    expect((await get(`/api/diary/search?jobId=${jobB}`)).map((e) => e.body)).toEqual([
      'Measure booked',
      'pin me',
    ]);
  });

  it('a search query of punctuation only ("&&&") is an empty list, not a 500', async () => {
    const res = await req('GET', `/api/diary/search?q=${encodeURIComponent('&&&')}`);
    expect([res.statusCode, res.json()]).toEqual([200, []]);
  });

  it('an uploaded photo is a photo entry with a signed URL and no EXIF; a PDF is a file entry', async () => {
    const gps = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 0/1' } })
      .toBuffer();
    const res = await upload(jobB, gps, {
      body: 'Before photo',
      tags: 'site, measure',
      attachmentTags: 'before,show_customer',
    });
    expect(res.statusCode).toBe(201);
    const photo = res.json<Entry & { tags: string[] }>();
    expect(photo).toMatchObject({
      kind: 'photo',
      body: 'Before photo',
      tags: ['site', 'measure'],
      attachments: [{ mime: 'image/jpeg', tags: ['before', 'show_customer'] }],
    });
    const file = await t.app.inject({ method: 'GET', url: photo.attachments[0]?.url ?? '' });
    expect(file.statusCode).toBe(200);
    expect((await sharp(file.rawPayload).metadata()).exif).toBeUndefined();

    const pdf = await upload(jobB, Buffer.from('%PDF-1.7\n%%EOF\n'));
    expect(pdf.json<Entry>()).toMatchObject({
      kind: 'file',
      attachments: [{ mime: 'application/pdf', bytes: 15 }],
    });
  });

  it('an SVG upload or a bad attachment tag is 400', async () => {
    const svg = await upload(jobB, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect([svg.statusCode, svg.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
      400,
      'file',
    ]);
    const tag = await upload(jobB, Buffer.from('%PDF-1.7'), { attachmentTags: 'secret' });
    expect(tag.statusCode).toBe(400);
  });

  it('signed images carry Content-Security-Policy: sandbox', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    const { key } = await t.deps.storage.put(png, 'image/png');
    const res = await t.app.inject({ method: 'GET', url: t.deps.storage.signedUrl(key, 60) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toMatch(/\bsandbox\b/);
  });
});
