import type { Job, Quote, QuoteSnapshot, SendResult } from '@openglazier/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { unavailablePdf } from '../../shared/pdf/pdf-renderer.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { expireQuotes } from './index.js';
import { codeOf, DESIGN_BODY, first, ownerClient, seedCustomer } from './sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
  api = ownerClient(t, auth);
  await seedSampleCatalog(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let job: Job;
let q: Quote;
const optionOf = (x: Quote) => first(x.revision.options);
const addLine = (x: Quote, line: object) =>
  api.post<Quote>(`/api/quote-options/${optionOf(x).id}/lines`, { version: x.version, line });
const manual = (description: string, qty: number, cents: string) => ({
  kind: 'manual',
  description,
  qty,
  unitPrice: { cents },
});
/** SYNTHETIC: 1 × $1,234.50 + 2 × $100.00, GST → $1,506.23. */
beforeEach(async () => {
  const c = await seedCustomer(db.prisma);
  job = await api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
  const empty = await api.post<Quote>(`/api/jobs/${job.id}/quotes`);
  q = await addLine(
    await addLine(empty, manual('Mirror', 1, '123450')),
    manual('Install, per hour', 2, '10000'),
  );
});
const send = async (x: Quote) =>
  api.post<SendResult>(`/api/quotes/${x.id}/send`, { version: x.version });
const auditActions = async (id: string) =>
  (
    await db.prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } })
  ).map((a) => a.action);

