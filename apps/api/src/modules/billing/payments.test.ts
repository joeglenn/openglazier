import type { Invoice, Payment, PaymentPreview, PortalInvoice } from '@openglazier/contracts';
import { addDays } from '@openglazier/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { todayIn } from '../../shared/today.js';
import {
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type DbTestApp,
} from '../../test-app.js';
import { acceptedJob, codeOf, issueNew, ownerClient } from './billing.test-support.js';
import {
  createFakeGateway,
  FAKE_WEBHOOK_SECRET,
  VISA_CREDIT,
} from './infrastructure/fake-gateway.js';
import { signed, stripeEvent } from './webhook.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
const jobs = createRecordingJobQueue();
const fake = createFakeGateway();
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { jobs, gateway: fake });
  api = ownerClient(t, await completeSetup(t));
  // Surcharge on, notice given 60 days ago (past the 30-day wait).
  const today = todayIn('America/Edmonton', new Date());
  const notice = new Date(Date.parse(today) - 60 * 86_400_000).toISOString().slice(0, 10);
  const s = await api.get<object>('/api/settings/billing');
  await api.put('/api/settings/billing', {
    ...s,
    surcharge: {
      enabled: true,
      rateBp: 240,
      noticeGivenOn: notice,
      attestNotified: true,
      attestNotQuebec: true,
    },
  });
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let ip = 0;
let client: string;
let invoice: Invoice;
let token: string;
beforeEach(async () => {
  ip += 1;
  client = `192.0.2.${String(ip)}`;
  fake.next.status = 'succeeded';
  fake.next.declined = null;
  fake.next.refuseSurcharge = false;
  const { job } = await acceptedJob(t, api);
  ({ invoice, token } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 }));
});

const post = (path: string, payload: object, tok = token) =>
  t.app.inject({
    method: 'POST',
    url: `/api/customer-invoices/${tok}${path}`,
    payload,
    headers: { 'x-forwarded-for': client },
  });
const preview = (confirmationTokenId: string, cents = '75311') =>
  post('/payment-preview', { confirmationTokenId, amount: { cents } });
const payBody = (confirmationTokenId: string, cents: string, surcharge: string) => ({
  confirmationTokenId,
  amount: { cents },
  surcharge: { cents: surcharge },
});
const pay = (ctoken: string, cents = '75311', surcharge = '1807') =>
  post('/pay', payBody(ctoken, cents, surcharge));
const payments = () =>
  db.prisma.payment.findMany({ where: { invoiceId: invoice.id }, include: { refunds: true } });
const receipts = () =>
  jobs.sent.filter((j) => (j.data as { template: string }).template === 'payment.receipt').length;
const pinned = async () =>
  (await db.prisma.diaryEntry.findMany({ where: { jobId: invoice.jobId, pinned: true } })).map(
    (d) => d.body,
  );
const hook = (body: string, sig = signed(body, FAKE_WEBHOOK_SECRET)) =>
  t.app.inject({
    method: 'POST',
    url: '/api/webhooks/stripe',
    payload: body,
    headers: { 'content-type': 'application/json', 'stripe-signature': sig },
  });
const succeededEvent = (
  eventId: string,
  p: { paymentRef: string; amount: bigint; surcharge: bigint },
) =>
  JSON.stringify(
    stripeEvent(
      'payment_intent.succeeded',
      {
        id: p.paymentRef,
        object: 'payment_intent',
        amount: Number(p.amount + p.surcharge),
        amount_received: Number(p.amount + p.surcharge),
        amount_details: { surcharge: { amount: Number(p.surcharge) } },
        metadata: {
          invoiceId: invoice.id,
          amountCents: p.amount.toString(),
          surchargeCents: p.surcharge.toString(),
          funding: 'credit',
          brand: 'visa',
          last4: '4242',
        },
      },
      eventId,
    ),
  );

