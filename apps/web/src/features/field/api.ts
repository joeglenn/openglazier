import {
  FieldDeviceSchema,
  FieldMeSchema,
  FieldSettingsSchema,
  FieldVisitSchema,
  PairedSchema,
  PairingLinkSchema,
  TimeLogSchema,
  VisitFieldReportSchema,
  VisitSchema,
  type FieldSettings,
  type TimeLogEdit,
  type VisitDone,
  type VisitTaskOutcome,
} from '@openglazier/contracts';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError, NetworkError, apiFetch } from '../../api/client.js';
import {
  drain,
  enqueue,
  items,
  loadSnapshot,
  retry,
  saveSnapshot,
  setCsrf,
  type DrainResult,
  type OutboxItem,
} from './outbox.js';
import { requestSync } from './sw-register.js';
import { uuid } from './uuid.js';

/** docs/contracts/field.md v1, as the SPA uses it. Field writes go through the outbox only. */

/** Network first; the phone's saved copy when the server can't be reached. */
async function orSaved<T>(key: string, get: () => Promise<T>) {
  try {
    const data = await get();
    await saveSnapshot(key, data).catch(() => undefined); // a full phone still shows the page
    return { data, offline: false };
  } catch (e) {
    // No answer, or a dead proxy in front of the server: both mean "use the phone's copy".
    const down = e instanceof NetworkError || (e instanceof ApiError && e.status >= 500);
    const saved = down ? await loadSnapshot<T>(key) : undefined;
    if (saved !== undefined) return { data: saved, offline: true };
    throw e;
  }
}

export const fieldMeQuery = queryOptions({
  queryKey: ['field', 'me'],
  queryFn: () => orSaved('me', () => apiFetch('/field/me', { schema: FieldMeSchema })),
  networkMode: 'offlineFirst',
  retry: false,
});
export const fieldVisitsQuery = (date: string) =>
  queryOptions({
    queryKey: ['field', 'visits', date],
    queryFn: () =>
      orSaved(`day:${date}`, () =>
        apiFetch(`/field/visits?date=${date}`, { schema: VisitSchema.array() }),
      ),
    networkMode: 'offlineFirst',
  });
export const fieldVisitQuery = (id: string) =>
  queryOptions({
    queryKey: ['field', 'visit', id],
    queryFn: () =>
      orSaved(`visit:${id}`, () => apiFetch(`/field/visits/${id}`, { schema: FieldVisitSchema })),
    networkMode: 'offlineFirst',
  });

type Item = Parameters<typeof enqueue>[0];
/** Tells `useOutbox` to re-read at once. */
const changed = () => window.dispatchEvent(new Event('og-outbox'));
let lastStop: DrainResult['stopped'] = 'done';
let running: Promise<unknown> = Promise.resolve();
/**
 * Sync now: one drain (forced: backoff skipped), then a re-read; a 401 stop is kept for the sync
 * bar. The service worker can't read cookies, so each page drain refreshes the CSRF value first.
 * Page drains queue behind each other, so a forced one never races a drain already backing off.
 */
export function syncNow(force = false): Promise<DrainResult> {
  const next = running.then(async () => {
    const csrf = /(?:^|; )og_csrf=([^;]*)/.exec(document.cookie)?.[1];
    if (csrf !== undefined) await setCsrf(decodeURIComponent(csrf));
    if (force) for (const i of await items()) if (i.status === 'pending') await retry(i.id);
    try {
      const r = await drain();
      lastStop = r.stopped;
      return r;
    } finally {
      changed();
    }
  });
  running = next.catch(() => undefined);
  return next;
}
const queue = async (i: Omit<Item, 'id'>) => {
  await enqueue({ ...i, id: uuid() });
  changed();
  void requestSync();
  void syncNow();
};
const json = (
  visitId: string,
  label: string,
  method: 'POST' | 'PUT',
  path: string,
  body: unknown,
) => queue({ visitId, label, method, path, body: { json: body } });
const hhmm = (at: string) =>
  new Date(at).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Every field write: enqueue (the item id is the Idempotency-Key), then kick a drain. */
