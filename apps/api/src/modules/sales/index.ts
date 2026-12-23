/** The sales context's public face: app.ts wires the services; crm converts leads with `createJob`. */
export { createJob, createJobService, type JobService } from './application/jobs.js';
export { createQuoteService, expireQuotes, type QuoteService } from './application/quotes.js';
export { toPriceOptions } from './domain/quote.js';
export { readSettings as readQuotingSettings } from './infrastructure/quote.repo.js';
export { jobProgress } from './infrastructure/progress.repo.js';
export { createStatusService } from './application/statuses.js';
export { companyToday, createTaskService, dueTasks } from './application/tasks.js';
export { createWorkOrderService } from './application/work-orders.js';
export { companyBranding } from './application/links.js';
export { salesRoutes } from './interface/routes.js';
export { createPortalService } from './application/portal.js';
export { portalRoutes } from './interface/portal.routes.js';
