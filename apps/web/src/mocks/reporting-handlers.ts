import {
  CashFlowQuerySchema,
  JobReportQuerySchema,
  REPORT_FIXTURE_PERIOD,
  ReportPeriodSchema,
  SYNTHETIC_REPORTS,
  addDays,
  zonedParts,
  type CashFlow,
  type JobReport,
  type QuoteReport,
  type ReportPeriod,
  type SupplierReport,
  type VisitReport,
} from '@openglazier/contracts';
import { weekStart } from '@openglazier/pricing';
import { http, HttpResponse, type HttpHandler, type JsonBodyType } from 'msw';
import { z } from 'zod';
import { guard } from './catalog-handlers.js';
import { loadDb } from './db.js';
import { parseQuery } from './schedule-handlers.js';

/**
 * Mock-only: answers the SYNTHETIC fixture for its period and empty reports for any other.
 * Queries go through the contract's own zod schemas, so a bad period is the api's 400.
 * shortcut: every `dateBy` gets the fixture's `accepted` answer; filter it if a spec needs the others.
 */

const zero = { cents: '0' };
const isFixture = (p: ReportPeriod) =>
  p.from === REPORT_FIXTURE_PERIOD.from && p.to === REPORT_FIXTURE_PERIOD.to;

const emptyJobs: JobReport = {
  jobs: [],
  byType: [],
  byCustomer: [],
  bySource: [],
  totals: {
    key: 'total',
    label: 'Total',
    jobs: 0,
    marginJobs: 0,
    quotedSell: zero,
    quotedCost: zero,
    quotedMarginBp: null,
    invoiced: zero,
    actualCost: zero,
    actualMarginBp: null,
    quotedMinutes: 0,
    actualMinutes: 0,
  },
};
const emptyQuotes = (asOf: string): QuoteReport => ({
  quotes: [],
  summary: {
    key: 'total',
    label: 'Total',
    sent: 0,
    won: 0,
    lost: 0,
    expired: 0,
    cancelled: 0,
    open: 0,
    wonValue: zero,
    lostValue: zero,
    openValue: zero,
    winRateBp: null,
    medianEnquiryToSentDays: null,
    medianSentToAcceptedDays: null,
  },
  byType: [],
  bySource: [],
  months: [],
  forecast: {
    asOf,
    backlog: zero,
    openPipeline: zero,
    winRateBp: null,
    weightedPipeline: zero,
    total: zero,
  },
});
const emptyCashFlow = (asOf: string, weeks: number): CashFlow => ({
  asOf,
  overdue: zero,
  weeks: Array.from({ length: weeks }, (_, i) => ({
    start: addDays(weekStart(asOf), 7 * i),
    invoices: zero,
    accepted: zero,
    total: zero,
  })),
  later: zero,
  unscheduled: zero,
  total: zero,
  items: [],
});
const emptySuppliers: SupplierReport = { suppliers: [] };
const emptyVisits: VisitReport = {
  visits: [],
  totals: {
    visits: 0,
    bookedMinutes: 0,
    loggedMinutes: 0,
    varianceMinutes: 0,
    reschedules: 0,
    rescheduledVisits: 0,
  },
};

const customers = SYNTHETIC_REPORTS.customers;
const customerReport = {
  customers,
  summary: {
    repeat: customers.filter((c) => c.kind === 'repeat').length,
    oneOff: customers.filter((c) => c.kind === 'one-off').length,
    prospects: customers.filter((c) => c.kind === 'prospect').length,
  },
};

/** A GET report route: signed in, query valid, then the answer. */
const report =
  <S extends z.ZodType>(schema: S, answer: (q: z.output<S>) => JsonBodyType) =>
  ({ request }: { request: Request }) => {
    const refused = guard(request);
    if (refused) return refused;
    const q = parseQuery(request, schema);
    return q.ok ? HttpResponse.json(answer(q.data)) : q.res;
  };

const period = (fixture: JsonBodyType, empty: JsonBodyType) =>
  report(ReportPeriodSchema, (q) => (isFixture(q) ? fixture : empty));

export const reportingHandlers: HttpHandler[] = [
  http.get(
    '/api/reports/jobs',
    report(JobReportQuerySchema, (q) => (isFixture(q) ? SYNTHETIC_REPORTS.jobs : emptyJobs)),
  ),
  http.get(
    '/api/reports/quotes',
    report(ReportPeriodSchema, (q) =>
      isFixture(q) ? SYNTHETIC_REPORTS.quotes : emptyQuotes(q.to),
    ),
  ),
  http.get(
    '/api/reports/cash-flow',
    report(CashFlowQuerySchema, ({ asOf, weeks }) =>
      (asOf ?? SYNTHETIC_REPORTS.cashFlow.asOf) === SYNTHETIC_REPORTS.cashFlow.asOf && weeks === 13
        ? SYNTHETIC_REPORTS.cashFlow
        : emptyCashFlow(asOf ?? zonedParts(new Date(), loadDb().company.timezone).date, weeks),
    ),
  ),
  http.get(
    '/api/reports/customers',
    report(z.object({}), () => customerReport),
  ),
  http.get('/api/reports/suppliers', period(SYNTHETIC_REPORTS.suppliers, emptySuppliers)),
  http.get('/api/reports/visits', period(SYNTHETIC_REPORTS.visits, emptyVisits)),
];
