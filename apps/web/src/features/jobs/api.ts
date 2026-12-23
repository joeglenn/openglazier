import {
  CustomStatusSchema,
  DiaryEntrySchema,
  JobDetailSchema,
  JobItemSchema,
  JobSchema,
  QuoteSchema,
  TaskSchema,
  WorkOrderSchema,
  type CustomStatusInputSchema,
  type DiarySearchQuery,
  type JobAutoStatus,
  type JobInputSchema,
  type JobItemInputSchema,
  type NoteInputSchema,
  type TaskInputSchema,
  type WorkOrderInputSchema,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/sales.md v1.1 (jobs, items, statuses, tasks, work orders) and diary.md v1. */
// TODO(Task 5): drop the `customStatusId` intersection once JobInputSchema has it.
export type JobBody = z.input<typeof JobInputSchema> & { customStatusId?: string | null };
export type CustomStatusBody = z.input<typeof CustomStatusInputSchema>;
export type TaskBody = z.input<typeof TaskInputSchema>;
export type WorkOrderBody = z.input<typeof WorkOrderInputSchema>;
export type JobItemBody = z.input<typeof JobItemInputSchema>;
export type NoteBody = z.input<typeof NoteInputSchema>;

const qs = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined && e[1] !== ''),
  ).toString();
  return s === '' ? '' : `?${s}`;
};

export const jobsQuery = (q = '', customerId?: string, status?: JobAutoStatus) =>
  queryOptions({
    queryKey: ['jobs', 'list', q, customerId, status],
    queryFn: () => apiFetch(`/jobs${qs({ q, customerId, status })}`, { schema: JobSchema.array() }),
  });
export const jobQuery = (id: string) =>
  queryOptions({
    queryKey: ['jobs', id],
    queryFn: () => apiFetch(`/jobs/${id}`, { schema: JobDetailSchema }),
  });
export const customStatusesQuery = queryOptions({
  queryKey: ['custom-statuses'],
  queryFn: () => apiFetch('/custom-statuses', { schema: CustomStatusSchema.array() }),
});
export const jobTasksQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['jobs', jobId, 'tasks'],
    queryFn: () => apiFetch(`/jobs/${jobId}/tasks`, { schema: TaskSchema.array() }),
  });
export const workOrderQuery = (id: string) =>
  queryOptions({
    queryKey: ['work-orders', id],
    queryFn: () => apiFetch(`/work-orders/${id}`, { schema: WorkOrderSchema }),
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

const send = <T>(method: 'POST' | 'PUT', path: string, schema: z.ZodType<T>, body?: unknown) =>
  apiFetch(path, { method, body, schema });

export const jobsApi = {
  create: (body: JobBody) => apiFetch('/jobs', { method: 'POST', body, schema: JobSchema }),
  get: (id: string) => apiFetch(`/jobs/${id}`, { schema: JobDetailSchema }),
  update: (id: string, body: JobBody & { version: number }) =>
    send('PUT', `/jobs/${id}`, JobSchema, body),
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

export const statusesApi = {
  create: (body: CustomStatusBody) => send('POST', '/custom-statuses', CustomStatusSchema, body),
  update: (id: string, body: CustomStatusBody & { version: number }) =>
    send('PUT', `/custom-statuses/${id}`, CustomStatusSchema, body),
  remove: (id: string) => apiFetch(`/custom-statuses/${id}`, { method: 'DELETE' }),
};

export const tasksApi = {
  create: (jobId: string, body: TaskBody) => send('POST', `/jobs/${jobId}/tasks`, TaskSchema, body),
  update: (id: string, body: TaskBody & { version: number }) =>
    send('PUT', `/tasks/${id}`, TaskSchema, body),
  complete: (id: string, version: number) =>
    send('POST', `/tasks/${id}/complete`, TaskSchema, { version }),
  reopen: (id: string, version: number) =>
    send('POST', `/tasks/${id}/reopen`, TaskSchema, { version }),
  remove: (id: string, version: number) =>
    apiFetch(`/tasks/${id}?version=${String(version)}`, { method: 'DELETE' }),
};

export const workOrdersApi = {
  create: (jobId: string, body: WorkOrderBody) =>
    send('POST', `/jobs/${jobId}/work-orders`, WorkOrderSchema, body),
  update: (id: string, body: WorkOrderBody & { version: number }) =>
    send('PUT', `/work-orders/${id}`, WorkOrderSchema, body),
  issue: (id: string, version: number) =>
    send('POST', `/work-orders/${id}/issue`, WorkOrderSchema, { version }),
  complete: (id: string, version: number) =>
    send('POST', `/work-orders/${id}/complete`, WorkOrderSchema, { version }),
  cancel: (id: string, version: number) =>
    send('POST', `/work-orders/${id}/cancel`, WorkOrderSchema, { version }),
  pdfUrl: (id: string) => `/api/work-orders/${id}/pdf`,
};
