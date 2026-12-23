import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CommitResultSchema,
  ImportCheckSchema,
  ImportProfileSchema,
  ImportRunSchema,
  PriceBookSchema,
  ProblemSchema,
  type ImportRun,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from './sample-catalog.js';

// SYNTHETIC fixtures; spot-check values come from fixtures/price-sheets/README.md.
const FIXTURES = join(import.meta.dirname, '../../../../../fixtures/price-sheets');
const SHEETS = {
  prairie: 'prairie-glass-supply_2026-q4_glass-grid.csv',
  northline: 'northline-hardware_2026_price-list.csv',
  bowRiver: 'bow-river-glass_2026_price-book.xlsx',
  chinook: 'chinook-shower-hardware_2026-12_dealer-net.pdf',
} as const;
const load = (f: string) => readFileSync(join(FIXTURES, f));

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
let profiles: Record<string, string>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
  await seedSampleCatalog(db.prisma);
  const list = ImportProfileSchema.array().parse(
    (await get('/api/catalog/import-profiles')).json(),
  );
  profiles = Object.fromEntries(list.map((p) => [p.name, p.id]));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const get = (url: string) => t.app.inject({ url, cookies: auth.cookies });
const post = (url: string, payload?: object) =>
  t.app.inject({
    method: 'POST',
    url,
    cookies: auth.cookies,
    headers: auth.headers,
    ...(payload && { payload }),
  });

