import {
  AppointmentLinkSchema,
  BlockedTimeSchema,
  CalendarFeedCreatedSchema,
  CalendarFeedSchema,
  CrewMemberSchema,
  PortalAppointmentSchema,
  SchedulingSettingsSchema,
  UnscheduledWorkOrderSchema,
  VisitSchema,
  type BlockedTimeInputSchema,
  type CrewMemberInputSchema,
  type SchedulingSettings,
  type VisitCreateSchema,
} from '@openglazier/contracts';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/scheduling.md v1, as the SPA uses it. Visit writes carry the visit's `version`. */
export type VisitBody = z.input<typeof VisitCreateSchema>;
export type CrewBody = z.input<typeof CrewMemberInputSchema>;
export type BlockBody = z.input<typeof BlockedTimeInputSchema>;

const range = (from: string, to: string, crewMemberId?: string) =>
  new URLSearchParams({ from, to, ...(crewMemberId ? { crewMemberId } : {}) }).toString();
const send = <T>(method: 'POST' | 'PUT', path: string, schema: z.ZodType<T>, body?: unknown) =>
  apiFetch(path, { method, body: body ?? {}, schema });

export const crewQuery = queryOptions({
  queryKey: ['crew'],
  queryFn: () => apiFetch('/crew-members', { schema: CrewMemberSchema.array() }),
});
export const blockedTimeQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ['blocked-time', from, to],
    queryFn: () =>
      apiFetch(`/blocked-time?${range(from, to)}`, { schema: BlockedTimeSchema.array() }),
  });
export const visitsQuery = (from: string, to: string, crewMemberId?: string) =>
  queryOptions({
    queryKey: ['visits', 'list', from, to, crewMemberId],
    queryFn: () =>
      apiFetch(`/visits?${range(from, to, crewMemberId)}`, { schema: VisitSchema.array() }),
  });
export const visitQuery = (id: string) =>
  queryOptions({ queryKey: ['visits', id], queryFn: () => visitsApi.get(id) });
export const workOrderVisitsQuery = (woId: string) =>
  queryOptions({
    queryKey: ['visits', 'work-order', woId],
    queryFn: () => apiFetch(`/work-orders/${woId}/visits`, { schema: VisitSchema.array() }),
  });
// Under ['visits'], so every visit write refreshes it.
export const unscheduledQuery = queryOptions({
  queryKey: ['visits', 'unscheduled'],
  queryFn: () =>
    apiFetch('/unscheduled-work-orders', { schema: UnscheduledWorkOrderSchema.array() }),
});
export const schedulingSettingsQuery = queryOptions({
  queryKey: ['settings', 'scheduling'],
  queryFn: () => apiFetch('/settings/scheduling', { schema: SchedulingSettingsSchema }),
});
export const calendarFeedQuery = queryOptions({
  queryKey: ['calendar-feed'],
  queryFn: () => apiFetch('/calendar-feed', { schema: CalendarFeedSchema }),
});
export const appointmentQuery = (token: string) =>
  queryOptions({ queryKey: ['appointment', token], queryFn: () => appointmentApi.get(token) });

/** Every visit write changes visits, the work order's `scheduledFor` and the job's diary. */
export const invalidateVisits = (queryClient: QueryClient) =>
  Promise.all(
    [['visits'], ['jobs'], ['work-orders'], ['diary']].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );

export const crewApi = {
  create: (body: CrewBody) => send('POST', '/crew-members', CrewMemberSchema, body),
  update: (id: string, body: CrewBody & { version: number }) =>
    send('PUT', `/crew-members/${id}`, CrewMemberSchema, body),
};

export const blocksApi = {
  create: (body: BlockBody) => send('POST', '/blocked-time', BlockedTimeSchema, body),
  remove: (id: string) => apiFetch(`/blocked-time/${id}`, { method: 'DELETE' }),
};

export const visitsApi = {
  get: (id: string) => apiFetch(`/visits/${id}`, { schema: VisitSchema }),
  create: (woId: string, body: VisitBody) =>
    send('POST', `/work-orders/${woId}/visits`, VisitSchema, body),
  update: (id: string, body: VisitBody & { version: number }) =>
    send('PUT', `/visits/${id}`, VisitSchema, {
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      arrivalWindowMinutes: body.arrivalWindowMinutes,
      crewMemberIds: body.crewMemberIds,
      highlight: body.highlight,
      notes: body.notes,
      version: body.version,
    }),
  cancel: (id: string, version: number) =>
    send('POST', `/visits/${id}/cancel`, VisitSchema, { version }),
  link: (id: string) => send('POST', `/visits/${id}/appointment-link`, AppointmentLinkSchema),
};

export const schedulingSettingsApi = {
  save: (body: SchedulingSettings) =>
    send('PUT', '/settings/scheduling', SchedulingSettingsSchema, body),
};

export const feedApi = {
  rotate: () => send('POST', '/calendar-feed', CalendarFeedCreatedSchema),
  revoke: () => apiFetch('/calendar-feed', { method: 'DELETE' }),
};

const at = (token: string) => `/appointments/${encodeURIComponent(token)}`;
export const appointmentApi = {
  get: (token: string) => apiFetch(at(token), { schema: PortalAppointmentSchema }),
  confirm: (token: string, startsAt: string) =>
    send('POST', `${at(token)}/confirm`, PortalAppointmentSchema, { startsAt }),
  requestChange: (token: string, message: string) =>
    send('POST', `${at(token)}/request-change`, PortalAppointmentSchema, { message }),
};

export const runSheetUrl = (date: string, crewMemberId?: string) =>
  `/api/run-sheet?${new URLSearchParams({ date, ...(crewMemberId ? { crewMemberId } : {}) }).toString()}`;
