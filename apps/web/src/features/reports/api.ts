import {
  CashFlowSchema,
  CustomerReportSchema,
  JobReportSchema,
  QuoteReportSchema,
  SupplierReportSchema,
  VisitReportSchema,
  type CashFlow,
  type CashFlowQuery,
  type CustomerReport,
  type JobReport,
  type JobReportQuery,
  type QuoteReport,
  type ReportPeriod,
  type SupplierReport,
  type VisitReport,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/reporting.md v1.1: the six reports, keyed ['reports', name, query]. */
const qs = (q: object) =>
  new URLSearchParams(
    Object.entries(q).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])),
  ).toString();

const report =
  <Q extends object, T>(name: string, schema: z.ZodType<T>) =>
  (q: Q) =>
    queryOptions({
      queryKey: ['reports', name, q],
      queryFn: () => apiFetch(`/reports/${name}?${qs(q)}`, { schema }),
    });

export const jobReportQuery = report<JobReportQuery, JobReport>('jobs', JobReportSchema);
export const quoteReportQuery = report<ReportPeriod, QuoteReport>('quotes', QuoteReportSchema);
export const cashFlowQuery = report<Partial<CashFlowQuery>, CashFlow>('cash-flow', CashFlowSchema);
export const supplierReportQuery = report<ReportPeriod, SupplierReport>(
  'suppliers',
  SupplierReportSchema,
);
export const visitReportQuery = report<ReportPeriod, VisitReport>('visits', VisitReportSchema);
/** Lifetime: no period. */
export const customerReportQuery = report<object, CustomerReport>(
  'customers',
  CustomerReportSchema,
)({});
