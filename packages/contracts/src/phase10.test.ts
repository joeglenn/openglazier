import { describe, expect, it } from 'vitest';
import {
  CashFlowQuerySchema,
  CashFlowSchema,
  CustomerReportSchema,
  JobReportQuerySchema,
  JobReportSchema,
  QuoteReportSchema,
  SupplierReportSchema,
  SYNTHETIC_REPORTS,
  VisitReportSchema,
} from './index.js';

describe('reporting v1.1', () => {
  it('the expected answers parse as their own schemas', () => {
    expect(JobReportSchema.parse(SYNTHETIC_REPORTS.jobs)).toEqual(SYNTHETIC_REPORTS.jobs);
    expect(QuoteReportSchema.parse(SYNTHETIC_REPORTS.quotes)).toEqual(SYNTHETIC_REPORTS.quotes);
    expect(CashFlowSchema.parse(SYNTHETIC_REPORTS.cashFlow).weeks).toHaveLength(13);
    CustomerReportSchema.parse({
      customers: SYNTHETIC_REPORTS.customers,
      summary: { repeat: 1, oneOff: 1, prospects: 1 },
    });
    SupplierReportSchema.parse(SYNTHETIC_REPORTS.suppliers);
    VisitReportSchema.parse(SYNTHETIC_REPORTS.visits);
  });

  it('the hand-computed totals add up', () => {
    const { jobs, quotes, cashFlow } = SYNTHETIC_REPORTS;
    const sum = (xs: { cents: string }[]) => xs.reduce((s, x) => s + BigInt(x.cents), 0n);
    expect(sum(jobs.jobs.map((j) => j.invoiced))).toBe(BigInt(jobs.totals.invoiced.cents));
    expect(sum(quotes.months.map((m) => m.invoiced))).toBe(430000n); // = jobs' invoiced
    expect(sum(quotes.months.map((m) => m.received))).toBe(431500n);
    expect(BigInt(cashFlow.total.cents)).toBe(
      BigInt(cashFlow.overdue.cents) + sum(cashFlow.weeks.map((w) => w.total)),
    );
    for (const j of jobs.jobs) {
      const c = j.actual.cost;
      expect(sum([c.glass, c.hardware, c.labour, c.other])).toBe(BigInt(c.total.cents));
    }
  });

  it('refuses bad periods and options', () => {
    const bad = (q: object) =>
      JobReportQuerySchema.safeParse(q).error?.issues.map((i) => i.path.join('.'));
    expect(bad({ from: '2025-03-31', to: '2025-01-01' })).toEqual(['to']);
    expect(bad({ from: '2022-01-01', to: '2025-01-02' })).toEqual(['to']);
    expect(bad({ from: '2025-01-01', to: '2025-13-01' })).toEqual(['to']);
    expect(bad({ from: '2025-01-01', to: '2025-01-31', dateBy: 'sent' })).toEqual(['dateBy']);
    expect(CashFlowQuerySchema.safeParse({ weeks: '27' }).success).toBe(false);
    expect(CashFlowQuerySchema.parse({})).toEqual({ weeks: 13 });
  });
});
