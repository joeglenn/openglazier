import { jobStatus, type Aging, type CustomerDetail, type Invoice } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { todayIn } from '../../shared/today.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { jobProgress } from '../sales/index.js';
import { acceptedJob, first, issue, issueNew, ownerClient } from './billing.test-support.js';
import { createFakeGateway } from './infrastructure/fake-gateway.js';
import { ledgerDocuments, ledgerPayments, ledgerTaxLines, openBalances } from './index.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
const fake = createFakeGateway();
let today: string;
const ALL = ['2000-01-01', '2999-12-31'] as const;
const sum = (xs: readonly { cents: string }[]) => xs.reduce((s, x) => s + BigInt(x.cents), 0n);

/** SYNTHETIC ledger: deposit, progress, final, a $100.00 credit note on the final, a surcharged card payment, a cheque and a partial refund. */
const L = {} as { jobId: string; dep: Invoice; prog: Invoice; fin: Invoice; cn: Invoice };
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { gateway: fake });
  api = ownerClient(t, await completeSetup(t));
  today = todayIn('America/Edmonton', new Date());
  const { job } = await acceptedJob(t, api);
  L.jobId = job.id;
  const dep = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
  L.dep = dep.invoice;
  L.prog = (await issueNew(api, job.id, { kind: 'progress', percentBp: 3000 })).invoice;
  L.fin = (await issueNew(api, job.id, { kind: 'final' })).invoice;
  const cn = await api.post<Invoice>(`/api/invoices/${L.fin.id}/credit-notes`, {
    mode: 'lines',
    lines: [{ description: 'Goodwill', qty: 1, unitPrice: { cents: '10000' }, taxCodeIds: [] }],
  });
  L.cn = (await issue(api, cn)).invoice;
  // Card on the deposit: $753.11 + $18.07 surcharge, then $300.00 refunded (+ $7.20 surcharge).
  const s = await api.get<object>('/api/settings/billing');
  const notice = new Date(Date.parse(today) - 60 * 86_400_000).toISOString().slice(0, 10);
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
  const pay = await t.app.inject({
    method: 'POST',
    url: `/api/customer-invoices/${dep.token}/pay`,
    payload: {
      confirmationTokenId: 'ctoken_visacredit',
      amount: { cents: '75311' },
      surcharge: { cents: '1807' },
    },
    headers: { 'x-forwarded-for': '192.0.2.77' },
  });
  if (pay.statusCode !== 200) throw new Error(pay.body);
  const card = await db.prisma.payment.findFirstOrThrow({ where: { invoiceId: L.dep.id } });
  await api.post(`/api/payments/${card.id}/refunds`, { amount: { cents: '30000' } });
  // A cheque for the whole progress invoice.
  const cheque = await api.raw(
    'POST',
    `/api/invoices/${L.prog.id}/payments`,
    { method: 'cheque', amount: { cents: '45187' }, receivedOn: today, reference: '#7' },
    { 'idempotency-key': randomUUID() },
  );
  if (cheque.statusCode !== 201) throw new Error(cheque.body);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('ledger read model (Phase 11)', () => {
  it('ties: Σ document totals = Σ subtotals + Σ tax lines; each document’s tax rows sum to its tax', async () => {
    const docs = await ledgerDocuments(db.prisma, ...ALL);
    const tax = await ledgerTaxLines(db.prisma, ...ALL);
    expect(sum(docs.map((d) => d.total))).toBe(
      sum(docs.map((d) => d.subtotal)) + sum(tax.map((x) => x.tax)),
    );
    for (const d of docs) {
      expect([d.number, sum(tax.filter((x) => x.documentId === d.id).map((x) => x.tax))]).toEqual([
        d.number,
        BigInt(d.tax.cents),
      ]);
    }
  });

  it('a credit note in the period appears once, negative, with its credited number', async () => {
    const docs = await ledgerDocuments(db.prisma, today, today);
    const cns = docs.filter((d) => d.kind === 'credit');
    expect(cns.map((d) => [d.number, d.creditedNumber, d.total.cents])).toEqual([
      [L.cn.number, L.fin.number, '-10000'],
    ]);
    expect(await ledgerDocuments(db.prisma, '2000-01-01', '2000-12-31')).toEqual([]);
  });

  it('ties: Σ ledger payments − refunds per invoice = paid; surcharges sum separately and never enter tax rows', async () => {
    const rows = await ledgerPayments(db.prisma, ...ALL);
    const paid = await Promise.all(
      [L.dep, L.prog].map((i) => api.get<Invoice>(`/api/invoices/${i.id}`)),
    );
    for (const inv of paid) {
      expect(sum(rows.filter((r) => r.invoiceNumber === inv.number).map((r) => r.amount))).toBe(
        BigInt(inv.paid.cents),
      );
    }
    expect(rows.map((r) => [r.kind, r.amount.cents, r.surcharge.cents]).sort()).toEqual(
      [
        ['payment', '75311', '1807'],
        ['payment', '45187', '0'],
        ['refund', '-30000', '-720'],
      ].sort(),
    );
    const tax = await ledgerTaxLines(db.prisma, ...ALL);
    expect(tax.some((x) => /surcharge/i.test(x.name))).toBe(false);
  });

  it('ties: Σ open balances today = Σ (total − paid − credited) of the issued invoices', async () => {
    const open = await openBalances(db.prisma, today);
    const views = await api.get<Invoice[]>(`/api/jobs/${L.jobId}/invoices`);
    const expected = views
      .filter((i) => i.kind !== 'credit')
      .reduce((s, i) => s + BigInt(i.balance.cents), 0n);
    expect(
      open
        .filter((o) => views.some((v) => v.id === o.invoiceId))
        .reduce((s, o) => s.add(o.balance), Money.zero()).cents,
    ).toBe(expected);
    // $300.00 refunded on the deposit, the progress paid, the final $301.25 − $100.00 credited.
    expect(expected).toBe(30000n + 20125n);
  });

  it('openBalances as of a date before a payment ignores it', async () => {
    const later = await db.prisma.payment.create({
      data: {
        invoiceId: L.fin.id,
        provider: 'manual',
        method: 'cash',
        amountCents: 125n,
        receivedAt: new Date('2999-01-15T18:00:00Z'),
        receivedOn: new Date('2999-01-15T00:00:00Z'),
      },
    });
    const at = async (d: string) =>
      (await openBalances(db.prisma, d)).find((o) => o.invoiceId === L.fin.id)?.balance.cents;
    expect([await at(today), await at('2999-02-01')]).toEqual([20125n, 20000n]);
    expect(later.id).toBeTruthy();
  });

  it('the job shows INVOICED, then PAID once the final is paid, and never INVOICE_OVERDUE', async () => {
    const status = async () => {
      const p = (await jobProgress(db.prisma, [L.jobId])).get(L.jobId);
      if (p === undefined) throw new Error('no progress');
      return [jobStatus(p).status, p.invoiceOverdueSince];
    };
    const before = await status();
    for (const inv of [L.dep, L.fin]) {
      const v = await api.get<Invoice>(`/api/invoices/${inv.id}`);
      if (BigInt(v.balance.cents) > 0n) {
        const r = await api.raw(
          'POST',
          `/api/invoices/${inv.id}/payments`,
          { method: 'etransfer', amount: v.balance, receivedOn: today },
          { 'idempotency-key': randomUUID() },
        );
        expect(r.statusCode).toBe(201);
      }
    }
    expect([before, await status()]).toEqual([
      ['INVOICED', null],
      ['PAID', null],
    ]);
  });

  it('aging as of 2027-03-31 puts five invoices in current, 1-30, 31-60, 61-90 and 91+; the customer page shows the open balance', async () => {
    const { job, customerId } = await acceptedJob(t, api, { creditLimitCents: 100000n });
    const dues = ['2027-03-31', '2027-03-01', '2027-02-28', '2026-12-31', '2026-12-30'];
    for (const dueOn of dues) {
      const d = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, {
        kind: 'progress',
        percentBp: 1000,
      });
      const line = first(d.lines);
      const up = await api.put<Invoice>(`/api/invoices/${d.id}`, {
        version: d.version,
        dueOn,
        presentation: d.presentation,
        terms: '',
        notes: '',
        lines: [
          {
            description: line.description,
            qty: 1,
            unitPrice: line.unitPrice,
            taxCodeIds: line.taxCodeIds,
          },
        ],
      });
      await issue(api, up);
    }
    const a = await api.get<Aging>('/api/aging?asOf=2027-03-31');
    const mine = a.customers.find((c) => c.customerId === customerId);
    expect(mine?.buckets).toEqual({
      current: { cents: '15062' },
      '1-30': { cents: '15062' },
      '31-60': { cents: '15062' },
      '61-90': { cents: '15062' },
      '91+': { cents: '15062' },
    });
    expect([mine?.total.cents, mine?.creditLimit?.cents]).toEqual(['75310', '100000']);
    expect(sum(Object.values(a.totals))).toBe(sum(a.customers.map((c) => c.total)));
    expect((await api.raw('GET', '/api/aging?asOf=soon')).statusCode).toBe(400);
    expect((await api.get<Aging>('/api/aging')).asOf).toBe(today);
    const c = await api.get<
      CustomerDetail & { openBalance: { cents: string }; creditLimitExceeded: boolean }
    >(`/api/customers/${customerId}`);
    expect([c.openBalance.cents, c.creditLimitExceeded]).toEqual(['75310', false]);
  });
});
