/** The comms context's public face for app.ts and main.ts. */
export { createMessageService, type MessageService } from './messages.js';
export { commsRoutes } from './routes.js';
export { buildOutgoing, createSendHandlers, type Outgoing, type SendDeps } from './send.js';
