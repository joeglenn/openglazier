import { REPORT_FIXTURE_PERIOD, SYNTHETIC_REPORTS } from '@openglazier/contracts';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client.js';
import {
  cashFlowQuery,
  customerReportQuery,
  jobReportQuery,
  quoteReportQuery,
  supplierReportQuery,
  visitReportQuery,
} from '../features/reports/api.js';
import { resetMockDb, seededOwner } from './db.js';

const P = REPORT_FIXTURE_PERIOD;
const fetchQuery: QueryClient['query'] = (o) =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } }).query(o);
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof ApiError ? [e.status, e.errors.map((x) => x.path)] : e),
  );

describe('reporting mock serves the SYNTHETIC fixture and refuses what the api refuses', () => {
  it('every report for the fixture period equals SYNTHETIC_REPORTS', async () => {
    resetMockDb(seededOwner());
    expect(await fetchQuery(jobReportQuery({ ...P, dateBy: 'accepted' }))).toEqual(
      SYNTHETIC_REPORTS.jobs,
    );
    expect(await fetchQuery(quoteReportQuery(P))).toEqual(SYNTHETIC_REPORTS.quotes);
    expect(await fetchQuery(cashFlowQuery({ asOf: '2025-03-31' }))).toEqual(
      SYNTHETIC_REPORTS.cashFlow,
    );
    expect(await fetchQuery(supplierReportQuery(P))).toEqual(SYNTHETIC_REPORTS.suppliers);
    expect(await fetchQuery(visitReportQuery(P))).toEqual(SYNTHETIC_REPORTS.visits);
    expect(await fetchQuery(customerReportQuery)).toEqual({
      customers: SYNTHETIC_REPORTS.customers,
      summary: { repeat: 1, oneOff: 1, prospects: 1 },
    });
  });

  it('another period is an empty but valid report', async () => {
    resetMockDb(seededOwner());
    const other = { from: '2026-01-01', to: '2026-01-31' };
    const jobs = await fetchQuery(jobReportQuery({ ...other, dateBy: 'accepted' }));
    expect([jobs.jobs, jobs.totals.invoiced]).toEqual([[], { cents: '0' }]);
    const quotes = await fetchQuery(quoteReportQuery(other));
    expect([quotes.quotes, quotes.months, quotes.forecast.asOf]).toEqual([[], [], '2026-01-31']);
    const cash = await fetchQuery(cashFlowQuery({ asOf: '2026-01-07' }));
    expect([cash.weeks.length, cash.weeks[0]?.start, cash.total]).toEqual([
      13,
      '2026-01-05',
      { cents: '0' },
    ]);
  });

  it('a reversed period is 400 naming to; a bad dateBy and weeks 27 are 400 naming theirs', async () => {
    resetMockDb(seededOwner());
    expect(
      await refusal(fetchQuery(quoteReportQuery({ from: '2025-03-31', to: '2025-01-01' }))),
    ).toEqual([400, ['to']]);
    expect(
      await refusal(fetchQuery(jobReportQuery({ ...P, dateBy: 'shipped' as 'accepted' }))),
    ).toEqual([400, ['dateBy']]);
    expect(await refusal(fetchQuery(cashFlowQuery({ weeks: 27 })))).toEqual([400, ['weeks']]);
  });

  it('a signed-out request is 401', async () => {
    resetMockDb(seededOwner({ session: false }));
    expect(await refusal(fetchQuery(visitReportQuery(P)))).toEqual([401, []]);
  });
});
