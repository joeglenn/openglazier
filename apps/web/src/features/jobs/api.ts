import {
  DiaryEntrySchema,
  JobDetailSchema,
  JobItemSchema,
  JobSchema,
  QuoteSchema,
  type DiarySearchQuery,
  type JobInputSchema,
  type JobItemInputSchema,
  type NoteInputSchema,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/sales.md v1 (jobs, items) and diary.md v1, as the SPA uses them. */
export type JobBody = z.input<typeof JobInputSchema>;
export type JobItemBody = z.input<typeof JobItemInputSchema>;
export type NoteBody = z.input<typeof NoteInputSchema>;

const qs = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined && e[1] !== ''),
  ).toString();
  return s === '' ? '' : `?${s}`;
};

export const jobsQuery = (q = '', customerId?: string) =>
  queryOptions({
    queryKey: ['jobs', 'list', q, customerId],
    queryFn: () => apiFetch(`/jobs${qs({ q, customerId })}`, { schema: JobSchema.array() }),
  });
export const jobQuery = (id: string) =>
  queryOptions({
    queryKey: ['jobs', id],
    queryFn: () => apiFetch(`/jobs/${id}`, { schema: JobDetailSchema }),
  });
export const diaryQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['diary', jobId],
    queryFn: () => apiFetch(`/jobs/${jobId}/diary`, { schema: DiaryEntrySchema.array() }),
  });
export const diarySearchQuery = (params: DiarySearchQuery) =>
  queryOptions({
    queryKey: ['diary', 'search', params],
    queryFn: () => apiFetch(`/diary/search${qs(params)}`, { schema: DiaryEntrySchema.array() }),
  });

export const jobsApi = {
  create: (body: JobBody) => apiFetch('/jobs', { method: 'POST', body, schema: JobSchema }),
  addItem: (jobId: string, body: JobItemBody) =>
    apiFetch(`/jobs/${jobId}/items`, { method: 'POST', body, schema: JobItemSchema }),
  removeItem: (id: string) => apiFetch(`/job-items/${id}`, { method: 'DELETE' }),
  newQuote: (jobId: string) =>
    apiFetch(`/jobs/${jobId}/quotes`, { method: 'POST', schema: QuoteSchema }),
  addNote: (jobId: string, body: NoteBody) =>
    apiFetch(`/jobs/${jobId}/diary`, { method: 'POST', body, schema: DiaryEntrySchema }),
  /** Multipart: `file`, `body`, `tags` and `attachmentTags` (comma-separated). */
  addFile: (jobId: string, body: FormData) =>
    apiFetch(`/jobs/${jobId}/diary/files`, { method: 'POST', body, schema: DiaryEntrySchema }),
  pin: (entryId: string, pinned: boolean) =>
    apiFetch(`/diary/${entryId}/pin`, {
      method: 'PUT',
      body: { pinned },
      schema: DiaryEntrySchema,
    }),
};
