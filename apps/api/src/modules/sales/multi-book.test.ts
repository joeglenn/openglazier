import type {
  Design,
  Job,
  JobItem,
  PriceBookSummary,
  PurchaseOrder,
  Quote,
} from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { SAMPLE_BOOK } from '@openglazier/pricing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { codeOf, first, ownerClient, seedCustomer } from './sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t));
  await seedSampleCatalog(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

/** The shower module's door + panel template: glass, polish, notches, hinges, clamps, a pull. */
const SHOWER = {
  moduleId: 'shower',
  name: 'Door + panel',
  input: first(DESIGN_MODULES.shower.templates().filter((x) => x.id === 'door-panel')).input,
};

/** A real supplier, created after the SAMPLE ones, with one active book of SAMPLE_BOOK's `kinds`. */
async function realBook(name: string, kind: 'glass' | 'hardware', kinds: readonly string[]) {
  const supplier = await db.prisma.supplier.create({ data: { name, kind } });
  const book = await db.prisma.priceBook.create({
    data: {
      supplierId: supplier.id,
      version: 1,
      status: 'active',
      effectiveFrom: new Date(),
      lines: {
        createMany: {
          data: SAMPLE_BOOK.lines
            .filter((l) => kinds.includes(l.targetKind))
            .map((l) => ({
              targetKind: l.targetKind,
              targetKey: l.targetKey,
              unit: l.unit,
              costCents: l.cost.cents + 1n,
            })),
        },
      },
    },
  });
  return { supplier, book };
}

/** A job with one shower item and a draft quote holding its line. */
async function showerQuote() {
  const c = await seedCustomer(db.prisma);
  const job = await api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
  const design = await api.post<Design>('/api/designs', SHOWER);
  const item = await api.post<JobItem>(`/api/jobs/${job.id}/items`, {
    description: 'Shower',
    designId: design.id,
  });
  const draft = await api.post<Quote>(`/api/jobs/${job.id}/quotes`);
  const quote = await api.post<Quote>(
    `/api/quote-options/${first(draft.revision.options).id}/lines`,
    { version: draft.version, line: { kind: 'item', jobItemId: item.id } },
  );
  return { job, design, quote, line: first(first(quote.revision.options).lines) };
}
const lineOf = async (id: string) =>
  first(first((await api.get<Quote>(`/api/quotes/${id}`)).revision.options).lines);
const codes = (d: { price: { diagnostics: { code: string }[] } }) =>
  d.price.diagnostics.map((x) => x.code);
const book = (id: string, action: 'retire' | 'restore') =>
  api.raw('POST', `/api/catalog/price-books/${id}/${action}`);

describe('quotes price glass and hardware from different suppliers', () => {
  let before: Awaited<ReturnType<typeof showerQuote>>;
  let sent: Quote;
  let real: {
    glass: Awaited<ReturnType<typeof realBook>>;
    hw: Awaited<ReturnType<typeof realBook>>;
  };

  it('SAMPLE glass + SAMPLE extras: the shower line is fully priced and warns SAMPLE_PRICE, as does its design', async () => {
    before = await showerQuote();
    expect(before.line.warnings).toContain('SAMPLE_PRICE');
    expect(before.line.warnings).not.toContain('MISSING_PRICE');
    expect(codes(before.design)).toEqual(['SAMPLE_PRICE']);
    const other = await showerQuote();
    ({ quote: sent } = await api.post<{ quote: Quote }>(`/api/quotes/${other.quote.id}/send`, {
      version: other.quote.version,
    }));
  });

  it('a real glass book plus a separate hardware book, created after the SAMPLE ones, price the shower with no MISSING_PRICE', async () => {
    real = {
      glass: await realBook('Real Glass Co', 'glass', ['glass', 'process']),
      hw: await realBook('Real Hardware Co', 'hardware', ['hardware']),
    };
    const after = await showerQuote();
    expect(after.line.warnings).not.toContain('MISSING_PRICE');
    expect(after.line.warnings).not.toContain('SAMPLE_PRICE');
    expect(after.line.design?.priceBookId).toBe(real.glass.book.id);
    expect(codes(after.design)).toEqual([]);
  });

  it('existing draft and sent quotes and their designs stay identical', async () => {
    expect(await lineOf(before.quote.id)).toEqual(before.line);
    expect(await api.get<Quote>(`/api/quotes/${sent.id}`)).toEqual(sent);
    expect((await api.get<Design>(`/api/designs/${before.design.id}`)).price).toEqual(
      before.design.price,
    );
  });

  it('purchase orders still split by supplier: glass from the glass book, hardware from the hardware book', async () => {
    const { job } = await showerQuote();
    const po = (supplierId: string, kinds: string[]) =>
      api.post<PurchaseOrder>(`/api/jobs/${job.id}/purchase-orders`, { supplierId, kinds });
    const glass = await po(real.glass.supplier.id, ['glass']);
    const hw = await po(real.hw.supplier.id, ['hardware']);
    expect(glass.lines.map((l) => l.kind)).toEqual(['glass', 'glass']);
    expect(hw.lines.length).toBeGreaterThan(0);
    expect(hw.lines.every((l) => l.kind === 'hardware')).toBe(true);
    expect([...glass.lines, ...hw.lines].every((l) => BigInt(l.unitCost.cents) > 0n)).toBe(true);
  });

  it('retire takes a book out of pricing (audited), restore puts it back; never two active per supplier', async () => {
    const priced = await showerQuote();
    const res = await book(real.glass.book.id, 'retire');
    expect([res.statusCode, res.json<PriceBookSummary>().status]).toEqual([200, 'retired']);
    expect((await lineOf(priced.quote.id)).stale).toBe('price-book-changed');
    expect((await showerQuote()).line.warnings).toContain('SAMPLE_PRICE');
    expect(codeOf(await book(real.glass.book.id, 'retire'))).toBe('CONFLICT');

    const v2 = await db.prisma.priceBook.create({
      data: {
        supplierId: real.glass.supplier.id,
        version: 2,
        status: 'active',
        effectiveFrom: new Date(),
      },
    });
    const clash = await book(real.glass.book.id, 'restore');
    expect([clash.statusCode, codeOf(clash)]).toEqual([409, 'CONFLICT']);
    await db.prisma.priceBook.delete({ where: { id: v2.id } });

    const back = await book(real.glass.book.id, 'restore');
    expect([back.statusCode, back.json<PriceBookSummary>().status]).toEqual([200, 'active']);
    expect((await showerQuote()).line.design?.priceBookId).toBe(real.glass.book.id);
    const logs = await db.prisma.auditLog.findMany({
      where: { entityId: real.glass.book.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.action)).toEqual(['pricebook.retire', 'pricebook.restore']);
    expect((await book('00000000-0000-7000-8000-000000000000', 'retire')).statusCode).toBe(404);
  });
});
