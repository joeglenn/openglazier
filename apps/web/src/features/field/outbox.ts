import { toApiError } from '../../api/client.js';
import { tx } from './idb.js';

/** One queued field write. Runs in the page and in the service worker (no document, no window). */
export interface OutboxItem {
  /** Also the Idempotency-Key. */
  readonly id: string;
  /** FIFO order. */
  readonly seq: number;
  readonly visitId: string;
  /** "Note", "Photo (after)", "Clock out 16:05". */
  readonly label: string;
  readonly method: 'POST' | 'PUT';
  /** Under /api, e.g. "/field/visits/<id>/notes". */
  readonly path: string;
  readonly body:
    | { readonly json: unknown }
    | { readonly form: Readonly<Record<string, string>>; readonly file: Blob };
  status: 'pending' | 'sending' | 'failed' | 'conflict' | 'dropped';
  attempts: number;
  /** Epoch ms. */
  nextAt: number;
  error: { readonly status: number; readonly code: string; readonly detail: string } | null;
}

export interface DrainResult {
  readonly sent: number;
  readonly waiting: number;
  readonly stopped: 'done' | 'offline' | 'signed-out';
}

export class StorageFullError extends Error {
  constructor(options?: ErrorOptions) {
    super('Phone storage is full: sync or free some space', options);
    this.name = 'StorageFullError';
  }
}

const isQuota = (e: unknown) => e instanceof DOMException && e.name === 'QuotaExceededError';
const DAY = 86_400_000;
const MB = 1024 * 1024;

export async function enqueue(
  i: Omit<OutboxItem, 'seq' | 'status' | 'attempts' | 'nextAt' | 'error'>,
): Promise<void> {
  try {
    await tx('outbox', 'readwrite', (s) => {
      // seq from the store, not the clock: a phone clock that jumps back must not reorder the queue.
      const last = s.index('seq').openCursor(null, 'prev');
      last.onsuccess = () => {
        const seq = ((last.result?.value as OutboxItem | undefined)?.seq ?? 0) + 1;
        const item: OutboxItem = {
          ...i,
          seq,
          status: 'pending',
          attempts: 0,
          nextAt: 0,
          error: null,
        };
        s.add(item);
      };
      return last;
    });
  } catch (e) {
    throw isQuota(e) ? new StorageFullError({ cause: e }) : e;
  }
}

export function items(): Promise<OutboxItem[]> {
  return tx('outbox', 'readonly', (s) => s.index('seq').getAll() as IDBRequest<OutboxItem[]>);
}

const put = (item: OutboxItem) => tx('outbox', 'readwrite', (s) => s.put(item));

/** Back to pending and due now (failed/conflict after "Use mine", or "Sync now"). */
export async function retry(id: string): Promise<void> {
  const item = await tx(
    'outbox',
    'readonly',
    (s) => s.get(id) as IDBRequest<OutboxItem | undefined>,
  );
  if (item !== undefined) await put({ ...item, status: 'pending', nextAt: 0, error: null });
}

export async function discard(id: string): Promise<void> {
  await tx('outbox', 'readwrite', (s) => s.delete(id));
}

/** The service worker can't read cookies, so the page stores the CSRF value for drain. */
export async function setCsrf(token: string): Promise<void> {
  await tx('meta', 'readwrite', (s) => s.put({ key: 'csrf', value: token }));
}

/** Sends due items one at a time in seq order. Network error/5xx/429 → backoff 2^attempts s (max 300 s, ±20 %), stop.
 *  401 → stop, keep everything ('signed-out'). 409 ILLEGAL_TRANSITION → 'dropped' (shown once). 409 CONFLICT → 'conflict'.
 *  Other 4xx → 'failed'. 2xx → deleted. An item whose earlier same-visit item is failed/conflict waits behind it. */
export function drain(
  o: { readonly fetch?: typeof fetch; readonly now?: () => number } = {},
): Promise<DrainResult> {
  const run = () => drainOnce(o.fetch ?? fetch, o.now ?? Date.now);
  // Without Web Locks (plain HTTP) two tabs may send one item twice; the Idempotency-Key makes that harmless.
  if (!('locks' in navigator)) return run();
  // ifAvailable: a drain already running (maybe stuck on a slow upload) is not queued behind; it reports the queue.
  return navigator.locks.request('og-field-drain', { ifAvailable: true }, async (lock) =>
    lock === null ? { sent: 0, waiting: (await waiting()).length, stopped: 'done' } : run(),
  );
}

