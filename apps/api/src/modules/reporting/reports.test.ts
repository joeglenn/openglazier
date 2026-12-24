import {
  REPORT_FIXTURE_PERIOD as P,
  SYNTHETIC_REPORTS as X,
  type CashFlow,
  type CustomerReport,
  type JobReport,
  type QuoteReport,
  type SupplierReport,
  type VisitReport,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { ownerClient } from '../sales/sales.test-support.js';
import { seedReportFixture } from './fixture.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
// Local 2025-03-31 12:00 in Regina (UTC−6 all year): the fixture's "today".
const NOW = new Date('2025-03-31T18:00:00.000Z');
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  api = ownerClient(t, await completeSetup(t, { timezone: 'America/Regina' }));
  await seedReportFixture(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const period = `from=${P.from}&to=${P.to}`;
const errorPaths = async (url: string) => {
  const res = await api.raw('GET', url);
  return [res.statusCode, res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)];
};

describe('GET /reports/jobs', () => {
  it('gives the known numbers (exit criterion)', async () => {
    expect(await api.get<JobReport>(`/api/reports/jobs?${period}`)).toEqual(X.jobs);
  });

  it('status dates: installed and paid give J1 and J2, invoiced all three', async () => {
    const numbers = async (dateBy: string) =>
      (await api.get<JobReport>(`/api/reports/jobs?${period}&dateBy=${dateBy}`)).jobs.map(
        (j) => j.number,
      );
    expect(await numbers('installed')).toEqual(['SYN-J1', 'SYN-J2']);
    expect(await numbers('paid')).toEqual(['SYN-J1', 'SYN-J2']);
    expect(await numbers('invoiced')).toEqual(['SYN-J1', 'SYN-J2', 'SYN-J3']);
  });

  it('an acceptance at 23:30 local belongs to that local day (Review Focus 1)', async () => {
    const r = await api.get<JobReport>('/api/reports/jobs?from=2025-01-01&to=2025-01-10');
    expect(r.jobs.map((j) => [j.number, j.on])).toEqual([['SYN-J1', '2025-01-10']]);
  });

  it('400 names the field: a reversed period, an unknown dateBy (Review Focus 10)', async () => {
    expect(await errorPaths('/api/reports/jobs?from=2025-03-31&to=2025-01-01')).toEqual([
      400,
      ['to'],
    ]);
    expect(await errorPaths(`/api/reports/jobs?${period}&dateBy=sent`)).toEqual([400, ['dateBy']]);
  });
});

describe('GET /reports/quotes', () => {
  it('gives the known numbers (exit criterion)', async () => {
    expect(await api.get<QuoteReport>(`/api/reports/quotes?${period}`)).toEqual(X.quotes);
  });

  it('a quote sent at 23:30 local on Jan 31 is January’s, 11 days after its enquiry (Review Focus 1)', async () => {
    const r = await api.get<QuoteReport>(`/api/reports/quotes?${period}`);
    expect(r.quotes.find((q) => q.number === 'SYN-Q4')).toMatchObject({
      sentOn: '2025-01-31',
      enquiryToSentDays: 11,
    });
    expect(r.months[0]).toMatchObject({ month: '2025-01', quotesSent: 2 });
  });

  it('a one-month period has one month and the same win-rate rules', async () => {
    const r = await api.get<QuoteReport>('/api/reports/quotes?from=2025-02-01&to=2025-02-28');
    expect(r.months.map((m) => m.month)).toEqual(['2025-02']);
    expect([r.summary.sent, r.summary.won, r.summary.expired, r.summary.winRateBp]).toEqual([
      2,
      1,
      1,
      '5000',
    ]);
  });

  it('400 on a span over 1,096 days (Review Focus 10)', async () => {
    expect(await errorPaths('/api/reports/quotes?from=2020-01-01&to=2025-01-01')).toEqual([
      400,
      ['to'],
    ]);
  });
});

describe('GET /reports/cash-flow', () => {
  it('gives the known numbers as of 2025-03-31 (exit criterion)', async () => {
    expect(await api.get<CashFlow>('/api/reports/cash-flow?asOf=2025-03-31')).toEqual(X.cashFlow);
  });

  it('asOf defaults to the company today and weeks to 13', async () => {
    expect(await api.get<CashFlow>('/api/reports/cash-flow')).toEqual(X.cashFlow);
  });

  it('as of 2025-03-19 the refund has not happened: no overdue, J3 still owes its final 1,575.00', async () => {
    const r = await api.get<CashFlow>('/api/reports/cash-flow?asOf=2025-03-19&weeks=4');
    expect([r.overdue.cents, r.weeks.length, r.total.cents]).toEqual(['0', 4, '157500']);
  });

  it('400 on weeks outside 1–26 (Review Focus 10)', async () => {
    expect(await errorPaths('/api/reports/cash-flow?weeks=27')).toEqual([400, ['weeks']]);
  });
});

describe('GET /reports/customers', () => {
  it('gives the known rows (exit criterion)', async () => {
    const r = await api.get<CustomerReport>('/api/reports/customers');
    expect(r.customers.filter((c) => c.name.startsWith('SYNTHETIC '))).toEqual(X.customers);
  });
});

describe('GET /reports/suppliers', () => {
  it('gives the known rows; the 23:30 receipt is on time (exit criterion, Review Focus 1)', async () => {
    expect(await api.get<SupplierReport>(`/api/reports/suppliers?${period}`)).toEqual(X.suppliers);
  });
});

describe('GET /reports/visits', () => {
  it('gives the known numbers; the cancelled visit is absent (exit criterion)', async () => {
    expect(await api.get<VisitReport>(`/api/reports/visits?${period}`)).toEqual(X.visits);
  });

  it('400 on a malformed date names that field (Review Focus 10)', async () => {
    expect(await errorPaths('/api/reports/visits?from=2025-01-01&to=2025-13-01')).toEqual([
      400,
      ['to'],
    ]);
  });
});
