import {
  CashFlowQuerySchema,
  DashboardSettingsSchema,
  JobReportQuerySchema,
  ReportPeriodSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { createCashFlowReport } from './cash-flow.js';
import type { createCustomerReport } from './customers.js';
import type { createJobReport } from './jobs.js';
import type { createQuoteReport } from './quotes.js';
import type { createSupplierReport } from './suppliers.js';
import type { createVisitReport } from './visits.js';
import type { DashboardService } from './service.js';

/** The Phase 10 reports (reporting.md v1.1), one read-only service each. */
export interface ReportServices {
  jobs: ReturnType<typeof createJobReport>;
  quotes: ReturnType<typeof createQuoteReport>;
  cashFlow: ReturnType<typeof createCashFlowReport>;
  customers: ReturnType<typeof createCustomerReport>;
  suppliers: ReturnType<typeof createSupplierReport>;
  visits: ReturnType<typeof createVisitReport>;
}

/** docs/contracts/reporting.md v1.2. */
export function reportingRoutes(
  app: FastifyInstance,
  { dashboard, reports }: { dashboard: DashboardService; reports: ReportServices },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/api/dashboard', () => dashboard.get());
  r.get('/api/settings/dashboard', () => dashboard.settings());
  r.put('/api/settings/dashboard', { schema: { body: DashboardSettingsSchema } }, (req) =>
    dashboard.updateSettings(req.body),
  );
  // ── reports (Phase 10 lanes B and C)
  r.get('/api/reports/jobs', { schema: { querystring: JobReportQuerySchema } }, (req) =>
    reports.jobs.get(req.query),
  );
  r.get('/api/reports/quotes', { schema: { querystring: ReportPeriodSchema } }, (req) =>
    reports.quotes.get(req.query),
  );
  r.get('/api/reports/cash-flow', { schema: { querystring: CashFlowQuerySchema } }, (req) =>
    reports.cashFlow.get(req.query),
  );
  r.get('/api/reports/customers', () => reports.customers.get());
  r.get('/api/reports/suppliers', { schema: { querystring: ReportPeriodSchema } }, (req) =>
    reports.suppliers.get(req.query),
  );
  r.get('/api/reports/visits', { schema: { querystring: ReportPeriodSchema } }, (req) =>
    reports.visits.get(req.query),
  );
}
