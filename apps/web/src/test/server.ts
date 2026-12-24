import { setupServer } from 'msw/node';
import { designHandlers } from '../mocks/design-handlers.js';
import { flatGlassHandlers } from '../mocks/flat-glass-handlers.js';
import { catalogHandlers } from '../mocks/catalog-handlers.js';
import { crmHandlers } from '../mocks/crm-handlers.js';
import { diaryHandlers } from '../mocks/diary-handlers.js';
import { salesHandlers } from '../mocks/sales-handlers.js';
import { workflowHandlers } from '../mocks/workflow-handlers.js';
import { procurementHandlers } from '../mocks/procurement-handlers.js';
import { scheduleHandlers } from '../mocks/schedule-handlers.js';
import { fieldHandlers } from '../mocks/field-handlers.js';
import { billingHandlers } from '../mocks/billing-handlers.js';
import { commsHandlers } from '../mocks/comms-handlers.js';
import { reportingHandlers } from '../mocks/reporting-handlers.js';
import { accountantHandlers } from '../mocks/accountant-handlers.js';
import { stockHandlers } from '../mocks/stock-handlers.js';
import { opsHandlers } from '../mocks/ops-handlers.js';
import { handlers } from '../mocks/handlers.js';

export const server = setupServer(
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
);
