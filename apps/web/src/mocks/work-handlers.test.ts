import { describe, expect, it } from 'vitest';
import { crmApi } from '../features/crm/api.js';
import { jobsApi } from '../features/jobs/api.js';
import { portalApi } from '../features/portal/api.js';
import { quotesApi } from '../features/quotes/api.js';
import { resetMockDb, seededOwner } from './db.js';
import { isImage } from './crm-handlers.js';
import { loadWork, saveWork } from './work-db.js';

const rejected = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => e,
  );

/** SYNTHETIC: 1 × $1,234.50 + 2 × $100.00 with GST, as in packages/contracts fixtures. */
async function mockQuoteWithLines() {
  resetMockDb(seededOwner());
  const customer = await crmApi.createCustomer({ name: 'Smith & Sons <Ltd>', type: 'residential' });
  const job = await jobsApi.create({ customerId: customer.id, title: 'Ensuite shower' });
  let q = await jobsApi.newQuote(job.id);
  const [gst] = await quotesApi.taxCodes();
  if (!gst) throw new Error('the catalogue mock seeds GST');
  const optionId = q.revision.options[0]?.id ?? '';
  for (const [description, cents, qty] of [
    ['Frameless shower', '123450', 1],
    ['Install, per hour', '10000', 2],
  ] as const) {
    q = await quotesApi.addLine(optionId, {
      version: q.version,
      line: { kind: 'manual', description, qty, unitPrice: { cents }, taxCodeIds: [gst.id] },
    });
  }
  return { q, optionId };
}

describe('crm/sales/diary mock refuses what the api refuses', () => {
  it('mock totals match the api fixture: $1,506.23', async () => {
    const { q } = await mockQuoteWithLines();
    const t = q.revision.options[0]?.totals;
    expect([t?.subtotal.cents, t?.taxes.map((x) => x.amount.cents), t?.total.cents]).toEqual([
      '143450',
      ['7173'],
      '150623',
    ]);
  });

  it('send then edit is 409 REVISION_LOCKED; accept twice is 200 then 409', async () => {
    const { q, optionId } = await mockQuoteWithLines();
    const lineId = q.revision.options[0]?.lines[0]?.id ?? '';
    const { quote, portalUrl } = await quotesApi.send(q.id, q.version);
    expect(quote.status).toBe('SENT');
    expect(
      await rejected(quotesApi.updateLine(lineId, { version: quote.version, qty: 3 })),
    ).toMatchObject({ status: 409, code: 'REVISION_LOCKED' });
    const token = portalUrl.split('/p/')[1] ?? '';
    expect(token).toMatch(/^[\w-]{43}$/);
    const accepted = await portalApi.accept(token, { optionId, name: ' Jo Smith ', notes: '' });
    expect([accepted.status, accepted.acceptedName]).toEqual(['ACCEPTED', 'Jo Smith']);
    expect(
      await rejected(portalApi.accept(token, { optionId, name: 'Jo Smith', notes: '' })),
    ).toMatchObject({ status: 409, code: 'ILLEGAL_TRANSITION' });
  });

  it('a stale version is 409 CONFLICT and nothing changes', async () => {
    const { q } = await mockQuoteWithLines();
    const body = { version: q.version - 1, label: 'Option B' };
    expect(await rejected(quotesApi.addOption(q.id, body))).toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect((await quotesApi.get(q.id)).revision.options).toHaveLength(1);
  });

  it('sending an empty quote is 422 QUOTE_EMPTY', async () => {
    resetMockDb(seededOwner());
    const c = await crmApi.createCustomer({ name: 'A', type: 'residential' });
    const job = await jobsApi.create({ customerId: c.id, title: 'T' });
    const q = await jobsApi.newQuote(job.id);
    expect(await rejected(quotesApi.send(q.id, q.version))).toMatchObject({
      status: 422,
      code: 'QUOTE_EMPTY',
    });
  });

  it('an unknown token is 404; a quote past its expiry refuses accept with QUOTE_EXPIRED', async () => {
    const { q, optionId } = await mockQuoteWithLines();
    expect(await rejected(portalApi.get('x'.repeat(43)))).toMatchObject({ status: 404 });
    const { portalUrl } = await quotesApi.send(q.id, q.version);
    const token = portalUrl.split('/p/')[1] ?? '';
    const db = loadWork();
    for (const s of db.quotes) s.expiresAt = '2020-01-01T00:00:00.000Z';
    saveWork(db);
    expect((await portalApi.get(token)).canAccept).toBe(false);
    expect(
      await rejected(portalApi.accept(token, { optionId, name: 'Jo Smith', notes: '' })),
    ).toMatchObject({ status: 409, code: 'QUOTE_EXPIRED' });
  });

  it('a revoked link is 404 like an unknown one', async () => {
    const { q } = await mockQuoteWithLines();
    const { portalUrl } = await quotesApi.send(q.id, q.version);
    await quotesApi.revokeLinks(q.id);
    expect(await rejected(portalApi.get(portalUrl.split('/p/')[1] ?? ''))).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});

// jsdom cannot send file bodies through fetch; e2e uploads real files.
describe('mock upload sniffing', () => {
  it('accepts PNG, JPEG and WebP magic bytes, refuses a PDF and text', () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(isImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe(true);
    expect(isImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(isImage(bytes('RIFF\0\0\0\0WEBP'))).toBe(true);
    expect(isImage(bytes('%PDF-1.7'))).toBe(false);
    expect(isImage(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(false);
  });

  it('DELETE without ?version= is 400, not a write at version 0', async () => {
    const { q } = await mockQuoteWithLines();
    const lineId = q.revision.options[0]?.lines[0]?.id ?? '';
    const res = await fetch(new URL(`/api/quote-lines/${lineId}`, location.origin), {
      method: 'DELETE',
      headers: { 'x-csrf-token': 'seeded-csrf' },
    });
    expect(res.status).toBe(400);
  });
});