describe('send', () => {
  it('send freezes the snapshot and the price-book versions (roadmap exit)', async () => {
    const { item } = await designItem();
    const withDesign = await addLine(q, { kind: 'item', jobItemId: item.id });
    const book = await db.prisma.priceBook.findFirstOrThrow({ where: { status: 'active' } });
    const { quote, portalUrl } = await send(withDesign);
    expect(quote).toMatchObject({ status: 'SENT', revision: { revNo: 1 } });
    expect(quote.revision.sentAt).not.toBeNull();
    const rev = await db.prisma.quoteRevision.findFirstOrThrow({ where: { quoteId: q.id } });
    expect(rev.priceBookVersions).toEqual([{ priceBookId: book.id, version: 1 }]);
    const snap = rev.snapshot as unknown as QuoteSnapshot;
    expect(snap.customer.name).toBe('Smith & Sons <Ltd>');
    expect(JSON.stringify(snap)).not.toMatch(/cost|margin/i);
    expect(portalUrl).toMatch(/^http:\/\/localhost(:\d+)?\/p\/[A-Za-z0-9_-]{43}$/);
    const tokens = await db.prisma.portalToken.findMany({ where: { subjectId: q.id } });
    expect(tokens).toHaveLength(1);
    expect(first(tokens).tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first(tokens).tokenHash).not.toContain(portalUrl.split('/p/')[1]);
    expect(await auditActions(q.id)).toEqual(['quote.send']);
    const diary = await db.prisma.diaryEntry.findMany({ where: { jobId: job.id } });
    expect(diary.map((d) => d.body)).toContain(`Quote ${q.number}-R1 sent`);
  });

  it('after send: a stale-tab line edit is 409 and the snapshot, revision view and PDF are unchanged (Review Focus 3)', async () => {
    const lineId = first(optionOf(q).lines).id;
    const { quote } = await send(q);
    const before = await api.get<QuoteSnapshot>(`/api/quotes/${q.id}/revisions/1`);
    const pdfBefore = (await api.raw('GET', `/api/quotes/${q.id}/pdf?rev=1`)).body;
    const stale = await api.raw('PUT', `/api/quote-lines/${lineId}`, {
      version: q.version,
      qty: 5,
    });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    const fresh = await api.raw('PUT', `/api/quote-lines/${lineId}`, {
      version: quote.version,
      qty: 5,
    });
    expect([fresh.statusCode, codeOf(fresh)]).toEqual([409, 'REVISION_LOCKED']);
    const header = await api.raw('PUT', `/api/quotes/${q.id}/revision`, {
      version: quote.version,
      coverNote: 'x',
      terms: '',
      presentation: {},
      validDays: 30,
    });
    expect(codeOf(header)).toBe('REVISION_LOCKED');
    expect(await api.get(`/api/quotes/${q.id}/revisions/1`)).toEqual(before);
    const pdfAfter = (await api.raw('GET', `/api/quotes/${q.id}/pdf?rev=1`)).body;
    // Each download mints its own link; everything else is the same document.
    const noLink = (s: string) => s.replaceAll(/\/p\/[A-Za-z0-9_-]{43}/g, '/p/T');
    expect(noLink(pdfAfter).replace(/<svg[\s\S]*?<\/svg>/, '')).toBe(
      noLink(pdfBefore).replace(/<svg[\s\S]*?<\/svg>/, ''),
    );
    expect(first(optionOf(await api.get<Quote>(`/api/quotes/${q.id}`)).lines).qty).toBe(1);
  });

  it('sending an empty quote is 422 QUOTE_EMPTY; a design with errors is 422 DESIGN_HAS_ERRORS; twice is 409', async () => {
    const empty = await api.post<Quote>(`/api/jobs/${job.id}/quotes`);
    const res = await api.raw('POST', `/api/quotes/${empty.id}/send`, { version: empty.version });
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'QUOTE_EMPTY']);
    const lineId = first(optionOf(q).lines).id;
    await db.prisma.lineItem.update({
      where: { id: lineId },
      data: { warnings: ['DESIGN_HAS_ERRORS'] },
    });
    const bad = await api.raw('POST', `/api/quotes/${q.id}/send`, { version: q.version });
    expect([bad.statusCode, codeOf(bad)]).toEqual([422, 'DESIGN_HAS_ERRORS']);
    await db.prisma.lineItem.update({ where: { id: lineId }, data: { warnings: [] } });
    const { quote } = await send(q);
    const again = await api.raw('POST', `/api/quotes/${q.id}/send`, { version: quote.version });
    expect([again.statusCode, codeOf(again)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('revise → DRAFT R2 with the same lines; R1 snapshot still served', async () => {
    const { quote } = await send(q);
    const r1 = await api.get<QuoteSnapshot>(`/api/quotes/${q.id}/revisions/1`);
    const r2 = await api.post<Quote>(`/api/quotes/${q.id}/revise`, { version: quote.version });
    expect(r2).toMatchObject({ status: 'DRAFT', revision: { revNo: 2, sentAt: null } });
    expect(r2.revisions.map((r) => r.revNo)).toEqual([1, 2]);
    const lines = (x: Quote) => optionOf(x).lines.map((l) => [l.description, l.qty, l.unitPrice]);
    expect(lines(r2)).toEqual(lines(q));
    expect(await api.get(`/api/quotes/${q.id}/revisions/1`)).toEqual(r1);
    expect((await api.raw('GET', `/api/quotes/${q.id}/revisions/2`)).statusCode).toBe(404);
    const edited = await api.put<Quote>(`/api/quote-lines/${first(optionOf(r2).lines).id}`, {
      version: r2.version,
      qty: 3,
    });
    expect(first(optionOf(edited).lines).qty).toBe(3);
    expect(await auditActions(q.id)).toEqual(['quote.send', 'quote.revise']);
  });

  it('duplicate gives a new number with the same lines', async () => {
    const res = await api.raw('POST', `/api/quotes/${q.id}/duplicate`);
    const copy = res.json<Quote>();
    expect([res.statusCode, copy.status, copy.jobId]).toEqual([201, 'DRAFT', q.jobId]);
    expect(copy.number).not.toBe(q.number);
    expect(optionOf(copy).totals.total).toEqual({ cents: '150623' });
  });

  it('lose and cancel record the reason, the diary and the audit', async () => {
    const { quote } = await send(q);
    const lost = await api.post<Quote>(`/api/quotes/${q.id}/lose`, {
      version: quote.version,
      reason: 'Went with another shop',
    });
    expect([lost.status, lost.lostReason]).toEqual(['LOST', 'Went with another shop']);
    const other = await api.post<Quote>(`/api/jobs/${job.id}/quotes`);
    const cancelled = await api.post<Quote>(`/api/quotes/${other.id}/cancel`, {
      version: other.version,
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect([await auditActions(q.id), await auditActions(other.id)]).toEqual([
      ['quote.send', 'quote.lose'],
      ['quote.cancel'],
    ]);
  });

  it('PDF (fake renderer): a sent quote has the customer, the total and a /p/ link; a draft says DRAFT', async () => {
    const draft = await api.raw('GET', `/api/quotes/${q.id}/pdf`);
    expect([draft.statusCode, draft.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(draft.body).toContain('DRAFT');
    expect(draft.body).not.toMatch(/\/p\/[A-Za-z0-9_-]{43}/);
    await send(q);
    const res = await api.raw('GET', `/api/quotes/${q.id}/pdf`);
    expect(res.headers).toMatchObject({
      'content-disposition': `inline; filename="${q.number}-R1.pdf"`,
      'cache-control': 'private, no-store',
    });
    expect(res.body).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(res.body).toContain('$1,506.23');
    expect(res.body).toMatch(/\/p\/[A-Za-z0-9_-]{43}/);
    expect(res.body).not.toContain('DRAFT');
  });

  it('PDF with the unavailable renderer is 503', async () => {
    const down = await buildDbTestApp(db, { pdf: unavailablePdf });
    try {
      const res = await down.app.inject({
        url: `/api/quotes/${q.id}/pdf`,
        cookies: auth.cookies,
      });
      expect([res.statusCode, codeOf(res)]).toEqual([503, 'EXTERNAL_SERVICE_ERROR']);
    } finally {
      await down.close();
    }
  });

  it('the expiry sweep moves an overdue SENT quote to EXPIRED once', async () => {
    await send(q);
    await db.prisma.quote.update({
      where: { id: q.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expireQuotes(db.prisma, new Date());
    await expireQuotes(db.prisma, new Date());
    expect((await api.get<Quote>(`/api/quotes/${q.id}`)).status).toBe('EXPIRED');
    const diary = await db.prisma.diaryEntry.findMany({ where: { jobId: job.id } });
    expect(diary.filter((d) => d.body === `Quote ${q.number} expired`)).toHaveLength(1);
  });

  it('once public_base_url is set, send and links use it, not the Host header', async () => {
    const base = 'https://glass.example.com';
    await db.prisma.instanceSettings.updateMany({ data: { publicBaseUrl: base } });
    try {
      const { portalUrl } = await send(q);
      const { url } = await api.post<{ url: string }>(`/api/quotes/${q.id}/links`);
      for (const u of [portalUrl, url])
        expect(u).toMatch(/^https:\/\/glass\.example\.com\/p\/[\w-]{43}$/);
    } finally {
      await db.prisma.instanceSettings.updateMany({ data: { publicBaseUrl: null } });
    }
  });

  it('links: a new token each time; revoke stops every live token of the quote; never sent is 409', async () => {
    const draftLink = await api.raw('POST', `/api/quotes/${q.id}/links`);
    expect([draftLink.statusCode, codeOf(draftLink)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    await send(q);
    const link = await api.raw('POST', `/api/quotes/${q.id}/links`);
    expect([link.statusCode, link.json<{ url: string }>().url]).toEqual([
      201,
      expect.stringMatching(/\/p\/[A-Za-z0-9_-]{43}$/),
    ]);
    expect((await api.raw('POST', `/api/quotes/${q.id}/links/revoke`)).statusCode).toBe(204);
    const tokens = await db.prisma.portalToken.findMany({ where: { subjectId: q.id } });
    expect([tokens.length, tokens.every((x) => x.revokedAt !== null)]).toEqual([2, true]);
  });
});

async function designItem() {
  const design = await api.post<{ id: string }>('/api/designs', DESIGN_BODY);
  const item = await api.post<{ id: string }>(`/api/jobs/${job.id}/items`, {
    description: 'Lite',
    designId: design.id,
  });
  return { design, item };
}