/** A browser-shaped multipart body: text fields first, then the file. */
function form(fields: Record<string, string>, file?: { name: string; bytes: Buffer }) {
  const b = 'og-test-boundary';
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  const body = Buffer.concat([
    Buffer.from(parts.join('')),
    ...(file
      ? [
          Buffer.from(
            `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
          ),
          file.bytes,
          Buffer.from('\r\n'),
        ]
      : []),
    Buffer.from(`--${b}--\r\n`),
  ]);
  return { payload: body, headers: { 'content-type': `multipart/form-data; boundary=${b}` } };
}

function upload(profile: string, file: string, bytes = load(file)) {
  const f = form({ profileId: profiles[profile] ?? profile }, { name: file, bytes });
  return t.app.inject({
    method: 'POST',
    url: '/api/catalog/imports',
    cookies: auth.cookies,
    payload: f.payload,
    headers: { ...auth.headers, ...f.headers },
  });
}
const preview = async (profile: string, file: string): Promise<ImportRun> => {
  const res = await upload(profile, file);
  expect([file, res.statusCode]).toEqual([file, 201]);
  return ImportRunSchema.parse(res.json());
};
const commit = async (runId: string, body?: object) => {
  const res = await post(`/api/catalog/imports/${runId}/commit`, body);
  return { status: res.statusCode, body: res.json<unknown>() };
};
const activeBook = async (supplierId: string) => {
  const books = PriceBookSchema.omit({ lines: true })
    .array()
    .parse((await get(`/api/catalog/price-books?supplierId=${supplierId}`)).json());
  const active = books.find((b) => b.status === 'active');
  return (
    active && PriceBookSchema.parse((await get(`/api/catalog/price-books/${active.id}`)).json())
  );
};
const cents = (book: { lines: { targetKey: string; cost: { cents: string } }[] }, key: string) =>
  book.lines.find((l) => l.targetKey === key)?.cost.cents;

describe('price-sheet import over HTTP', () => {
  it('Prairie CSV: the diff against the SAMPLE book flags the big moves; commit makes v2', async () => {
    const run = await preview('SYNTHETIC – Prairie glass grid', SHEETS.prairie);
    expect(run.summary).toEqual({ lines: 21, errors: 2 });
    expect(run.errors[0]).toMatchObject({ table: 0, sourceRow: 7, code: 'NOT_AVAILABLE' });
    expect(run.baseVersion).toBe(1);
    const clear = run.diff.changed.find((c) => c.key === 'glass:clear|3048');
    expect(clear).toMatchObject({ to: { cents: '1860' }, suspicious: true });
    expect(run.diff.changed.some((c) => !c.suspicious)).toBe(true);

    const { status, body } = await commit(run.id);
    expect(status).toBe(201);
    const { version } = CommitResultSchema.parse(body);
    expect(version).toBe(2);
    const book = await activeBook(run.supplierId);
    expect([book?.version, cents(book ?? { lines: [] }, 'clear|3048')]).toEqual([2, '1860']);
    expect(book?.minBillable).toEqual({ minSqftQuarters: 12, roundUpToQuarter: true });
  });

  it('importing the same sheet twice: the second diff is all unchanged and makes no version', async () => {
    const a = await preview('SYNTHETIC – Northline hardware', SHEETS.northline);
    expect(a.errors).toEqual([expect.objectContaining({ sourceRow: 18, code: 'DISCONTINUED' })]);
    // The same bytes while still previewed: the same run back, not a second one.
    const again = await upload('SYNTHETIC – Northline hardware', SHEETS.northline);
    expect([again.statusCode, ImportRunSchema.parse(again.json()).id]).toEqual([200, a.id]);
    expect((await commit(a.id)).status).toBe(201);

    const b = await preview('SYNTHETIC – Northline hardware', SHEETS.northline);
    expect(b.id).not.toBe(a.id);
    expect([b.diff.added.length, b.diff.changed.length, b.diff.removed.length]).toEqual([0, 0, 0]);
    expect(b.diff.unchanged).toBe(15);
    const { status, body } = await commit(b.id);
    expect([status, CommitResultSchema.parse(body).version]).toEqual([200, 1]);
  });

  it('Bow River XLSX and Chinook PDF import through the API', async () => {
    const bow = await preview('SYNTHETIC – Bow River metric book', SHEETS.bowRiver);
    expect(bow.summary).toEqual({ lines: 13, errors: 0 });
    // The supplier's list date, not the day it was imported, dates the book (PRICE_BOOK_STALE).
    expect((await commit(bow.id, { effectiveFrom: '2022-02-28' })).status).toBe(201);
    const book = (await activeBook(bow.supplierId)) ?? { lines: [], effectiveFrom: '' };
    expect([cents(book, 'clear|3200'), book.effectiveFrom]).toEqual([
      '1839',
      '2022-02-28T00:00:00.000Z',
    ]);
    expect((await commit(bow.id, { effectiveFrom: '28/02/2022' })).status).toBe(400);
    // The same prices with a corrected list date: a new version carries the date.
    const redated = await preview('SYNTHETIC – Bow River metric book', SHEETS.bowRiver);
    expect((await commit(redated.id, { effectiveFrom: '2022-03-01' })).status).toBe(201);
    expect((await activeBook(bow.supplierId))?.effectiveFrom).toBe('2022-03-01T00:00:00.000Z');

    const chinook = await preview('SYNTHETIC – Chinook dealer net PDF', SHEETS.chinook);
    expect(chinook.summary).toEqual({ lines: 39, errors: 0 });
    expect((await commit(chinook.id)).status).toBe(201);
    expect(cents((await activeBook(chinook.supplierId)) ?? { lines: [] }, 'CSH-6002')).toBe(
      '74550',
    );
  });

  it('a sheet missing a profile column → 422 COLUMN_NOT_FOUND and no run is stored', async () => {
    const before = await db.prisma.importRun.count();
    const renamed = Buffer.from(
      load(SHEETS.northline).toString('utf8').replace('Your Price (CAD)', 'Net Price'),
    );
    const res = await upload('SYNTHETIC – Northline hardware', 'renamed.csv', renamed);
    expect([res.statusCode, ProblemSchema.parse(res.json()).code]).toEqual([
      422,
      'COLUMN_NOT_FOUND',
    ]);
    expect(await db.prisma.importRun.count()).toBe(before);
  });

  it('commit is audited as pricebook.commit and the previous version is retired', async () => {
    const supplier = await db.prisma.supplier.findFirstOrThrow({
      where: { name: { contains: 'Prairie' } },
    });
    const books = await db.prisma.priceBook.findMany({
      where: { supplierId: supplier.id },
      orderBy: { version: 'asc' },
    });
    expect(books.map((b) => [b.version, b.status])).toEqual([
      [1, 'retired'],
      [2, 'active'],
    ]);
    const entry = await db.prisma.auditLog.findFirst({
      where: { action: 'pricebook.commit', entityId: books[1]?.id ?? '' },
    });
    expect(entry?.diff).toMatchObject({
      supplierId: supplier.id,
      version: 2,
      retired: books[0]?.id,
    });
  });

  it('a preview whose price book changed since → 409, and nothing is written', async () => {
    const sheet = load(SHEETS.prairie).toString('utf8');
    const a = ImportRunSchema.parse(
      (
        await upload(
          'SYNTHETIC – Prairie glass grid',
          'a.csv',
          Buffer.from(sheet.replace('$9.85', '$9.95')),
        )
      ).json(),
    );
    const b = ImportRunSchema.parse(
      (
        await upload(
          'SYNTHETIC – Prairie glass grid',
          'b.csv',
          Buffer.from(sheet.replace('$9.85', '$9.75')),
        )
      ).json(),
    );
    expect((await commit(a.id)).status).toBe(201);
    const books = await db.prisma.priceBook.count();
    expect((await commit(b.id)).status).toBe(409);
    expect(await db.prisma.priceBook.count()).toBe(books);
    expect((await db.prisma.importRun.findUniqueOrThrow({ where: { id: b.id } })).status).toBe(
      'previewed',
    );
  });

  it('committing or discarding a run twice → 409', async () => {
    const run = await preview('SYNTHETIC – Prairie glass grid', SHEETS.prairie);
    expect((await post(`/api/catalog/imports/${run.id}/discard`)).statusCode).toBe(204);
    expect((await post(`/api/catalog/imports/${run.id}/discard`)).statusCode).toBe(409);
    expect((await commit(run.id)).status).toBe(409);
    const committed = (
      await db.prisma.importRun.findFirstOrThrow({ where: { status: 'committed' } })
    ).id;
    expect((await commit(committed)).status).toBe(409);
  });

  it('the history lists every run, newest first', async () => {
    const history = ImportRunSchema.pick({ id: true, status: true, createdAt: true })
      .array()
      .parse((await get('/api/catalog/imports')).json());
    expect(history.length).toBe(await db.prisma.importRun.count());
    expect(history.map((h) => h.createdAt)).toEqual(
      history
        .map((h) => h.createdAt)
        .sort()
        .reverse(),
    );
  });

  it('a corrupt file → 422 SHEET_UNREADABLE; a missing file → 400', async () => {
    const res = await upload('SYNTHETIC – Chinook dealer net PDF', 'x.pdf', Buffer.from('%PDF-'));
    expect(ProblemSchema.parse(res.json()).code).toBe('SHEET_UNREADABLE');
    const f = form({ profileId: profiles['SYNTHETIC – Chinook dealer net PDF'] ?? '' });
    const none = await t.app.inject({
      method: 'POST',
      url: '/api/catalog/imports',
      cookies: auth.cookies,
      payload: f.payload,
      headers: { ...auth.headers, ...f.headers },
    });
    expect([none.statusCode, ProblemSchema.parse(none.json()).errors[0]?.path]).toEqual([
      400,
      'file',
    ]);
  });
});

describe('import profiles', () => {
  const supplierId = async () =>
    (await db.prisma.supplier.findFirstOrThrow({ where: { name: { contains: 'Northline' } } })).id;
  const send = async (method: 'POST' | 'PUT', url: string, payload: object) =>
    t.app.inject({ method, url, payload, cookies: auth.cookies, headers: auth.headers });

  it('a profile is validated by the pricing schema, with paths under profile.', async () => {
    const res = await send('POST', '/api/catalog/import-profiles', {
      supplierId: await supplierId(),
      name: 'Broken',
      profile: { source: 'csv', tables: [{ layout: 'list', headerMatch: [] }], unitMap: {} },
    });
    expect(res.statusCode).toBe(400);
    expect(ProblemSchema.parse(res.json()).errors.map((e) => e.path)).toContain(
      'profile.tables.0.headerMatch',
    );
  });

  it('every edit bumps the version; a run records the version it used', async () => {
    const created = ImportProfileSchema.parse(
      (
        await send('POST', '/api/catalog/import-profiles', {
          supplierId: await supplierId(),
          name: 'Northline copy',
          profile: { source: 'csv', tables: [], unitMap: {} },
        })
      ).json(),
    );
    const sample = (await get('/api/catalog/import-profiles')).json<
      { name: string; profile: Record<string, unknown> }[]
    >();
    const northline = sample.find((p) => p.name === 'SYNTHETIC – Northline hardware');
    const res = await send('PUT', `/api/catalog/import-profiles/${created.id}`, {
      supplierId: created.supplierId,
      name: created.name,
      profile: northline?.profile ?? {},
      version: created.version,
    });
    expect(ImportProfileSchema.parse(res.json()).version).toBe(created.version + 1);
    profiles['Northline copy'] = created.id;
    const run = await preview('Northline copy', SHEETS.northline);
    expect(run.profileVersion).toBe(created.version + 1);
  });

  it('check runs an unsaved profile against a sample file and stores nothing', async () => {
    const sample = (await get('/api/catalog/import-profiles')).json<
      { name: string; profile: Record<string, unknown> }[]
    >();
    const prairie = sample.find((p) => p.name === 'SYNTHETIC – Prairie glass grid');
    const before = await db.prisma.importRun.count();
    const f = form(
      { profile: JSON.stringify(prairie?.profile) },
      { name: SHEETS.prairie, bytes: load(SHEETS.prairie) },
    );
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/catalog/import-profiles/check',
      cookies: auth.cookies,
      payload: f.payload,
      headers: { ...auth.headers, ...f.headers },
    });
    const check = ImportCheckSchema.parse(res.json());
    expect(check.summary).toEqual({ lines: 21, errors: 2 });
    expect(await db.prisma.importRun.count()).toBe(before);

    const bad = form({ profile: '{not json' }, { name: 'a.csv', bytes: Buffer.from('a') });
    const invalid = await t.app.inject({
      method: 'POST',
      url: '/api/catalog/import-profiles/check',
      cookies: auth.cookies,
      payload: bad.payload,
      headers: { ...auth.headers, ...bad.headers },
    });
    expect([invalid.statusCode, ProblemSchema.parse(invalid.json()).errors[0]?.path]).toEqual([
      400,
      'profile',
    ]);
  });
});
