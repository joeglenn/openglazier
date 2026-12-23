/** The sales context's public face: app.ts wires the services; crm converts leads with `createJob`. */
export { createJob, createJobService, type JobService } from './application/jobs.js';
export { createQuoteService, expireQuotes, type QuoteService } from './application/quotes.js';
export { toPriceOptions } from './domain/quote.js';
export { readSettings as readQuotingSettings } from './infrastructure/quote.repo.js';
export { jobProgress } from './infrastructure/progress.repo.js';
export { acceptedQuote, type AcceptedQuote } from './application/accepted.js';
export { createStatusService } from './application/statuses.js';
export { createTaskService, dueTasks } from './application/tasks.js';
export {
  completeWorkOrderInTx,
  createWorkOrderService,
  syncScheduledFor,
  type WorkOrderService,
  type WorkOrderSheet,
} from './application/work-orders.js';
export { salesRoutes } from './interface/routes.js';
export { createPortalService, findToken } from './application/portal.js';
export { baseUrl, companyBranding, hashToken, mintToken } from './application/links.js';
export { originOf, sendPdf } from './interface/routes.js';
export { portalRoutes } from './interface/portal.routes.js';
