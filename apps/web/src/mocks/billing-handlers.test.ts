import { describe, expect, it } from 'vitest';
import { billingApi, invoicePortalApi } from '../features/billing/api.js';
import { messagesApi } from '../features/messages/api.js';
import { acceptedJob, companyToday, integrations, surchargeOn } from '../test/billing.js';
import { addDays, BILLING_DEFAULTS } from '@openglazier/contracts';
import { apiFetch } from '../api/client.js';

const rejected = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => e,
  );

describe('billing and comms mocks refuse what the api refuses', () => {
  it('mock deposit 50% is $753.11, a surcharge preview on ctoken_mockcredit is $18.07, and PUT on an issued invoice is 409', async () => {
    const { job } = await acceptedJob();
    surchargeOn();
    const draft = await billingApi.create(job.id, { kind: 'deposit', percentBp: 5000 });
    expect([draft.status, draft.totals.subtotal.cents, draft.totals.total.cents]).toEqual([
      'DRAFT',
      '71725',
      '75311',
    ]);
    expect(draft.lines[0]?.description).toBe('Deposit 50% of Quote Q-000001 Option A');
    const { invoice, portalUrl } = await billingApi.issue(draft.id, draft.version, false);
    expect([invoice.number, invoice.status, invoice.balance.cents]).toEqual([
      'INV-000001',
      'OPEN',
      '75311',
    ]);
    const token = new URL(portalUrl).pathname.slice('/i/'.length);
    const amount = { cents: '75311' };
    const credit = await invoicePortalApi.preview(token, {
      confirmationTokenId: 'ctoken_mockcredit',
      amount,
    });
    expect([credit.surcharge.cents, credit.total.cents, credit.reason]).toEqual([
      '1807',
      '77118',
      'APPLIED',
    ]);
    for (const [ctoken, reason] of [
      ['ctoken_mockdebit', 'NOT_CREDIT'],
      ['ctoken_mockqc', 'QUEBEC'],
    ] as const) {
      const p = await invoicePortalApi.preview(token, { confirmationTokenId: ctoken, amount });
      expect([p.surcharge.cents, p.reason]).toEqual(['0', reason]);
    }
    // Review Focus 4: a stale tab's edit and a stale-tab delete after issue.
    expect(
      await rejected(billingApi.update(draft.id, { ...draft, version: draft.version })),
    ).toMatchObject({
      status: 409,
      code: 'INVOICE_ISSUED',
    });
    expect(await rejected(billingApi.remove(draft.id, invoice.version))).toMatchObject({
      status: 409,
      code: 'INVOICE_ISSUED',
    });
    // Review Focus 3: a page that showed no surcharge is refused and nothing is charged.
    expect(
      await rejected(
        invoicePortalApi.pay(token, {
          confirmationTokenId: 'ctoken_mockcredit',
          amount,
          surcharge: { cents: '0' },
        }),
      ),
    ).toMatchObject({ status: 409, code: 'SURCHARGE_CHANGED' });
    expect((await billingApi.get(invoice.id)).paid.cents).toBe('0');
    expect(
      await rejected(
        invoicePortalApi.preview(token, {
          confirmationTokenId: 'ctoken_mockcredit',
          amount: { cents: '75312' },
        }),
      ),
    ).toMatchObject({ status: 400, errors: [{ path: 'amount' }] });
  });

  it('mock: a deposit with a negative price, a payment without a key, a refund over the payment and rateBp 250 are refused', async () => {
    const { job } = await acceptedJob();
    const draft = await billingApi.create(job.id, { kind: 'deposit', percentBp: 5000 });
    const line = draft.lines[0];
    if (!line) throw new Error('a deposit has a line');
    expect(
      await rejected(
        billingApi.update(draft.id, {
          ...draft,
          lines: [{ ...line, unitPrice: { cents: '-100' } }],
        }),
      ),
    ).toMatchObject({ status: 400, errors: [{ path: 'lines.0.unitPrice' }] });
    const { invoice } = await billingApi.issue(draft.id, draft.version, false);
    const body = {
      method: 'cash',
      amount: { cents: '30000' },
      receivedOn: companyToday(),
    } as const;
    expect(
      await rejected(apiFetch(`/invoices/${invoice.id}/payments`, { method: 'POST', body })),
    ).toMatchObject({ status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED' });
    expect(
      await rejected(
        billingApi.recordPayment(
          invoice.id,
          { ...body, receivedOn: addDays(invoice.issuedOn ?? '', -1) },
          crypto.randomUUID(),
        ),
      ),
    ).toMatchObject({ status: 400, errors: [{ path: 'receivedOn' }] });
    const key = crypto.randomUUID();
    const paid = await billingApi.recordPayment(invoice.id, body, key);
    // The same dialog submitted twice is one payment.
    expect((await billingApi.recordPayment(invoice.id, body, key)).id).toBe(paid.id);
    expect(await billingApi.get(invoice.id)).toMatchObject({
      status: 'PARTIAL',
      balance: { cents: '45311' },
    });
    expect(
      await rejected(billingApi.refund(paid.id, { amount: { cents: '30001' } })),
    ).toMatchObject({ status: 422, code: 'REFUND_EXCEEDS_PAYMENT' });
    const bad = { ...BILLING_DEFAULTS, surcharge: { ...BILLING_DEFAULTS.surcharge, rateBp: 250 } };
    expect(await rejected(billingApi.saveSettings(bad))).toMatchObject({
      status: 400,
      errors: [{ path: 'surcharge.rateBp' }],
    });
    const noNotice = {
      ...BILLING_DEFAULTS,
      surcharge: { ...BILLING_DEFAULTS.surcharge, enabled: true },
    };
    expect(await rejected(billingApi.saveSettings(noNotice))).toMatchObject({
      status: 400,
      errors: [{ path: 'surcharge.enabled' }],
    });
  });

  it('mock: Void credits the full total once; the final ties the job to the quote', async () => {
    const { job } = await acceptedJob();
    const dep = await billingApi.create(job.id, { kind: 'deposit', percentBp: 5000 });
    await billingApi.issue(dep.id, dep.version, false);
    const prog = await billingApi.create(job.id, { kind: 'progress', percentBp: 3000 });
    const { invoice: p } = await billingApi.issue(prog.id, prog.version, false);
    const fin = await billingApi.create(job.id, { kind: 'final' });
    expect(fin.totals.total.cents).toBe('30125'); // 150623 − 75311 − 45187
    const cn = await billingApi.creditNote(p.id, { mode: 'full' });
    const { invoice: issued } = await billingApi.issue(cn.id, cn.version, false);
    expect([issued.number, issued.totals.total.cents]).toEqual(['CN-000001', '-45187']);
    expect((await billingApi.get(p.id)).status).toBe('CREDITED');
    expect(await rejected(billingApi.creditNote(p.id, { mode: 'full' }))).toMatchObject({
      status: 422,
      code: 'CREDIT_EXCEEDS_INVOICE',
    });
  });

  it('mock comms: {{ secret }} is 400 body, SMS needs configuration, email needs a subject', async () => {
    const { job } = await acceptedJob();
    expect(
      await rejected(
        messagesApi.saveTemplate('email', 'invoice.issued', {
          subject: 'Hi',
          body: 'x {{ secret }}',
        }),
      ),
    ).toMatchObject({ status: 400, errors: [{ path: 'body' }] });
    expect(
      await rejected(messagesApi.send(job.id, { channel: 'sms', subject: null, body: 'Hi' })),
    ).toMatchObject({ status: 422, code: 'SMS_NOT_CONFIGURED' });
    expect(
      await rejected(messagesApi.send(job.id, { channel: 'email', subject: '', body: 'Hi' })),
    ).toMatchObject({ status: 400, errors: [{ path: 'subject' }] });
    integrations({ sms: true });
    expect(
      (await messagesApi.send(job.id, { channel: 'sms', subject: null, body: 'Hi' })).status,
    ).toBe('queued');
  });
});
