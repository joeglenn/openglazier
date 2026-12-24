/** The billing context's public face: app.ts wires the services; comms reads invoices through it. */
export {
  createInvoiceService,
  invoiceUrl,
  mintInvoiceLink,
  type InvoiceService,
} from './application/invoices.js';
export { billingRoutes } from './interface/routes.js';
export {
  createInvoicePortal,
  receiptDocument,
  receiptPdf,
  type InvoicePortal,
} from './application/portal.js';
export type { PaymentGateway } from './domain/payment-gateway.js';
export { invoicePortalRoutes } from './interface/portal.routes.js';
export { applyPayment, createPaymentService, type PaymentService } from './application/payments.js';
export { createStripeGateway } from './infrastructure/stripe-gateway.js';
export { webhookRoutes } from './interface/webhook.routes.js';
export { aging, customerBalance } from './application/aging.js';
export {
  ledgerDocuments,
  ledgerPayments,
  ledgerTaxLines,
  openBalances,
} from './infrastructure/ledger.repo.js';