describe('card payments', () => {
  it('the page offers Pay with the surcharge notice; preview: credit at 2.40% on $753.11 → $18.07, total $771.18; debit → 0 (Review Focus 3)', async () => {
    const page = await t.app.inject({
      url: `/api/customer-invoices/${token}`,
      headers: { 'x-forwarded-for': client },
    });
    const v = page.json<PortalInvoice>();
    expect([v.pay?.publishableKey, v.pay?.minAmount.cents, v.pay?.surcharge?.rateBp]).toEqual([
      'pk_test_fake',
      '100',
      240,
    ]);
    expect(v.pay?.surcharge?.notice).toContain('2.40% surcharge');
    const credit = (await preview('ctoken_visacredit')).json<PaymentPreview>();
    expect(credit).toEqual({
      amount: { cents: '75311' },
      surcharge: { cents: '1807' },
      total: { cents: '77118' },
      funding: 'credit',
      reason: 'APPLIED',
      brand: 'visa',
      last4: '4242',
    });
    const debit = (await preview('ctoken_visadebit')).json<PaymentPreview>();
    expect([debit.surcharge.cents, debit.reason]).toEqual(['0', 'NOT_CREDIT']);
    const over = await preview('ctoken_visacredit', '75312');
    const under = await preview('ctoken_visacredit', '99');
    expect([over.statusCode, under.statusCode]).toEqual([400, 400]);
    expect(over.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('amount');
  });

  it('a Quebec billing address is never surcharged, and pay with the stale surcharge → 409 SURCHARGE_CHANGED, nothing charged', async () => {
    fake.cards.set('ctoken_quebec', { ...VISA_CREDIT, state: null, postalCode: 'H2X 1Y4' });
    const before = fake.charges.size;
    const res = await pay('ctoken_quebec');
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'SURCHARGE_CHANGED']);
    expect(res.json<{ details: { preview: PaymentPreview } }>().details.preview.reason).toBe(
      'QUEBEC',
    );
    expect(fake.charges.size).toBe(before);
    expect(await payments()).toEqual([]);
  });

  it('pay twice with the same confirmation token uses one idempotency key: one charge, one payment (Review Focus 2)', async () => {
    fake.cards.set('ctoken_twice', VISA_CREDIT);
    const [a, b] = [
      await pay('ctoken_twice', '10000', '240'),
      await pay('ctoken_twice', '10000', '240'),
    ];
    expect([a.statusCode, b.statusCode, a.json()]).toEqual([
      200,
      200,
      { status: 'succeeded', clientSecret: null },
    ]);
    expect(fake.charges.has(`pay:${invoice.id}:ctoken_twice`)).toBe(true);
    const rows = await payments();
    expect(rows.map((p) => [p.amountCents, p.surchargeCents, p.cardLast4, p.cardFunding])).toEqual([
      [10000n, 240n, '4242', 'credit'],
    ]);
    const customer = await db.prisma.customer.findUniqueOrThrow({
      where: { id: invoice.customerId },
    });
    expect(customer.stripeCustomerId).toMatch(/^cus_fake_/);
  });

  it('two tabs paying the whole balance at once: one charge, the other is 400 amount and charges nothing', async () => {
    fake.cards.set('ctoken_tab1', VISA_CREDIT);
    fake.cards.set('ctoken_tab2', VISA_CREDIT);
    const before = fake.charges.size;
    const [a, b] = await Promise.all([pay('ctoken_tab1'), pay('ctoken_tab2')]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 400]);
    expect(fake.charges.size).toBe(before + 1);
    const v = await api.get<Invoice>(`/api/invoices/${invoice.id}`);
    expect([v.status, v.balance.cents]).toEqual(['PAID', '0']);
  });

  it('a synchronous success, then the same payment_intent.succeeded twice → one payment, one receipt job (Review Focus 1)', async () => {
    const sent = receipts();
    expect((await pay('ctoken_visacredit')).statusCode).toBe(200);
    const [p] = await payments();
    const body = succeededEvent(`evt_${randomUUID()}`, {
      paymentRef: p?.providerRef ?? '',
      amount: 75311n,
      surcharge: 1807n,
    });
    const [r1, r2] = [await hook(body), await hook(body)];
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    expect(await payments()).toHaveLength(1);
    expect(receipts()).toBe(sent + 1);
    const diary = await db.prisma.diaryEntry.findMany({
      where: { jobId: invoice.jobId, kind: 'payment' },
    });
    expect(diary.map((d) => d.body)).toEqual([
      `Payment $753.11 by Visa credit ••4242 (surcharge $18.07) — ${invoice.number ?? ''}, balance $0.00`,
    ]);
  });

  it('a payment that completes later (3-D Secure) on a paid invoice → balance −$753.11, CREDIT_OWING and a pinned note', async () => {
    await pay('ctoken_visacredit');
    const late = succeededEvent(`evt_${randomUUID()}`, {
      paymentRef: `pi_late_${invoice.id}`,
      amount: 75311n,
      surcharge: 0n,
    });
    expect((await hook(late)).statusCode).toBe(200);
    const v = await api.get<Invoice>(`/api/invoices/${invoice.id}`);
    expect([v.balance.cents, v.warnings.includes('CREDIT_OWING')]).toEqual(['-75311', true]);
    expect(await pinned()).toContainEqual(expect.stringContaining('Credit owing $753.11'));
  });

  it('a wrong secret is 400 BAD_SIGNATURE; a valid signature 301 s old is 400; neither writes', async () => {
    const body = succeededEvent(`evt_${randomUUID()}`, {
      paymentRef: 'pi_forged',
      amount: 75311n,
      surcharge: 0n,
    });
    const events = await db.prisma.webhookEvent.count();
    const wrong = await hook(body, signed(body, 'whsec_wrong'));
    const old = await hook(
      body,
      signed(body, FAKE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 301),
    );
    expect([wrong.statusCode, codeOf(wrong), old.statusCode, codeOf(old)]).toEqual([
      400,
      'BAD_SIGNATURE',
      400,
      'BAD_SIGNATURE',
    ]);
    expect([await db.prisma.webhookEvent.count(), (await payments()).length]).toEqual([events, 0]);
  });

  it('refund $300.00 of a surcharged payment sends $307.20 to Stripe; the rest sends $463.98; over the rest is 422 (Review Focus 8)', async () => {
    await pay('ctoken_visacredit');
    const [p] = await payments();
    const id = p?.id ?? '';
    const first = await api.post<Payment>(`/api/payments/${id}/refunds`, {
      amount: { cents: '30000' },
    });
    expect([first.refunded.cents, first.refundedSurcharge.cents]).toEqual(['30000', '720']);
    const over = await api.raw('POST', `/api/payments/${id}/refunds`, {
      amount: { cents: '45312' },
    });
    expect([over.statusCode, codeOf(over)]).toEqual([422, 'REFUND_EXCEEDS_PAYMENT']);
    const rest = await api.post<Payment>(`/api/payments/${id}/refunds`, {
      amount: { cents: '45311' },
    });
    expect([rest.refunded.cents, rest.refundedSurcharge.cents]).toEqual(['75311', '1807']);
    const sentToStripe = fake.refunds
      .filter((r) => r.paymentRef === p?.providerRef)
      .map((r) => r.amountCents);
    expect(sentToStripe).toEqual([30720n, 46398n]);
    // The refund.created events Stripe then sends are duplicates.
    const refundRef = fake.refunds.at(-1)?.refundRef ?? '';
    const ev = JSON.stringify(
      stripeEvent(
        'refund.created',
        {
          id: refundRef,
          amount: 46398,
          created: 1_800_000_000,
          payment_intent: p?.providerRef,
          status: 'succeeded',
        },
        `evt_${randomUUID()}`,
      ),
    );
    expect((await hook(ev)).statusCode).toBe(200);
    expect((await payments())[0]?.refunds).toHaveLength(2);
    const v = await api.get<Invoice>(`/api/invoices/${invoice.id}`);
    expect([v.status, v.paid.cents]).toEqual(['OPEN', '0']);
  });

  it('a Dashboard refund arriving as refund.created is split and recorded once', async () => {
    await pay('ctoken_visacredit');
    const [p] = await payments();
    const ev = JSON.stringify(
      stripeEvent(
        'refund.created',
        {
          id: `re_dash_${invoice.id}`,
          amount: 30720,
          created: 1_800_000_000,
          payment_intent: p?.providerRef,
          status: 'succeeded',
        },
        `evt_${randomUUID()}`,
      ),
    );
    await hook(ev);
    await hook(ev.replace(/evt_[0-9a-f-]+/, `evt_${randomUUID()}`)); // a new event for the same refund
    const [after] = await payments();
    expect(after?.refunds.map((r) => [r.amountCents, r.surchargeCents])).toEqual([[30000n, 720n]]);
  });

  it('Stripe refusing the surcharge retries plain and pins a note; a declined card is 402 CARD_DECLINED', async () => {
    fake.next.declined = 'Your card was declined.';
    const declined = await pay('ctoken_visacredit');
    expect([
      declined.statusCode,
      codeOf(declined),
      declined.json<{ detail: string }>().detail,
    ]).toEqual([402, 'CARD_DECLINED', 'Your card was declined.']);
    fake.next.declined = null;
    fake.next.refuseSurcharge = true;
    expect((await pay('ctoken_visacredit')).statusCode).toBe(200);
    expect((await payments()).map((p) => [p.amountCents, p.surchargeCents])).toEqual([
      [75311n, 0n],
    ]);
    expect(await pinned()).toContainEqual(expect.stringContaining('without the surcharge'));
  });

  it('3-D Secure: requires_action returns the client secret and records nothing yet', async () => {
    fake.next.status = 'requires_action';
    fake.cards.set('ctoken_3ds', VISA_CREDIT);
    const res = await pay('ctoken_3ds');
    expect(res.json<{ status: string; clientSecret: string }>().status).toBe('requires_action');
    expect(res.json<{ clientSecret: string }>().clientSecret).toMatch(/_secret$/);
    expect(await payments()).toEqual([]);
  });
});

