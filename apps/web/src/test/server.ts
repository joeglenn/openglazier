import { setupServer } from 'msw/node';
import { designHandlers } from '../mocks/design-handlers.js';
import { catalogHandlers } from '../mocks/catalog-handlers.js';
import { crmHandlers } from '../mocks/crm-handlers.js';
import { diaryHandlers } from '../mocks/diary-handlers.js';
import { salesHandlers } from '../mocks/sales-handlers.js';
import { handlers } from '../mocks/handlers.js';

export const server = setupServer(
  ...designHandlers,
  ...catalogHandlers,
  ...crmHandlers,
  ...salesHandlers,
  ...diaryHandlers,
  ...handlers,
);
