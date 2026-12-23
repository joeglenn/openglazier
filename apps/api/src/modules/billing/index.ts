/** The billing context's public face: app.ts wires the services; comms reads invoices through it. */
export {
  createInvoiceService,
  invoiceUrl,
  mintInvoiceLink,
  type InvoiceService,
} from './application/invoices.js';
export { billingRoutes } from './interface/routes.js';
