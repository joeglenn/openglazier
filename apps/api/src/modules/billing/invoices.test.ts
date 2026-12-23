import {
  BILLING_DEFAULTS,
  zonedToUtc,
  type BillingSettings,
  type Invoice,
  type InvoiceSnapshot,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  OWNER,
  authOf,
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type DbTestApp,
} from '../../test-app.js';
import {
  acceptedJob,
  codeOf,
  first,
  issue,
  issueNew,
  ownerClient,
} from './billing.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
const jobs = createRecordingJobQueue();
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { jobs });
  api = ownerClient(t, await completeSetup(t));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const totals = (i: Invoice) => [
  i.totals.subtotal.cents,
  i.totals.taxes[0]?.amount.cents,
  i.totals.total.cents,
];

describe('invoices', () => {
  it('deposit 50% from the accepted Option A is a draft of $717.25 + $35.86 = $753.11', async () => {
    const { job, quote } = await acceptedJob(t, api);
    const d = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, {
      kind: 'deposit',
      percentBp: 5000,
    });
    expect([d.status, d.number, d.kind, d.quoteNumber]).toEqual([
      'DRAFT',
      null,
      'deposit',
      quote.number,
    ]);
    expect(totals(d)).toEqual(['71725', '3586', '75311']);
    expect(first(d.lines).description).toBe(`Deposit 50% of Quote ${quote.number} Option A`);
    expect(d.balance.cents).toBe('75311');
    expect((await api.get<Invoice[]>(`/api/jobs/${job.id}/invoices`)).map((i) => i.id)).toEqual([
      d.id,
    ]);
  });

  it('no accepted quote → deposit is 422 NO_ACCEPTED_QUOTE; final is an empty draft', async () => {
    const c = await db.prisma.customer.create({ data: { name: 'No Quote', type: 'residential' } });
    const job = await api.post<{ id: string }>('/api/jobs', { customerId: c.id, title: 'Bare' });
    const res = await api.raw('POST', `/api/jobs/${job.id}/invoices`, {
      kind: 'deposit',
      percentBp: 5000,
    });
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'NO_ACCEPTED_QUOTE']);
    const f = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, { kind: 'final' });
    expect([f.lines, f.totals.total.cents]).toEqual([[], '0']);
    const empty = await api.raw('POST', `/api/invoices/${f.id}/issue`, { version: f.version });
    expect([empty.statusCode, codeOf(empty)]).toEqual([422, 'EMPTY_INVOICE']);
    const missing = await api.raw('POST', `/api/jobs/${c.id}/invoices`, { kind: 'final' });
    expect(missing.statusCode).toBe(404);
  });

  it('issue numbers INV-, freezes the snapshot and tax rows, and a stale-tab PUT is 409 INVOICE_ISSUED (Review Focus 4)', async () => {
    const { job } = await acceptedJob(t, api);
    const d = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, {
      kind: 'deposit',
      percentBp: 5000,
    });
    const { invoice, token } = await issue(api, d);
    expect(invoice.number).toMatch(/^INV-\d{6}$/);
    expect([invoice.status, invoice.version > d.version]).toEqual(['OPEN', true]);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = await db.prisma.invoice.findUniqueOrThrow({
      where: { id: d.id },
      include: { taxLines: true },
    });
    expect([row.totalCents, row.taxCents, row.taxLines.map((x) => x.taxCents)]).toEqual([
      75311n,
      3586n,
      [3586n],
    ]);
    expect((row.snapshot as InvoiceSnapshot).customer.name).toBe('Smith & Sons <Ltd>');
    const put = await api.raw('PUT', `/api/invoices/${d.id}`, {
      version: d.version,
      dueOn: null,
      presentation: d.presentation,
      terms: 'x',
      notes: '',
      lines: [],
    });
    expect([put.statusCode, codeOf(put)]).toEqual([409, 'INVOICE_ISSUED']);
    const fresh = await api.raw('PUT', `/api/invoices/${d.id}`, {
      version: invoice.version,
      dueOn: null,
      presentation: d.presentation,
      terms: 'x',
      notes: '',
      lines: [],
    });
    expect([fresh.statusCode, codeOf(fresh)]).toEqual([409, 'INVOICE_ISSUED']);
    const again = await api.raw('POST', `/api/invoices/${d.id}/issue`, {
      version: invoice.version,
    });
    expect([again.statusCode, codeOf(again)]).toEqual([409, 'INVOICE_ISSUED']);
    const del = await api.raw('DELETE', `/api/invoices/${d.id}?version=${String(invoice.version)}`);
    expect([del.statusCode, codeOf(del)]).toEqual([409, 'INVOICE_ISSUED']);
    const audit = await db.prisma.auditLog.findMany({ where: { entityId: d.id } });
    expect(audit.map((a) => a.action)).toEqual(['invoice.issue']);
    const diary = await db.prisma.diaryEntry.findMany({ where: { jobId: job.id } });
    expect(diary.map((x) => x.body)).toContain(
      `Invoice ${invoice.number ?? ''} issued: $753.11, due on receipt`,
    );
  });

  it('a draft edit: negative price on a deposit is 400 lines.0.unitPrice; a stale version is 409 CONFLICT; delete works', async () => {
    const { job } = await acceptedJob(t, api);
    const d = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, {
      kind: 'deposit',
      percentBp: 5000,
    });
    const body = (version: number, cents: string) => ({
      version,
      dueOn: '2027-05-01',
      presentation: d.presentation,
      terms: 'Net',
      notes: 'Thanks',
      lines: [
        {
          description: 'Deposit',
          qty: 1,
          unitPrice: { cents },
          taxCodeIds: first(d.lines).taxCodeIds,
        },
      ],
    });
    const neg = await api.raw('PUT', `/api/invoices/${d.id}`, body(d.version, '-100'));
    expect(neg.statusCode).toBe(400);
    expect(neg.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      'lines.0.unitPrice',
    ]);
    const up = await api.put<Invoice>(`/api/invoices/${d.id}`, body(d.version, '50000'));
    expect([up.totals.total.cents, up.dueOn, up.notes]).toEqual(['52500', '2027-05-01', 'Thanks']);
    const stale = await api.raw('PUT', `/api/invoices/${d.id}`, body(d.version, '50000'));
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    const del = await api.raw('DELETE', `/api/invoices/${d.id}?version=${String(up.version)}`);
    expect(del.statusCode).toBe(204);
    expect(await db.prisma.invoice.count({ where: { id: d.id } })).toBe(0);
  });

  it('issue dates: issued on local 2027-03-01, net 30 → due 2027-03-31, overdue_at = local 2027-04-01 00:00 (Review Focus 9)', async () => {
    const tz = 'America/Regina';
    await db.prisma.companyProfile.updateMany({ data: { timezone: tz } });
    const fixed = await buildDbTestApp(db, {
      jobs,
      clock: () => zonedToUtc('2027-03-01', '23:30', tz),
    });
    try {
      const fixedApi = ownerClient(fixed, await logIn(fixed));
      const { job } = await acceptedJob(fixed, fixedApi, { termsDays: 30 });
      const { invoice } = await issueNew(fixedApi, job.id, { kind: 'deposit', percentBp: 5000 });
      expect([invoice.issuedOn, invoice.dueOn, invoice.overdue]).toEqual([
        '2027-03-01',
        '2027-03-31',
        false,
      ]);
      const row = await db.prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      expect(row.overdueAt).toEqual(zonedToUtc('2027-04-01', '00:00', tz));
      expect((row.snapshot as InvoiceSnapshot).termsDays).toBe(30);
    } finally {
      await fixed.close();
      await db.prisma.companyProfile.updateMany({ data: { timezone: 'America/Edmonton' } });
    }
  });

  it('the final after a deposit and a progress invoice ties to the quote: $301.25, three totals $1,506.23', async () => {
    const { job } = await acceptedJob(t, api);
    const dep = (await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 })).invoice;
    const prog = (await issueNew(api, job.id, { kind: 'progress', percentBp: 3000 })).invoice;
    expect(totals(prog)).toEqual(['43035', '2152', '45187']);
    const fin = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, { kind: 'final' });
    expect(fin.lines.map((l) => [l.description, l.amount.cents, l.sourceInvoiceId])).toEqual([
      ['Mirror', '123450', null],
      ['Install, per hour', '20000', null],
      [`Less ${dep.number ?? ''} deposit`, '-71725', dep.id],
      [`Less ${prog.number ?? ''} progress`, '-43035', prog.id],
    ]);
    expect(totals(fin)).toEqual(['28690', '1435', '30125']);
    const { invoice } = await issue(api, fin);
    const snap = (await db.prisma.invoice.findUniqueOrThrow({ where: { id: fin.id } }))
      .snapshot as InvoiceSnapshot;
    expect(snap.totalInvoicedOnJob?.cents).toBe('150623');
    expect(invoice.kind).toBe('final');
  });

  it('credit note: full mode credits the remaining total (CN-, −$753.11); a second full credit is 422 CREDIT_EXCEEDS_INVOICE', async () => {
    const { job } = await acceptedJob(t, api);
    const { invoice } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    const draft = await api.post<Invoice>(`/api/invoices/${invoice.id}/credit-notes`, {
      mode: 'full',
    });
    expect([draft.kind, draft.creditedInvoiceId, draft.totals.total.cents]).toEqual([
      'credit',
      invoice.id,
      '-75311',
    ]);
    const second = await api.post<Invoice>(`/api/invoices/${invoice.id}/credit-notes`, {
      mode: 'full',
    });
    const cn = (await issue(api, draft)).invoice;
    expect([cn.number?.startsWith('CN-'), cn.status, cn.dueOn]).toEqual([true, 'ISSUED', null]);
    const res = await api.raw('POST', `/api/invoices/${second.id}/issue`, {
      version: second.version,
    });
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'CREDIT_EXCEEDS_INVOICE']);
    const third = await api.raw('POST', `/api/invoices/${invoice.id}/credit-notes`, {
      mode: 'full',
    });
    expect([third.statusCode, codeOf(third)]).toEqual([422, 'CREDIT_EXCEEDS_INVOICE']);
    const credited = await api.get<Invoice>(`/api/invoices/${invoice.id}`);
    expect([credited.status, credited.credited.cents, credited.balance.cents]).toEqual([
      'CREDITED',
      '75311',
      '0',
    ]);
    const lines = await api
      .post<Invoice>(`/api/invoices/${cn.id}/credit-notes`, { mode: 'full' })
      .catch((e: unknown) => e);
    expect(String(lines)).toContain('404');
  });

  it('credit note by lines: positive inputs are stored negative; a draft invoice is 422 NOT_ISSUED', async () => {
    const { job } = await acceptedJob(t, api);
    const d = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, {
      kind: 'deposit',
      percentBp: 5000,
    });
    const body = {
      mode: 'lines',
      lines: [
        {
          description: 'Scratch',
          qty: 1,
          unitPrice: { cents: '1235' },
          taxCodeIds: first(d.lines).taxCodeIds,
        },
      ],
    };
    const early = await api.raw('POST', `/api/invoices/${d.id}/credit-notes`, body);
    expect([early.statusCode, codeOf(early)]).toEqual([422, 'NOT_ISSUED']);
    const { invoice } = await issue(api, d);
    const cn = await api.post<Invoice>(`/api/invoices/${invoice.id}/credit-notes`, body);
    expect(totals(cn)).toEqual(['-1235', '-62', '-1297']);
  });

  it('credit limit $500.00 with $753.11 open → CREDIT_LIMIT_EXCEEDED warning, still issued', async () => {
    const { job } = await acceptedJob(t, api, { creditLimitCents: 50000n });
    const { invoice } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 });
    expect([invoice.status, invoice.warnings]).toEqual([
      'OPEN',
      ['CREDIT_LIMIT_EXCEEDED', 'GST_NUMBER_MISSING'],
    ]);
  });

  it('issue with email: true queues one email.send invoice.issued; list filters by kind and status', async () => {
    const { job } = await acceptedJob(t, api);
    const before = jobs.sent.length;
    const { invoice } = await issueNew(api, job.id, { kind: 'deposit', percentBp: 5000 }, true);
    expect(jobs.sent.slice(before)).toEqual([
      {
        queue: 'email.send',
        data: { template: 'invoice.issued', invoiceId: invoice.id },
        opts: {},
      },
    ]);
    const open = await api.get<Invoice[]>(
      `/api/invoices?status=OPEN&kind=deposit&customerId=${invoice.customerId}`,
    );
    expect(open.map((i) => i.id)).toEqual([invoice.id]);
    expect(await api.get<Invoice[]>('/api/invoices?overdue=true')).toEqual([]);
    const bad = await api.raw('GET', '/api/invoices?status=LATE');
    expect(bad.statusCode).toBe(400);
  });

  it('the PDF contains the customer name, the number and $753.11; a draft PDF has the watermark; the link is 422 until issued', async () => {
    const { job } = await acceptedJob(t, api);
    const d = await api.post<Invoice>(`/api/jobs/${job.id}/invoices`, {
      kind: 'deposit',
      percentBp: 5000,
    });
    const draftPdf = await api.raw('GET', `/api/invoices/${d.id}/pdf`);
    expect([draftPdf.statusCode, draftPdf.headers['content-type']]).toEqual([
      200,
      'application/pdf',
    ]);
    expect(draftPdf.body).toContain('DRAFT');
    const link = await api.raw('POST', `/api/invoices/${d.id}/link`, {});
    expect([link.statusCode, codeOf(link)]).toEqual([422, 'NOT_ISSUED']);
    const { invoice } = await issue(api, d);
    const pdf = await api.raw('GET', `/api/invoices/${d.id}/pdf`);
    expect(pdf.body).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(pdf.body).toContain(invoice.number ?? 'x');
    expect(pdf.body).toContain('$753.11');
    expect(pdf.body).not.toContain('DRAFT');
    expect(pdf.headers['content-disposition']).toBe(
      `inline; filename="${invoice.number ?? ''}.pdf"`,
    );
    const fresh = await api.post<{ url: string }>(`/api/invoices/${d.id}/link`, {});
    expect(fresh.url).toMatch(/\/i\/[A-Za-z0-9_-]{43}$/);
  });

  it('PUT /settings/billing refuses rateBp 300 and enabling without the notice date; saves and audits a valid one', async () => {
    expect(await api.get<BillingSettings>('/api/settings/billing')).toEqual(BILLING_DEFAULTS);
    const put = (surcharge: object) =>
      api.raw('PUT', '/api/settings/billing', {
        ...BILLING_DEFAULTS,
        surcharge: { ...BILLING_DEFAULTS.surcharge, ...surcharge },
      });
    const paths = async (surcharge: object) =>
      (await put(surcharge)).json<{ errors: { path: string }[] }>().errors.map((e) => e.path);
    expect(await paths({ rateBp: 300 })).toEqual(['surcharge.rateBp']);
    expect(await paths({ enabled: true })).toEqual(['surcharge.enabled']);
    const on = {
      enabled: true,
      noticeGivenOn: '2027-01-01',
      attestNotified: true,
      attestNotQuebec: true,
    };
    expect((await put(on)).json<BillingSettings>().surcharge).toEqual({
      ...BILLING_DEFAULTS.surcharge,
      ...on,
    });
    expect(await db.prisma.auditLog.count({ where: { action: 'settings.billing.update' } })).toBe(
      1,
    );
    await put({});
  });
});

/** The fixed-clock app shares the database, whose setup is already done: log in instead. */
async function logIn(app: DbTestApp) {
  const res = await app.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: OWNER,
  });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  return authOf(res);
}
