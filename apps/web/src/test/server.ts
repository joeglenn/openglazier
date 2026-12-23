import { setupServer } from 'msw/node';
import { catalogHandlers } from '../mocks/catalog-handlers.js';
import { handlers } from '../mocks/handlers.js';

export const server = setupServer(...catalogHandlers, ...handlers);