describe('manual payments and the owner routes', () => {
  const manual = (
    key: string | null,
    body: object = {
      method: 'cheque',
      amount: { cents: '50000' },
      receivedOn: invoice.issuedOn,
      reference: '#102',
    },
  ) =>
    api.raw(
      'POST',
      `/api/invoices/${invoice.id}/payments`,
      body,
      key === null ? {} : { 'idempotency-key': key },
    );

  it('without Idempotency-Key → 400; the same key twice → one payment and the same answer', async () => {
    expect((await manual(null)).statusCode).toBe(400);
    const key = randomUUID();
    const [a, b] = [await manual(key), await manual(key)];
    expect([a.statusCode, b.statusCode, b.json()]).toEqual([201, 201, a.json()]);
    expect(a.json<Payment>()).toMatchObject({
      method: 'cheque',
      provider: 'manual',
      amount: { cents: '50000' },
      surcharge: { cents: '0' },
    });
    expect(await payments()).toHaveLength(1);
    const list = await api.get<Payment[]>(`/api/invoices/${invoice.id}/payments`);
    expect(list.map((p) => p.reference)).toEqual(['#102']);
  });

  it('a manual payment dated before the invoice was issued is 400 receivedOn and writes nothing (Phase 11 Review Focus 6)', async () => {
    const { invoice: inv } = await issueNew(api, (await acceptedJob(t, api)).job.id, {
      kind: 'deposit',
      percentBp: 5000,
    });
    const before = await t.deps.prisma.payment.count();
    const pay = (receivedOn: string) =>
      api.raw(
        'POST',
        `/api/invoices/${inv.id}/payments`,
        { method: 'cheque', amount: { cents: '100' }, receivedOn, reference: '' },
        { 'idempotency-key': randomUUID() },
      );
    const r = await pay(addDays(inv.issuedOn ?? '', -1));
    expect([r.statusCode, r.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
      400,
      'receivedOn',
    ]);
    expect(await t.deps.prisma.payment.count()).toBe(before);
    expect((await pay(inv.issuedOn ?? '')).statusCode).toBe(201);
  });

  it('more than the balance or a future date is 400; a credit note is 422 CREDIT_NOTE; a manual refund reverses it', async () => {
    const too = await manual(randomUUID(), {
      method: 'cash',
      amount: { cents: '75312' },
      receivedOn: invoice.issuedOn,
    });
    const future = await manual(randomUUID(), {
      method: 'cash',
      amount: { cents: '100' },
      receivedOn: '2999-01-01',
    });
    expect([too.statusCode, future.statusCode]).toEqual([400, 400]);
    expect(future.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('receivedOn');
    const cn = await api.post<Invoice>(`/api/invoices/${invoice.id}/credit-notes`, {
      mode: 'full',
    });
    const res = await api.raw(
      'POST',
      `/api/invoices/${cn.id}/payments`,
      { method: 'cash', amount: { cents: '100' }, receivedOn: invoice.issuedOn },
      { 'idempotency-key': randomUUID() },
    );
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'CREDIT_NOTE']);
    const p = (await manual(randomUUID())).json<Payment>();
    const back = await api.post<Payment>(`/api/payments/${p.id}/refunds`, {
      amount: { cents: '50000' },
      reason: 'Typed twice',
    });
    expect([back.refunded.cents, back.refundedSurcharge.cents]).toEqual(['50000', '0']);
    const receipt = await api.raw('GET', `/api/payments/${p.id}/receipt.pdf`);
    expect([receipt.statusCode, receipt.headers['content-type']]).toEqual([200, 'application/pdf']);
    const audit = await db.prisma.auditLog.findMany({ where: { entityId: p.id } });
    expect(audit.map((a) => a.action).sort()).toEqual(['payment.record', 'payment.refund']);
  });
});
