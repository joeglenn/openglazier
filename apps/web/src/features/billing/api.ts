import {
  AgingSchema,
  BillingSettingsSchema,
  IDEMPOTENCY_HEADER,
  InvoiceSchema,
  IssueResultSchema,
  PaymentPreviewSchema,
  PaymentSchema,
  PayResultSchema,
  PortalInvoiceSchema,
  PortalLinkSchema,
  type BillingSettings,
  type CreditNoteCreate,
  type InvoiceCreate,
  type InvoiceListQuery,
  type InvoiceUpdateSchema,
  type ManualPaymentSchema,
  type PayInput,
  type PaymentPreviewInput,
  type RefundCreateSchema,
} from '@openglazier/contracts';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/billing.md v1, as the SPA uses it. Writes carry the document's `version`. */
export type InvoiceBody = z.input<typeof InvoiceUpdateSchema>;
export type ManualPaymentBody = z.input<typeof ManualPaymentSchema>;
export type RefundBody = z.input<typeof RefundCreateSchema>;

const post = <T>(path: string, schema: z.ZodType<T>, body: unknown = {}) =>
  apiFetch(path, { method: 'POST', body, schema });

export const invoicesQuery = (filter: InvoiceListQuery = {}) => {
  const q = new URLSearchParams(
    Object.entries(filter).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])),
  ).toString();
  return queryOptions({
    queryKey: ['invoices', 'list', q],
    queryFn: () => apiFetch(`/invoices?${q}`, { schema: InvoiceSchema.array() }),
  });
};
export const jobInvoicesQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['invoices', 'job', jobId],
    queryFn: () => apiFetch(`/jobs/${jobId}/invoices`, { schema: InvoiceSchema.array() }),
  });
export const invoiceQuery = (id: string) =>
  queryOptions({
    queryKey: ['invoices', id],
    queryFn: () => billingApi.get(id),
  });
export const paymentsQuery = (invoiceId: string) =>
  queryOptions({
    queryKey: ['invoices', invoiceId, 'payments'],
    queryFn: () => apiFetch(`/invoices/${invoiceId}/payments`, { schema: PaymentSchema.array() }),
  });
export const agingQuery = queryOptions({
  queryKey: ['invoices', 'aging'],
  queryFn: () => apiFetch('/aging', { schema: AgingSchema }),
});
export const billingSettingsQuery = queryOptions({
  queryKey: ['settings', 'billing'],
  queryFn: () => apiFetch('/settings/billing', { schema: BillingSettingsSchema }),
});

/** Every billing write moves balances, the job's status and its diary. */
export const invalidateBilling = (queryClient: QueryClient) =>
  Promise.all(
    [['invoices'], ['jobs'], ['diary']].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );

export const billingApi = {
  get: (id: string) => apiFetch(`/invoices/${id}`, { schema: InvoiceSchema }),
  create: (jobId: string, body: InvoiceCreate) =>
    post(`/jobs/${jobId}/invoices`, InvoiceSchema, body),
  update: (id: string, body: InvoiceBody) =>
    apiFetch(`/invoices/${id}`, { method: 'PUT', body, schema: InvoiceSchema }),
  remove: (id: string, version: number) =>
    apiFetch(`/invoices/${id}?version=${version}`, { method: 'DELETE' }),
  issue: (id: string, version: number, email: boolean) =>
    post(`/invoices/${id}/issue`, IssueResultSchema, { version, email }),
  creditNote: (id: string, body: CreditNoteCreate) =>
    post(`/invoices/${id}/credit-notes`, InvoiceSchema, body),
  link: (id: string) => post(`/invoices/${id}/link`, PortalLinkSchema),
  /** `key` is held for the dialog's lifetime, so a second submit is a replay (contract). */
  recordPayment: (id: string, body: ManualPaymentBody, key: string) =>
    apiFetch(`/invoices/${id}/payments`, {
      method: 'POST',
      body,
      schema: PaymentSchema,
      headers: { [IDEMPOTENCY_HEADER]: key },
    }),
  refund: (paymentId: string, body: RefundBody) =>
    post(`/payments/${paymentId}/refunds`, PaymentSchema, body),
  saveSettings: (body: BillingSettings) =>
    apiFetch('/settings/billing', { method: 'PUT', body, schema: BillingSettingsSchema }),
  pdfUrl: (id: string) => `/api/invoices/${id}/pdf`,
  receiptUrl: (paymentId: string) => `/api/payments/${paymentId}/receipt.pdf`,
};

/** The public invoice page (`/i/<token>`); the token is the link's secret. */
const at = (token: string) => `/customer-invoices/${encodeURIComponent(token)}`;
export const invoicePortalQuery = (token: string) =>
  queryOptions({
    queryKey: ['invoice-portal', token],
    queryFn: () => apiFetch(at(token), { schema: PortalInvoiceSchema }),
  });
export const invoicePortalApi = {
  preview: (token: string, body: PaymentPreviewInput) =>
    post(`${at(token)}/payment-preview`, PaymentPreviewSchema, body),
  pay: (token: string, body: PayInput) => post(`${at(token)}/pay`, PayResultSchema, body),
  pdfUrl: (token: string) => `/api${at(token)}/pdf`,
  receiptUrl: (token: string, paymentId: string) => `/api${at(token)}/receipts/${paymentId}/pdf`,
};
