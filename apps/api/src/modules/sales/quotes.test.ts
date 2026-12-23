import type {
  Job,
  JobDetail,
  JobItem,
  Quote,
  QuoteSummary,
  QuotingSettings,
} from '@openglazier/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { codeOf, DESIGN_BODY, first, ownerClient, seedCustomer } from './sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t));
  await db.prisma.companyProfile.updateMany({ data: { defaultTerms: '50% deposit.' } });
  await seedSampleCatalog(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

interface Ctx {
  job: Job;
  quote: Quote;
}
let ctx: Ctx;
const newQuote = async (customer: object = {}): Promise<Ctx> => {
  const c = await seedCustomer(db.prisma, customer);
  const job = await api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
  return { job, quote: await api.post<Quote>(`/api/jobs/${job.id}/quotes`) };
};
beforeEach(async () => {
  ctx = await newQuote();
});

const optionOf = (q: Quote) => first(q.revision.options);
const addLine = (q: Quote, line: object) =>
  api.raw('POST', `/api/quote-options/${optionOf(q).id}/lines`, { version: q.version, line });
const line = async (q: Quote, l: object) => (await addLine(q, l)).json<Quote>();
const manual = (description: string, qty: number, cents: string, cost = '0') => ({
  kind: 'manual',
  description,
  qty,
  unitPrice: { cents },
  cost: { cents: cost },
});
const designItem = async (jobId: string) => {
  const design = await api.post<{ id: string; version: number; resultHash: string }>(
    '/api/designs',
    DESIGN_BODY,
  );
  const item = await api.post<JobItem>(`/api/jobs/${jobId}/items`, {
    description: 'Lite',
    designId: design.id,
  });
  return { design, item };
};

describe('quote drafts', () => {
  it('new quote: Q-number, DRAFT, one empty option, GST default, validDays 30, default terms', async () => {
    const { quote } = ctx;
    expect(quote.number).toMatch(/^Q-\d{6}$/);
    expect(quote).toMatchObject({
      status: 'DRAFT',
      flags: [],
      revision: { revNo: 1, validDays: 30, terms: '50% deposit.', sentAt: null },
      revisions: [{ revNo: 1, sentAt: null }],
    });
    expect(quote.revision.options.map((o) => [o.label, o.lines])).toEqual([['Option A', []]]);
    const gst = await db.prisma.taxCode.findUniqueOrThrow({ where: { code: 'GST' } });
    const q = await line(quote, manual('Mirror', 1, '100'));
    expect(first(optionOf(q).lines).taxCodeIds).toEqual([gst.id]);
  });

  it('manual lines total with GST half-up: $1,234.50 + 2 × $100.00 → $1,506.23', async () => {
    const q1 = await line(ctx.quote, manual('Mirror', 1, '123450'));
    const q = await line(q1, manual('Install', 2, '10000'));
    expect(optionOf(q).totals).toMatchObject({
      subtotal: { cents: '143450' },
      taxes: [{ code: 'GST', rateBp: '500', amount: { cents: '7173' } }],
      total: { cents: '150623' },
    });
    const list = await api.get<QuoteSummary[]>('/api/quotes?status=DRAFT');
    expect(list.find((s) => s.id === q.id)?.total).toEqual({ cents: '150623' });
    const detail = await api.get<JobDetail>(`/api/jobs/${ctx.job.id}`);
    expect(detail.quotes.map((s) => s.number)).toEqual([q.number]);
  });

  it('a design line pins the hash, price and book; a later design edit only marks it stale (Review Focus 5)', async () => {
    const { design, item } = await designItem(ctx.job.id);
    const book = await db.prisma.priceBook.findFirstOrThrow({ where: { status: 'active' } });
    const q = await line(ctx.quote, { kind: 'item', jobItemId: item.id });
    const l = first(optionOf(q).lines);
    expect(l).toMatchObject({
      description: 'Lite',
      qty: 1,
      stale: null,
      design: {
        designId: design.id,
        resultHash: design.resultHash,
        priceBookId: book.id,
        priceBookVersion: 1,
        panels: [{ widthTicks: 20 * 8128, heightTicks: 30 * 8128, glassKey: 'clear|3048' }],
      },
    });
    expect(BigInt(l.unitPrice.cents)).toBeGreaterThan(BigInt(l.cost.cents));
    await api.put(`/api/designs/${design.id}`, {
      version: design.version,
      input: { ...DESIGN_BODY.input, widthTicks: 24 * 8128 },
    });
    const again = await api.get<Quote>(`/api/quotes/${q.id}`);
    expect(first(optionOf(again).lines)).toMatchObject({
      unitPrice: l.unitPrice,
      cost: l.cost,
      design: { resultHash: design.resultHash },
      stale: 'design-changed',
    });
  });

  it('a design line priced from a book older than priceBookStaleMonths warns PRICE_BOOK_STALE', async () => {
    const book = await db.prisma.priceBook.findFirstOrThrow({ where: { status: 'active' } });
    const settings = await api.get<QuotingSettings>('/api/settings/quoting');
    expect(settings.priceBookStaleMonths).toBe(12);
    const warningsAt = async (monthsOld: number) => {
      const at = new Date();
      at.setUTCMonth(at.getUTCMonth() - monthsOld);
      await db.prisma.priceBook.update({ where: { id: book.id }, data: { effectiveFrom: at } });
      const { job, quote } = await newQuote();
      const { item } = await designItem(job.id);
      return first(optionOf(await line(quote, { kind: 'item', jobItemId: item.id })).lines)
        .warnings;
    };
    try {
      expect(await warningsAt(11)).not.toContain('PRICE_BOOK_STALE');
      expect(await warningsAt(13)).toContain('PRICE_BOOK_STALE');
      await api.put('/api/settings/quoting', { ...settings, priceBookStaleMonths: 24 });
      expect(await warningsAt(13)).not.toContain('PRICE_BOOK_STALE');
    } finally {
      await api.put('/api/settings/quoting', settings);
      await db.prisma.priceBook.update({
        where: { id: book.id },
        data: { effectiveFrom: book.effectiveFrom },
      });
    }
  });

  it('retiring the pinned price book marks the line price-book-changed', async () => {
    const { item } = await designItem(ctx.job.id);
    const q = await line(ctx.quote, { kind: 'item', jobItemId: item.id });
    const active = { status: 'active' as const };
    const ids = (await db.prisma.priceBook.findMany({ where: active })).map((b) => b.id);
    await db.prisma.priceBook.updateMany({ where: active, data: { status: 'retired' } });
    try {
      const again = await api.get<Quote>(`/api/quotes/${q.id}`);
      expect(first(optionOf(again).lines).stale).toBe('price-book-changed');
      const none = await newQuote();
      const { item: other } = await designItem(none.job.id);
      const res = await addLine(none.quote, { kind: 'item', jobItemId: other.id });
      expect([res.statusCode, codeOf(res)]).toEqual([422, 'NO_PRICE_BOOK']);
    } finally {
      await db.prisma.priceBook.updateMany({ where: { id: { in: ids } }, data: active });
    }
  });

  it('a builder at −10% gets 90% of the list sell on a design line', async () => {
    const { item } = await designItem(ctx.job.id);
    const list = first(optionOf(await line(ctx.quote, { kind: 'item', jobItemId: item.id })).lines);
    const builder = await newQuote({ type: 'builder', priceLevelBp: -1000 });
    const { item: same } = await designItem(builder.job.id);
    const l = first(
      optionOf(await line(builder.quote, { kind: 'item', jobItemId: same.id })).lines,
    );
    // Half-up on the magnitude, like Money.mulFrac.
    expect(BigInt(l.unitPrice.cents)).toBe((BigInt(list.unitPrice.cents) * 9n + 5n) / 10n);
  });

  it('a stale version is 409 CONFLICT and the line is not added', async () => {
    const q = await line(ctx.quote, manual('Mirror', 1, '100'));
    const res = await addLine(ctx.quote, manual('Late', 1, '100'));
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'CONFLICT']);
    const now = await api.get<Quote>(`/api/quotes/${q.id}`);
    expect([now.version, optionOf(now).lines.map((x) => x.description)]).toEqual([
      q.version,
      ['Mirror'],
    ]);
  });

  it('options: add, rename, and removing the only option is 422 QUOTE_EMPTY', async () => {
    const only = optionOf(ctx.quote);
    const res = await api.raw(
      'DELETE',
      `/api/quote-options/${only.id}?version=${String(ctx.quote.version)}`,
    );
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'QUOTE_EMPTY']);
    const two = await api.post<Quote>(`/api/quotes/${ctx.quote.id}/options`, {
      version: ctx.quote.version,
      label: 'Option B',
    });
    const b = first(two.revision.options.filter((o) => o.label === 'Option B'));
    const renamed = await api.put<Quote>(`/api/quote-options/${b.id}`, {
      version: two.version,
      label: 'Option B (low iron)',
    });
    const gone = await api.raw(
      'DELETE',
      `/api/quote-options/${only.id}?version=${String(renamed.version)}`,
    );
    expect(gone.json<Quote>().revision.options.map((o) => o.label)).toEqual([
      'Option B (low iron)',
    ]);
  });

  it('MARGIN_BELOW_MIN shows when cost leaves less than minMarginBp', async () => {
    const q = await line(ctx.quote, manual('Thin', 1, '10000', '8000'));
    expect(optionOf(q).totals).toMatchObject({ marginBp: '2000', warnings: ['MARGIN_BELOW_MIN'] });
    expect(first(optionOf(q).lines).cost).toEqual({ cents: '8000' });
  });

  it('lines: edit and remove; a plain item needs a unitPrice; an inactive tax code is 400', async () => {
    const item = await api.post<JobItem>(`/api/jobs/${ctx.job.id}/items`, {
      description: 'Labour',
      qty: 3,
    });
    const noPrice = await addLine(ctx.quote, { kind: 'item', jobItemId: item.id });
    expect(noPrice.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('line.unitPrice');
    const pst = await db.prisma.taxCode.create({
      data: { code: 'PST-OFF', name: 'PST', rateBp: 700, active: false },
    });
    const badTax = await addLine(ctx.quote, { ...manual('x', 1, '1'), taxCodeIds: [pst.id] });
    expect(badTax.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('line.taxCodeIds');
    const q = await line(ctx.quote, {
      kind: 'item',
      jobItemId: item.id,
      unitPrice: { cents: '8500' },
      taxCodeIds: [],
    });
    const l = first(optionOf(q).lines);
    expect([l.qty, l.amount, optionOf(q).totals.taxes]).toEqual([3, { cents: '25500' }, []]);
    const edited = await api.put<Quote>(`/api/quote-lines/${l.id}`, { version: q.version, qty: 1 });
    expect(first(optionOf(edited).lines).amount).toEqual({ cents: '8500' });
    const inUse = await api.raw('DELETE', `/api/job-items/${item.id}`);
    expect([inUse.statusCode, codeOf(inUse)]).toEqual([409, 'CONFLICT']);
    const removed = await api.raw(
      'DELETE',
      `/api/quote-lines/${l.id}?version=${String(edited.version)}`,
    );
    expect(optionOf(removed.json<Quote>()).lines).toEqual([]);
  });

  it('header edits, and quoting settings drive new quotes and design prices', async () => {
    const h = await api.put<Quote>(`/api/quotes/${ctx.quote.id}/revision`, {
      version: ctx.quote.version,
      coverNote: 'Hi',
      terms: 'Net 30',
      presentation: { mode: 'summary' },
      validDays: 14,
    });
    expect(h.revision).toMatchObject({
      coverNote: 'Hi',
      validDays: 14,
      presentation: { mode: 'summary' },
    });
    const before = await api.get<QuotingSettings>('/api/settings/quoting');
    expect(before).toMatchObject({ markupBp: '5000', validDays: 30, defaultTaxCodes: ['GST'] });
    const { design } = await designItem(ctx.job.id);
    const sellAt = async () =>
      (await api.get<{ price: { sell: { cents: string } } }>(`/api/designs/${design.id}`)).price
        .sell;
    const sell50 = await sellAt();
    await api.put('/api/settings/quoting', { ...before, markupBp: '10000', validDays: 45 });
    try {
      expect(BigInt((await sellAt()).cents)).toBeGreaterThan(BigInt(sell50.cents));
      expect((await newQuote()).quote.revision.validDays).toBe(45);
    } finally {
      await api.put('/api/settings/quoting', before);
    }
  });
});
