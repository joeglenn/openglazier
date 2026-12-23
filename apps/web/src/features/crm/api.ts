import {
  ContactSchema,
  CustomerDetailSchema,
  CustomerSchema,
  EnquiryConfigSchema,
  LeadConvertResultSchema,
  LeadSchema,
  SiteSchema,
  type ContactInputSchema,
  type CustomerInputSchema,
  type LeadConvert,
  type LeadInputSchema,
  type LeadStatus,
  type SiteInputSchema,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/crm.md v1.1, as the SPA uses it. Bodies take the input types (defaults optional). */
interface V {
  version: number;
}
export type CustomerBody = z.input<typeof CustomerInputSchema>;
export type ContactBody = z.input<typeof ContactInputSchema>;
export type SiteBody = z.input<typeof SiteInputSchema>;
export type LeadBody = z.input<typeof LeadInputSchema>;

export const customersQuery = (q = '') =>
  queryOptions({
    queryKey: ['crm', 'customers', q],
    queryFn: () =>
      apiFetch(`/customers?${new URLSearchParams({ q }).toString()}`, {
        schema: CustomerSchema.array(),
      }),
  });
export const customerQuery = (id: string) =>
  queryOptions({
    queryKey: ['crm', 'customer', id],
    queryFn: () => apiFetch(`/customers/${id}`, { schema: CustomerDetailSchema }),
  });
export const leadsQuery = (status: LeadStatus | null) =>
  queryOptions({
    queryKey: ['crm', 'leads', status],
    queryFn: () =>
      apiFetch(`/leads${status === null ? '' : `?status=${status}`}`, {
        schema: LeadSchema.array(),
      }),
  });
export const enquiryConfigQuery = queryOptions({
  queryKey: ['enquiry-config'],
  queryFn: () => apiFetch('/enquiries/config', { schema: EnquiryConfigSchema }),
});

export const crmApi = {
  createCustomer: (body: CustomerBody) =>
    apiFetch('/customers', { method: 'POST', body, schema: CustomerSchema }),
  updateCustomer: (id: string, body: CustomerBody & V) =>
    apiFetch(`/customers/${id}`, { method: 'PUT', body, schema: CustomerSchema }),
  addContact: (customerId: string, body: ContactBody) =>
    apiFetch(`/customers/${customerId}/contacts`, { method: 'POST', body, schema: ContactSchema }),
  removeContact: (id: string) => apiFetch(`/contacts/${id}`, { method: 'DELETE' }),
  addSite: (customerId: string, body: SiteBody) =>
    apiFetch(`/customers/${customerId}/sites`, { method: 'POST', body, schema: SiteSchema }),
  removeSite: (id: string) => apiFetch(`/sites/${id}`, { method: 'DELETE' }),
  createLead: (body: LeadBody) => apiFetch('/leads', { method: 'POST', body, schema: LeadSchema }),
  convertLead: (id: string, body: LeadConvert) =>
    apiFetch(`/leads/${id}/convert`, { method: 'POST', body, schema: LeadConvertResultSchema }),
  dismissLead: (id: string, version: number) =>
    apiFetch(`/leads/${id}/dismiss`, { method: 'POST', body: { version }, schema: LeadSchema }),
  /** Multipart: the LeadInput text fields, `website`, `cf-turnstile-response` and `photo` files. */
  enquire: (body: FormData) => apiFetch('/enquiries', { method: 'POST', body }),
};