export const fieldWrite = {
  note: (visitId: string, body: string) =>
    json(visitId, 'Note', 'POST', `/field/visits/${visitId}/notes`, { body }),
  photo: (visitId: string, file: Blob, tags: readonly string[], body = '') =>
    queue({
      visitId,
      label: tags.length > 0 ? `Photo (${tags.join(', ').replaceAll('_', ' ')})` : 'Photo',
      method: 'POST',
      path: `/field/visits/${visitId}/photos`,
      body: { form: { body, attachmentTags: tags.join(',') }, file },
    }),
  /** The log id is chosen here, so a clock-out can name it before the server has answered. */
  clockIn: async (
    visitId: string,
    at: string,
    pos: { lat: number; lng: number } | null = null,
  ): Promise<string> => {
    const id = uuid();
    await json(visitId, `Clock in ${hhmm(at)}`, 'POST', `/field/visits/${visitId}/clock-in`, {
      id,
      at,
      lat: pos?.lat ?? null,
      lng: pos?.lng ?? null,
    });
    return id;
  },
  clockOut: (visitId: string, logId: string, at: string) =>
    json(visitId, `Clock out ${hhmm(at)}`, 'POST', `/field/time-logs/${logId}/clock-out`, { at }),
  outcome: (visitId: string, taskId: string, title: string, o: VisitTaskOutcome) =>
    json(visitId, `${title}: ${o.outcome}`, 'PUT', `/field/visit-tasks/${taskId}/outcome`, o),
  measures: (
    visitId: string,
    designId: string,
    version: number,
    list: readonly { path: string; valueTicks: number; accuracy: 'accurate' | 'approximate' }[],
  ) =>
    json(visitId, 'Measures', 'PUT', `/field/designs/${designId}/measures`, {
      version,
      measures: list,
    }),
  done: (visitId: string, d: Partial<VisitDone> & { at: string }) =>
    json(visitId, 'Done', 'POST', `/field/visits/${visitId}/done`, d),
};

/** The outbox, re-read every second while anything waits and on `online`/`visibilitychange`. */
export function useOutbox(): { items: readonly OutboxItem[]; stopped: DrainResult['stopped'] } {
  const queryClient = useQueryClient();
  const [list, setList] = useState<OutboxItem[]>([]);
  const count = useRef(0);
  const waiting = list.some((i) => i.status === 'pending' || i.status === 'sending');
  useEffect(() => {
    let live = true;
    const read = () => {
      void items().then((xs) => {
        if (!live) return;
        // Something was sent: the server's copy now has it.
        if (xs.length < count.current) void queryClient.invalidateQueries({ queryKey: ['field'] });
        count.current = xs.length;
        setList(xs);
      });
    };
    read();
    const timer = waiting ? setInterval(read, 1000) : undefined;
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', read);
    window.addEventListener('og-outbox', read);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('online', read);
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('og-outbox', read);
    };
  }, [waiting, queryClient]);
  return { items: list, stopped: lastStop };
}

// Owner side (lane D's settings, visit dialog and costing).
export const fieldSettingsQuery = queryOptions({
  queryKey: ['settings', 'field'],
  queryFn: () => apiFetch('/settings/field', { schema: FieldSettingsSchema }),
});
export const fieldSettingsApi = {
  save: (body: FieldSettings) =>
    apiFetch('/settings/field', { method: 'PUT', body, schema: FieldSettingsSchema }),
};
export const devicesQuery = (crewId: string) =>
  queryOptions({
    queryKey: ['crew', crewId, 'devices'],
    queryFn: () =>
      apiFetch(`/crew-members/${crewId}/devices`, { schema: FieldDeviceSchema.array() }),
  });
export const devicesApi = {
  pair: (crewId: string) =>
    apiFetch(`/crew-members/${crewId}/devices`, {
      method: 'POST',
      body: {},
      schema: PairingLinkSchema,
    }),
  revoke: (deviceId: string) => apiFetch(`/field-devices/${deviceId}`, { method: 'DELETE' }),
};
export const timeLogsQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['jobs', jobId, 'time-logs'],
    queryFn: () => apiFetch(`/jobs/${jobId}/time-logs`, { schema: TimeLogSchema.array() }),
  });
export const timeLogsApi = {
  update: (id: string, body: TimeLogEdit) =>
    apiFetch(`/time-logs/${id}`, { method: 'PUT', body, schema: TimeLogSchema }),
};
export const visitFieldQuery = (visitId: string) =>
  queryOptions({
    queryKey: ['visits', visitId, 'field'],
    queryFn: () => apiFetch(`/visits/${visitId}/field`, { schema: VisitFieldReportSchema }),
  });

/** POST /field/pair (pre-session: no CSRF yet). */
export const pairApi = {
  pair: (token: string) =>
    apiFetch('/field/pair', { method: 'POST', body: { token }, schema: PairedSchema }),
};
