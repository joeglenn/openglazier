import {
  ItemCategorySchema,
  PortalLinkSchema,
  QuoteSchema,
  QuoteSnapshotSchema,
  QuoteSummarySchema,
  QuotingSettingsSchema,
  SendResultSchema,
  TaxCodeSchema,
  type ItemCategoryInputSchema,
  type LineCreateSchema,
  type LineUpdate,
  type OptionWrite,
  type QuoteFlag,
  type QuoteHeaderUpdateSchema,
  type QuoteStatus,
  type QuotingSettings,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/sales.md v1 (quotes, quoting settings) and catalog.md v1.1 item categories. */
export type ItemCategoryBody = z.input<typeof ItemCategoryInputSchema>;

export const quotesQuery = (filter: { status?: QuoteStatus | null; flag?: QuoteFlag | null }) =>
  queryOptions({
    queryKey: ['quotes', 'list', filter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (filter.status) p.set('status', filter.status);
      if (filter.flag) p.set('flag', filter.flag);
      return apiFetch(`/quotes?${p.toString()}`, { schema: QuoteSummarySchema.array() });
    },
  });
export const quoteQuery = (id: string) =>
  queryOptions({
    queryKey: ['quotes', id],
    queryFn: () => apiFetch(`/quotes/${id}`, { schema: QuoteSchema }),
  });
export const snapshotQuery = (id: string, revNo: number) =>
  queryOptions({
    queryKey: ['quotes', id, 'rev', revNo],
    queryFn: () => apiFetch(`/quotes/${id}/revisions/${revNo}`, { schema: QuoteSnapshotSchema }),
  });
export const quotingSettingsQuery = queryOptions({
  queryKey: ['settings', 'quoting'],
  queryFn: () => apiFetch('/settings/quoting', { schema: QuotingSettingsSchema }),
});
export const itemCategoriesQuery = queryOptions({
  queryKey: ['catalog', '/catalog/item-categories'],
  queryFn: () => apiFetch('/catalog/item-categories', { schema: ItemCategorySchema.array() }),
});

const post = <T>(path: string, schema: z.ZodType<T>, body?: unknown) =>
  apiFetch(path, { method: 'POST', body, schema });
const quote = (method: 'POST' | 'PUT', path: string, body: unknown) =>
  apiFetch(path, { method, body, schema: QuoteSchema });
const del = (path: string, version: number) =>
  apiFetch(`${path}?version=${version}`, { method: 'DELETE', schema: QuoteSchema });

export const quotesApi = {
  get: (id: string) => apiFetch(`/quotes/${id}`, { schema: QuoteSchema }),
  taxCodes: () => apiFetch('/settings/tax-codes', { schema: TaxCodeSchema.array() }),
  updateHeader: (id: string, body: z.input<typeof QuoteHeaderUpdateSchema>) =>
    quote('PUT', `/quotes/${id}/revision`, body),
  addOption: (id: string, body: OptionWrite) => quote('POST', `/quotes/${id}/options`, body),
  renameOption: (optionId: string, body: OptionWrite) =>
    quote('PUT', `/quote-options/${optionId}`, body),
  removeOption: (optionId: string, version: number) => del(`/quote-options/${optionId}`, version),
  addLine: (optionId: string, body: z.input<typeof LineCreateSchema>) =>
    quote('POST', `/quote-options/${optionId}/lines`, body),
  updateLine: (lineId: string, body: LineUpdate) => quote('PUT', `/quote-lines/${lineId}`, body),
  removeLine: (lineId: string, version: number) => del(`/quote-lines/${lineId}`, version),
  send: (id: string, version: number) => post(`/quotes/${id}/send`, SendResultSchema, { version }),
  revise: (id: string, version: number) => post(`/quotes/${id}/revise`, QuoteSchema, { version }),
  duplicate: (id: string) => post(`/quotes/${id}/duplicate`, QuoteSchema),
  lose: (id: string, version: number, reason: string) =>
    post(`/quotes/${id}/lose`, QuoteSchema, { version, reason }),
  cancel: (id: string, version: number) => post(`/quotes/${id}/cancel`, QuoteSchema, { version }),
  link: (id: string) => post(`/quotes/${id}/links`, PortalLinkSchema),
  revokeLinks: (id: string) => apiFetch(`/quotes/${id}/links/revoke`, { method: 'POST' }),
  pdfUrl: (id: string, rev?: number) =>
    `/api/quotes/${id}/pdf${rev === undefined ? '' : `?rev=${rev}`}`,
  saveSettings: (body: QuotingSettings) =>
    apiFetch('/settings/quoting', { method: 'PUT', body, schema: QuotingSettingsSchema }),
  createCategory: (body: ItemCategoryBody) =>
    post('/catalog/item-categories', ItemCategorySchema, body),
  categoryImage: (id: string, file: File) => {
    const body = new FormData();
    body.set('file', file);
    return apiFetch(`/catalog/item-categories/${id}/image`, {
      method: 'PUT',
      body,
      schema: ItemCategorySchema,
    });
  },
};
