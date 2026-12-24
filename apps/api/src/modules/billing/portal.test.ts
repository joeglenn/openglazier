import type { Invoice, PortalInvoice } from '@openglazier/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { hashToken } from '../sales/index.js';
import { acceptedJob, codeOf, issue, issueNew, ownerClient } from './billing.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let ip = 0;
let client: string;
beforeEach(() => {
  ip += 1;
  client = `198.51.100.${String(ip)}`;
});
const page = (tok: string, path = '') =>
  t.app.inject({
    url: `/api/customer-invoices/${tok}${path}`,
    headers: { 'x-forwarded-for': client },
  });

/** A SYNTHETIC manual payment row, as Task 11's recordManual writes it. */
const pay = (invoiceId: string, cents: bigint) =>
  db.prisma.payment.create({
    data: {
      invoiceId,
      provider: 'manual',
      method: 'cheque',
      amountCents: cents,
      receivedAt: new Date(),
      receivedOn: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`),
    },
  });

describe('customer invoice page', () => {
  it('shows the frozen invoice, the balance and only show_customer photos with signed URLs', async () => {
    const { job } = await acceptedJob(t, api);
    const { invoice, token } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    await db.prisma.diaryEntry.create({
      data: {
        jobId: job.id,
        kind: 'photo',
        body: 'Site',
        attachments: {
          create: [
            {
              objectKey: 'k/before.jpg',
              mime: 'image/jpeg',
              bytes: 1,
              tags: ['before', 'show_customer'],
            },
            {
              objectKey: 'k/after.jpg',
              mime: 'image/jpeg',
              bytes: 1,
              tags: ['after', 'show_customer'],
            },
            { objectKey: 'k/misc.jpg', mime: 'image/jpeg', bytes: 1, tags: ['show_customer'] },
            { objectKey: 'k/private.jpg', mime: 'image/jpeg', bytes: 1, tags: ['before'] },
            { objectKey: 'k/plan.pdf', mime: 'application/pdf', bytes: 1, tags: ['show_customer'] },
          ],
        },
      },
    });
    await pay(invoice.id, 25311n);
    const res = await page(token);
    expect(res.statusCode).toBe(200);
    const v = res.json<PortalInvoice>();
    expect([v.invoice.number, v.invoice.customer.name, v.status, v.balance.cents]).toEqual([
      invoice.number,
      'Smith & Sons <Ltd>',
      'PARTIAL',
      '50000',
    ]);
    expect(v.photos.map((p) => p.tag).sort()).toEqual(['after', 'before', 'other']);
    expect(v.photos.every((p) => p.url.includes('/api/files/') && !p.url.includes('private'))).toBe(
      true,
    );
    expect(v.payments.map((p) => [p.amount.cents, p.method])).toEqual([['25311', 'cheque']]);
    expect(v.pay).toBeNull(); // no gateway configured
    expect(JSON.stringify(v)).not.toMatch(/cost|margin/i);
    const tok = await db.prisma.portalToken.findUniqueOrThrow({
      where: { tokenHash: hashToken(token) },
    });
    expect(tok.lastViewedAt).not.toBeNull();
  });

  it('an unknown, malformed, expired or revoked token is the same 404 with no customer data', async () => {
    const { job } = await acceptedJob(t, api);
    const { invoice } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    const link = async () =>
      (await api.post<{ url: string }>(`/api/invoices/${invoice.id}/link`, {})).url.split(
        '/i/',
      )[1] ?? '';
    const expired = await link();
    await db.prisma.portalToken.update({
      where: { tokenHash: hashToken(expired) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const revoked = await link();
    await db.prisma.portalToken.update({
      where: { tokenHash: hashToken(revoked) },
      data: { revokedAt: new Date() },
    });
    const answers = await Promise.all(
      ['x', 'A'.repeat(43), expired, revoked].flatMap((x) => [page(x), page(x, '/pdf')]),
    );
    expect(
      new Set(
        answers.map(
          (r) => `${String(r.statusCode)} ${codeOf(r)} ${r.json<{ detail: string }>().detail}`,
        ),
      ).size,
    ).toBe(1);
    expect(answers.map((r) => r.statusCode)).toEqual(Array(8).fill(404));
    expect(answers.some((r) => r.body.includes('Smith'))).toBe(false);
  });

  it('a quote token cannot open an invoice and an invoice token cannot open a quote', async () => {
    const { job, quote } = await acceptedJob(t, api);
    const { token } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    const quoteLink =
      (await api.post<{ url: string }>(`/api/quotes/${quote.id}/links`)).url.split('/p/')[1] ?? '';
    expect((await page(quoteLink)).statusCode).toBe(404);
    const res = await t.app.inject({
      url: `/api/portal/${token}`,
      headers: { 'x-forwarded-for': client },
    });
    expect(res.statusCode).toBe(404);
  });

  it('pay is null for a credit note and for a paid invoice; the PDF opens from the link', async () => {
    const { job } = await acceptedJob(t, api);
    const { invoice, token } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    const cn = await api.post<Invoice>(`/api/invoices/${invoice.id}/credit-notes`, {
      mode: 'lines',
      lines: [{ description: 'Goodwill', qty: 1, unitPrice: { cents: '1000' }, taxCodeIds: [] }],
    });
    const cnToken = (await issue(api, cn)).token;
    const credit = (await page(cnToken)).json<PortalInvoice>();
    expect([credit.invoice.kind, credit.status, credit.pay]).toEqual(['credit', 'ISSUED', null]);
    await pay(invoice.id, 74311n);
    const paid = (await page(token)).json<PortalInvoice>();
    expect([paid.status, paid.balance.cents, paid.pay]).toEqual(['PAID', '0', null]);
    const pdf = await page(token, '/pdf');
    expect([pdf.statusCode, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(pdf.body).toContain(invoice.number ?? 'x');
  });

  it("a receipt opens for the invoice's own payment; another invoice's payment, or a bad id, is 404", async () => {
    const { job } = await acceptedJob(t, api);
    const a = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    const b = await issueNew(api, job.id, { kind: 'progress', percentBp: 1000 });
    const mine = await pay(a.invoice.id, 10000n);
    const theirs = await pay(b.invoice.id, 10000n);
    const ok = await page(a.token, `/receipts/${mine.id}/pdf`);
    expect([ok.statusCode, ok.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(ok.body).toContain('Balance remaining $653.11');
    expect((await page(a.token, `/receipts/${theirs.id}/pdf`)).statusCode).toBe(404);
    expect((await page(a.token, '/receipts/nope/pdf')).statusCode).toBe(404);
  });

  it('without a gateway: preview and pay are 422 PAYMENTS_OFF and every webhook is 400 BAD_SIGNATURE', async () => {
    const { job } = await acceptedJob(t, api);
    const { token } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    const body = {
      confirmationTokenId: 'ctoken_x',
      amount: { cents: '100' },
      surcharge: { cents: '0' },
    };
    for (const path of ['/payment-preview', '/pay']) {
      const res = await t.app.inject({
        method: 'POST',
        url: `/api/customer-invoices/${token}${path}`,
        payload: body,
        headers: { 'x-forwarded-for': client },
      });
      expect([res.statusCode, codeOf(res)]).toEqual([422, 'PAYMENTS_OFF']);
    }
    const hook = await t.app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      payload: '{}',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=x' },
    });
    expect([hook.statusCode, codeOf(hook)]).toEqual([400, 'BAD_SIGNATURE']);
  });
});
