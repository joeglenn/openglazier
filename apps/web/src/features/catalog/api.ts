import {
  CommitResultSchema,
  GlassProductSchema,
  HardwareItemSchema,
  ImportCheckSchema,
  ImportProfileSchema,
  ImportRunSchema,
  PriceBookSchema,
  PriceBookSummarySchema,
  SupplierSchema,
  type ImportProfileInput,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/catalog.md v1, as the SPA uses it. */

const list = <S extends z.ZodType>(path: string, schema: S) =>
  queryOptions({
    queryKey: ['catalog', path],
    queryFn: () => apiFetch(path, { schema: schema.array() }),
  });

export const suppliersQuery = list('/catalog/suppliers', SupplierSchema);
export const glassQuery = list('/catalog/glass-products', GlassProductSchema);
export const hardwareQuery = list('/catalog/hardware', HardwareItemSchema);
export const profilesQuery = list('/catalog/import-profiles', ImportProfileSchema);
export const priceBooksQuery = list('/catalog/price-books', PriceBookSummarySchema);
export const priceBookQuery = (id: string) =>
  queryOptions({
    queryKey: ['catalog', '/catalog/price-books', id],
    queryFn: () => apiFetch(`/catalog/price-books/${id}`, { schema: PriceBookSchema }),
  });

const form = (fields: Record<string, string>, file: File) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  body.set('file', file);
  return body;
};

export const catalogApi = {
  /** POST a new row to a CRUD resource such as `/catalog/suppliers`. */
  create: (path: string, body: unknown) => apiFetch(path, { method: 'POST', body }),
  remove: (path: string, id: string) => apiFetch(`${path}/${id}`, { method: 'DELETE' }),
  createProfile: (body: ImportProfileInput) =>
    apiFetch('/catalog/import-profiles', { method: 'POST', body, schema: ImportProfileSchema }),
  saveProfile: (id: string, body: ImportProfileInput & { version: number }) =>
    apiFetch(`/catalog/import-profiles/${id}`, {
      method: 'PUT',
      body,
      schema: ImportProfileSchema,
    }),
  checkProfile: (profile: string, file: File) =>
    apiFetch('/catalog/import-profiles/check', {
      method: 'POST',
      body: form({ profile }, file),
      schema: ImportCheckSchema,
    }),
  upload: (profileId: string, file: File) =>
    apiFetch('/catalog/imports', {
      method: 'POST',
      body: form({ profileId }, file),
      schema: ImportRunSchema,
    }),
  /** `effectiveFrom`: the date on the supplier's sheet (YYYY-MM-DD); today without it. */
  commit: (runId: string, effectiveFrom: string) =>
    apiFetch(`/catalog/imports/${runId}/commit`, {
      method: 'POST',
      schema: CommitResultSchema,
      ...(effectiveFrom !== '' && { body: { effectiveFrom } }),
    }),
  discard: (runId: string) => apiFetch(`/catalog/imports/${runId}/discard`, { method: 'POST' }),
  /** `retire` takes the active book out of pricing; `restore` makes a retired one active again. */
  setBook: (id: string, action: 'retire' | 'restore') =>
    apiFetch(`/catalog/price-books/${id}/${action}`, {
      method: 'POST',
      schema: PriceBookSummarySchema,
    }),
};
