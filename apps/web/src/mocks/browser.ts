import { setupWorker } from 'msw/browser';
import { loadDb, resetMockDb } from './db.js';
import { designHandlers } from './design-handlers.js';
import { flatGlassHandlers } from './flat-glass-handlers.js';
import { catalogHandlers } from './catalog-handlers.js';
import { crmHandlers } from './crm-handlers.js';
import { diaryHandlers } from './diary-handlers.js';
import { salesHandlers } from './sales-handlers.js';
import { workflowHandlers } from './workflow-handlers.js';
import { procurementHandlers } from './procurement-handlers.js';
import { scheduleHandlers } from './schedule-handlers.js';
import { fieldHandlers } from './field-handlers.js';
import { billingHandlers } from './billing-handlers.js';
import { commsHandlers } from './comms-handlers.js';
import { reportingHandlers } from './reporting-handlers.js';
import { accountantHandlers } from './accountant-handlers.js';
import { stockHandlers } from './stock-handlers.js';
import { opsHandlers } from './ops-handlers.js';
import { handlers } from './handlers.js';

export async function startMockWorker(): Promise<void> {
  resetMockDb(loadDb()); // re-syncs the og_csrf cookie with stored (or e2e-seeded) state
  await setupWorker(
    ...designHandlers,
    ...flatGlassHandlers,
    ...catalogHandlers,
    ...crmHandlers,
    ...salesHandlers,
    ...workflowHandlers,
    ...procurementHandlers,
    ...scheduleHandlers,
    ...fieldHandlers,
    ...billingHandlers,
    ...commsHandlers,
    ...reportingHandlers,
    ...accountantHandlers,
    ...stockHandlers,
    ...opsHandlers,
    ...diaryHandlers,
    ...handlers,
  ).start({
    onUnhandledFrame: 'bypass',
  });
}
