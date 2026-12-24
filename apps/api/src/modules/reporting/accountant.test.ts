import type { AccountantExport, CardFunding, Invoice } from '@openglazier/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type DbTestApp,
} from '../../test-app.js';
import { acceptedJob, issue, issueNew, ownerClient } from '../billing/billing.test-support.js';
import { applyPayment } from '../billing/index.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
let now = new Date('2026-12-15T18:00:00Z');
const at = (iso: string) => {
  now = new Date(iso);
};
const c = (n: number) => ({ cents: String(n) });
const exportOf = (from: string, to: string) =>
  api.get<AccountantExport>(`/api/accountant-export?from=${from}&to=${to}`);
const card = (
  invoiceId: string,
  paymentRef: string,
  amount: bigint,
  surcharge: bigint,
  funding: CardFunding,
) =>
  db.prisma.$transaction((tx) =>
    applyPayment(tx, createRecordingJobQueue(), {
      paymentRef,
      invoiceId,
      amountCents: amount,
      surchargeCents: surcharge,
      funding,
      brand: 'visa',
      last4: '4242',
      receivedAt: now,
    }),
  );

/** SYNTHETIC: the ledger table in the Phase 11 plan, row by row. */
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => now });
  api = ownerClient(t, await completeSetup(t));
  // The clock jumps months: keep the one owner session alive (test only).
  await db.prisma.session.updateMany({ data: { expiresAt: new Date('2999-01-01T00:00:00Z') } });
  await db.prisma.companyProfile.updateMany({ data: { timezone: 'America/Regina' } }); // UTC−6 all year
  const gst = await db.prisma.taxCode.findFirstOrThrow({ where: { code: 'GST' } });
  const a = await acceptedJob(t, api, { name: 'SYNTHETIC Customer A', termsDays: 0 });
  const dep = (await issueNew(api, a.job.id, { kind: 'deposit', percentBp: 5000 })).invoice; // 1
  at('2027-01-10T18:00:00Z');
  await card(dep.id, 'pi_synthetic_1', 75311n, 1807n, 'credit'); // 2
  at('2027-02-01T18:00:00Z');
  const prog = (await issueNew(api, a.job.id, { kind: 'progress', percentBp: 3000 })).invoice; // 3
  at('2027-02-10T18:00:00Z');
  const b = await acceptedJob(t, api, { name: '=HYPERLINK("http://example.com")', termsDays: 0 });
  const bDep = (await issueNew(api, b.job.id, { kind: 'deposit', percentBp: 5000 })).invoice; // 4
  at('2027-02-12T18:00:00Z');
  await issue(
    api,
    await api.post<Invoice>(`/api/invoices/${bDep.id}/credit-notes`, { mode: 'full' }),
  ); // 5
  at('2027-03-10T18:00:00Z');
  const etr = await api.raw(
    'POST',
    `/api/invoices/${prog.id}/payments`,
    { method: 'etransfer', amount: c(45187), receivedOn: '2027-03-10', reference: '' },
    { 'idempotency-key': randomUUID() },
  );
  expect(etr.statusCode).toBe(201); // 6
  at('2027-03-25T18:00:00Z');
  const p1 = await db.prisma.payment.findUniqueOrThrow({
    where: { providerRef: 'pi_synthetic_1' },
  });
  // Refund row as the Stripe webhook writes it (prorated surcharge 720, Phase 9 Review Focus 8). 7
  await db.prisma.refund.create({
    data: {
      paymentId: p1.id,
      providerRef: 're_synthetic_1',
      amountCents: 30000n,
      surchargeCents: 720n,
      refundedAt: now,
      refundedOn: new Date('2027-03-25T00:00:00Z'),
      reason: 'SYNTHETIC',
    },
  });
  at('2027-04-01T05:30:00Z'); // 23:30 on March 31 in Regina
  const fin = (await issueNew(api, a.job.id, { kind: 'final' })).invoice; // 8
  at('2027-04-01T05:45:00Z');
  const cn = await api.post<Invoice>(`/api/invoices/${fin.id}/credit-notes`, {
    mode: 'lines',
    lines: [
      { description: 'SYNTHETIC goodwill', qty: 1, unitPrice: c(10000), taxCodeIds: [gst.id] },
    ],
  });
  await issue(api, cn); // 9
  at('2027-04-01T06:30:00Z'); // 00:30 on April 1 in Regina
  await card(fin.id, 'pi_synthetic_2', 19625n, 0n, 'debit'); // 10
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('accountant export (I13)', () => {
  it('Q1 2027 gives the hand-computed SYNTHETIC totals and every tie holds (Review Focus 1, 3, 4)', async () => {
    const e = await exportOf('2027-01-01', '2027-03-31');
    expect(e.invoices.rows.map((d) => [d.number, d.issuedOn])).toEqual([
      ['INV-000002', '2027-02-01'],
      ['INV-000003', '2027-02-10'],
      ['INV-000004', '2027-03-31'],
    ]);
    expect(e.invoices.totals).toEqual({ subtotal: c(143450), tax: c(7173), total: c(150623) });
    expect(e.creditNotes.rows.map((d) => [d.number, d.creditedNumber, d.total.cents])).toEqual([
      ['CN-000001', 'INV-000003', '-75311'],
      ['CN-000002', 'INV-000004', '-10500'],
    ]);
    expect(e.gst).toMatchObject({
      line101: c(62812),
      line103: c(7173),
      line107: c(4086),
      netTax: c(3087),
      quickMethodBase: c(64812),
      surcharges: c(1087),
    });
    expect(e.gst.codes.map((g) => [g.code, g.rateBp, g.net.tax.cents])).toEqual([
      ['GST', '500', '3087'],
    ]);
    expect(e.payments.totals).toEqual({ amount: c(90498), surcharge: c(1087), charged: c(91585) });
    expect(e.aging.rows.map((r) => [r.number, r.bucket, r.balance.cents])).toEqual([
      ['INV-000001', '91+', '30000'],
      ['INV-000004', 'current', '19625'],
    ]);
    expect(e.ties).toEqual({
      openingAr: c(75311),
      documents: c(64812),
      payments: c(90498),
      closingAr: c(49625),
      rollForward: true,
      documentTotals: true,
      taxLines: true,
      aging: true,
    });
  });

  it('the period edge is company time: 23:30 on March 31 is Q1, 00:30 on April 1 is Q2 (Review Focus 2)', async () => {
    const q2 = await exportOf('2027-04-01', '2027-06-30');
    expect([q2.invoices.rows, q2.creditNotes.rows]).toEqual([[], []]);
    expect(q2.payments.rows.map((p) => [p.on, p.invoiceNumber, p.amount.cents])).toEqual([
      ['2027-04-01', 'INV-000004', '19625'],
    ]);
    expect(q2.ties).toMatchObject({
      openingAr: c(49625),
      closingAr: c(30000),
      rollForward: true,
      aging: true,
    });
  });

  it('a void is reflected once: the original in its own period, the credit note in its own (Review Focus 1)', async () => {
    const dec = await exportOf('2026-12-01', '2026-12-31');
    expect([
      dec.invoices.rows.map((d) => d.number),
      dec.creditNotes.rows,
      dec.ties.closingAr,
      dec.ties.rollForward,
    ]).toEqual([['INV-000001'], [], c(75311), true]);
    const feb = await exportOf('2027-02-01', '2027-02-28');
    expect(feb.creditNotes.rows.map((d) => d.number)).toEqual(['CN-000001']);
    expect(feb.gst.netTax).toEqual(c(2152));
    const all = await exportOf('2026-01-01', '2027-12-31');
    expect(all.invoices.rows.filter((d) => d.number === 'INV-000003')).toHaveLength(1);
    expect(all.ties.rollForward).toBe(true);
  });

  it('CSV: attachment per file; formula cells defused; negative money stays a number (Review Focus 5)', async () => {
    const r = await api.raw(
      'GET',
      '/api/accountant-export/credit-notes.csv?from=2027-01-01&to=2027-03-31',
    );
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/csv/);
    expect(r.headers['content-disposition']).toBe(
      'attachment; filename="accountant-2027-01-01-2027-03-31-credit-notes.csv"',
    );
    expect(r.body).toContain("'=HYPERLINK");
    expect(r.body).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(r.body).toContain(',-753.11');
    expect(
      (await api.raw('GET', '/api/accountant-export/ledger.csv?from=2027-01-01&to=2027-03-31'))
        .statusCode,
    ).toBe(400);
  });

  it('PDF: every section, and it ties', async () => {
    const r = await api.raw('GET', '/api/accountant-export.pdf?from=2027-01-01&to=2027-03-31');
    expect([r.statusCode, r.headers['content-type']]).toEqual([200, 'application/pdf']);
    for (const h of [
      'GST/HST summary',
      'Ties to the ledger',
      'Credit notes',
      'Payments and refunds',
      'Receivables aging on',
    ])
      expect(r.body).toContain(h);
    expect(r.body).not.toContain('DOES NOT TIE');
  });

  it('400s; with no query, the previous quarter in company time (Review Focus 2)', async () => {
    for (const q of [
      '?from=2027-03-31&to=2027-01-01',
      '?from=2027-01-01',
      '?from=soon&to=2027-01-01',
    ]) {
      expect((await api.raw('GET', `/api/accountant-export${q}`)).statusCode).toBe(400);
    }
    at('2027-04-01T05:30:00Z'); // still March 31 in Regina
    expect(await api.get<AccountantExport>('/api/accountant-export')).toMatchObject({
      from: '2026-10-01',
      to: '2026-12-31',
    });
    at('2027-04-01T06:30:00Z');
    expect(await api.get<AccountantExport>('/api/accountant-export')).toMatchObject({
      from: '2027-01-01',
      to: '2027-03-31',
    });
  });
});