const waiting = async () => (await items()).filter((i) => i.status !== 'dropped');

async function drainOnce(send: typeof fetch, now: () => number): Promise<DrainResult> {
  const meta = await tx(
    'meta',
    'readonly',
    (s) => s.get('csrf') as IDBRequest<{ value: string } | undefined>,
  );
  const queue = await items();
  const blocked = new Set<string>();
  let sent = 0;
  let dropped = 0;
  const result = (stopped: DrainResult['stopped']): DrainResult => ({
    sent,
    waiting: queue.filter((i) => i.status !== 'dropped').length - sent - dropped,
    stopped,
  });

  for (const item of queue) {
    if (item.status === 'dropped') continue;
    if (item.status === 'failed' || item.status === 'conflict' || blocked.has(item.visitId)) {
      blocked.add(item.visitId);
      continue;
    }
    // FIFO: a later item never overtakes one still in backoff.
    if (item.nextAt > now()) return result('done');

    const headers = new Headers({
      accept: 'application/json, application/problem+json',
      'idempotency-key': item.id,
    });
    if (meta !== undefined) headers.set('x-csrf-token', meta.value);
    let body: BodyInit;
    if ('json' in item.body) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(item.body.json);
    } else {
      const form = new FormData();
      for (const [k, v] of Object.entries(item.body.form)) form.append(k, v);
      form.append('file', item.body.file);
      body = form;
    }

    await put({ ...item, status: 'sending' });
    let res: Response | undefined;
    try {
      res = await send(new URL(`/api${item.path}`, location.origin), {
        method: item.method,
        headers,
        body,
        credentials: 'include',
      });
    } catch {
      res = undefined;
    }

    if (res?.ok) {
      await discard(item.id);
      sent++;
      continue;
    }
    if (res === undefined || res.status >= 500 || res.status === 429) {
      const attempts = item.attempts + 1;
      const delay = Math.min(2 ** attempts, 300) * 1000 * (0.8 + Math.random() * 0.4);
      await put({ ...item, status: 'pending', attempts, nextAt: now() + delay });
      return result('offline');
    }
    if (res.status === 401) {
      await put({ ...item, status: 'pending' });
      return result('signed-out');
    }
    const { status, code, detail } = await toApiError(res);
    const next =
      status === 409 && code === 'ILLEGAL_TRANSITION'
        ? 'dropped'
        : status === 409 && code === 'CONFLICT'
          ? 'conflict'
          : 'failed';
    await put({ ...item, status: next, error: { status, code, detail } });
    if (next === 'dropped') dropped++;
    else blocked.add(item.visitId);
  }
  return result('done');
}

interface Snapshot {
  readonly key: string;
  readonly value: unknown;
  readonly savedAt: number;
}

/** Saves a visit bundle for offline reads and evicts snapshots older than 2 days (the outbox is never evicted). */
export async function saveSnapshot(key: string, value: unknown): Promise<void> {
  const now = Date.now();
  await tx('snapshots', 'readwrite', (s) => {
    s.put({ key, value, savedAt: now } satisfies Snapshot);
    const all = s.getAll() as IDBRequest<Snapshot[]>;
    all.onsuccess = () => {
      for (const old of all.result) if (old.savedAt < now - 2 * DAY) s.delete(old.key);
    };
    return all;
  });
}

export async function loadSnapshot<T>(key: string): Promise<T | undefined> {
  const s = await tx(
    'snapshots',
    'readonly',
    (st) => st.get(key) as IDBRequest<Snapshot | undefined>,
  );
  return s?.value as T | undefined;
}

/** Throws StorageFullError when navigator.storage says the blob won't fit (2 × size + 20 MB). */
export async function ensureRoom(bytes: number): Promise<void> {
  // Insecure contexts have no navigator.storage; a QuotaExceededError on write still maps to StorageFullError.
  if (!('storage' in navigator)) return;
  const { quota, usage } = await navigator.storage.estimate();
  if (quota === undefined) return;
  if (quota - (usage ?? 0) < 2 * bytes + 20 * MB) throw new StorageFullError();
}
