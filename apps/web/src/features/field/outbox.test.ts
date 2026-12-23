import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tx } from './idb.js';
import {
  StorageFullError,
  discard,
  drain,
  enqueue,
  ensureRoom,
  items,
  loadSnapshot,
  retry,
  saveSnapshot,
  setCsrf,
  type OutboxItem,
} from './outbox.js';
import { uuid } from './uuid.js';

interface Sent {
  url: string;
  method: string;
  headers: Headers;
  body: BodyInit | null | undefined;
}
/** The `body` field of a JSON note request. */
const text = (r: Sent) => (JSON.parse(r.body as string) as { body: string }).body;
type Answer = Response | Error;

const problem = (status: number, code: string) =>
  new Response(
    JSON.stringify({
      type: 'about:blank',
      title: code,
      status,
      code,
      detail: `${code} detail`,
      instance: '/x',
      errors: [],
      traceId: 't',
    }),
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

/** A fake fetch that records requests and answers each with `answer(request)`. */
function fakeFetch(answer: (r: Sent) => Answer = () => new Response(null, { status: 201 })) {
  const sent: Sent[] = [];
  const fetch = vi.fn((url: URL, init?: RequestInit) => {
    const r: Sent = {
      url: url.toString(),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body,
    };
    sent.push(r);
    const a = answer(r);
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, sent };
}

const note = (visitId: string, text = 'hi', id = uuid()) =>
  enqueue({
    id,
    visitId,
    label: 'Note',
    method: 'POST',
    path: `/field/visits/${visitId}/notes`,
    body: { json: { body: text } },
  });

const V1 = '00000000-0000-4000-8000-000000000001';
const V2 = '00000000-0000-4000-8000-000000000002';

beforeEach(async () => {
  for (const s of ['outbox', 'snapshots', 'meta']) await tx(s, 'readwrite', (o) => o.clear());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('field outbox', () => {
  it('drains FIFO and deletes each item on 2xx; every request carries its id as Idempotency-Key and the CSRF header', async () => {
    await setCsrf('csrf-1');
    await note(V1, 'first');
    await note(V2, 'second');
    await note(V1, 'third');
    const queued = await items();
    const { fetch, sent } = fakeFetch();

    expect(await drain({ fetch })).toEqual({ sent: 3, waiting: 0, stopped: 'done' });
    expect(sent.map(text)).toEqual(['first', 'second', 'third']);
    expect(sent.map((r) => r.headers.get('idempotency-key'))).toEqual(queued.map((i) => i.id));
    for (const r of sent) {
      expect(r.method).toBe('POST');
      expect(r.headers.get('x-csrf-token')).toBe('csrf-1');
      expect(r.headers.get('content-type')).toBe('application/json');
      expect(new URL(r.url).pathname).toMatch(/^\/api\/field\/visits\/.+\/notes$/);
    }
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.credentials).toBe('include');
    expect(await items()).toEqual([]);
  });

  it('a photo goes as multipart: its form fields plus the blob as `file`', async () => {
    // Node's structuredClone (used by fake-indexeddb) turns a jsdom Blob into {}; browsers keep Blobs.
    vi.stubGlobal('structuredClone', <T>(v: T) => v);
    await enqueue({
      id: uuid(),
      visitId: V1,
      label: 'Photo (after)',
      method: 'POST',
      path: `/field/visits/${V1}/photos`,
      body: {
        form: { body: 'after', attachmentTags: 'after' },
        file: new Blob(['jpg'], { type: 'image/jpeg' }),
      },
    });
    const { fetch, sent } = fakeFetch();
    await drain({ fetch });
    const form = sent[0]?.body;
    expect(form).toBeInstanceOf(FormData);
    expect((form as FormData).get('attachmentTags')).toBe('after');
    expect((form as FormData).get('file')).toBeInstanceOf(Blob);
    expect(sent[0]?.headers.has('content-type')).toBe(false);
  });

  it('a lost response: the first send commits on the fake server then throws; the next drain resends the same key; the fake server stores one note (Review Focus 4)', async () => {
    const stored = new Map<string, unknown>();
    let lose = true;
    const { fetch, sent } = fakeFetch((r) => {
      stored.set(r.headers.get('idempotency-key') ?? '', r.body);
      if (lose) {
        lose = false;
        return new TypeError('Failed to fetch');
      }
      return new Response(null, { status: 201 });
    });
    await note(V1);
    expect((await drain({ fetch })).stopped).toBe('offline');
    expect(await drain({ fetch, now: () => Date.now() + 3_600_000 })).toEqual({
      sent: 1,
      waiting: 0,
      stopped: 'done',
    });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.headers.get('idempotency-key')).toBe(sent[1]?.headers.get('idempotency-key'));
    expect(stored.size).toBe(1);
  });

  it('network error → backoff, item stays pending; 401 → stopped "signed-out", nothing removed', async () => {
    await note(V1);
    await note(V1);
    const t0 = 1_000_000;
    const down = fakeFetch(() => new TypeError('offline'));
    expect(await drain({ fetch: down.fetch, now: () => t0 })).toEqual({
      sent: 0,
      waiting: 2,
      stopped: 'offline',
    });
    const [first] = await items();
    expect(first).toMatchObject({ status: 'pending', attempts: 1 });
    // 2^1 s ± 20 %
    expect(first?.nextAt).toBeGreaterThanOrEqual(t0 + 1600);
    expect(first?.nextAt).toBeLessThanOrEqual(t0 + 2400);
    // Not due yet: nothing is sent, the later item waits behind it.
    expect(await drain({ fetch: down.fetch, now: () => t0 + 1000 })).toMatchObject({ sent: 0 });
    expect(down.sent).toHaveLength(1);

    const out = fakeFetch(() => problem(401, 'UNAUTHENTICATED'));
    expect(await drain({ fetch: out.fetch, now: () => t0 + 10_000 })).toEqual({
      sent: 0,
      waiting: 2,
      stopped: 'signed-out',
    });
    expect((await items()).map((i) => i.status)).toEqual(['pending', 'pending']);
  });

  it('5xx and 429 back off like a network error; backoff is capped at 300 s', async () => {
    await note(V1);
    let now = 0;
    for (const status of [503, 429]) {
      const { fetch } = fakeFetch(() => problem(status, 'X'));
      now += 1e9;
      expect((await drain({ fetch, now: () => now })).stopped).toBe('offline');
    }
    expect((await items())[0]).toMatchObject({ status: 'pending', attempts: 2 });

    await tx('outbox', 'readwrite', (s) => s.clear());
    await tx('outbox', 'readwrite', (s) => s.put(itemWith({ attempts: 20 })));
    const { fetch } = fakeFetch(() => new TypeError('x'));
    await drain({ fetch, now: () => 0 });
    const capped = (await items())[0];
    expect(capped?.attempts).toBe(21);
    expect(capped?.nextAt).toBeGreaterThanOrEqual(240_000);
    expect(capped?.nextAt).toBeLessThanOrEqual(360_000);
  });

  it('409 CONFLICT → conflict and the later same-visit items wait; another visit’s items still go', async () => {
    await note(V1, 'measure');
    await note(V1, 'later same visit');
    await note(V2, 'other visit');
    const { fetch, sent } = fakeFetch((r) =>
      text(r) === 'measure' ? problem(409, 'CONFLICT') : new Response(null, { status: 201 }),
    );
    expect(await drain({ fetch })).toEqual({ sent: 1, waiting: 2, stopped: 'done' });
    expect(sent.map((r) => text(r))).toEqual(['measure', 'other visit']);
    const [conflict, waiting] = await items();
    expect(conflict).toMatchObject({
      status: 'conflict',
      error: { status: 409, code: 'CONFLICT', detail: 'CONFLICT detail' },
    });
    expect(waiting?.status).toBe('pending');

    // "Use mine" / retry: back to pending and sent on the next drain.
    await retry(conflict?.id ?? '');
    const ok = fakeFetch();
    expect(await drain({ fetch: ok.fetch })).toEqual({ sent: 2, waiting: 0, stopped: 'done' });
  });

  it('409 ILLEGAL_TRANSITION → dropped (Review Focus 7); other 4xx → failed; discard removes', async () => {
    await note(V1, 'done');
    await note(V2, 'bad');
    const { fetch } = fakeFetch((r) =>
      text(r) === 'done' ? problem(409, 'ILLEGAL_TRANSITION') : problem(400, 'VALIDATION'),
    );
    expect(await drain({ fetch })).toEqual({ sent: 0, waiting: 1, stopped: 'done' });
    const [dropped, failed] = await items();
    expect(dropped).toMatchObject({ status: 'dropped', error: { code: 'ILLEGAL_TRANSITION' } });
    expect(failed).toMatchObject({ status: 'failed', error: { status: 400, code: 'VALIDATION' } });
    // A dropped item is never sent again.
    const again = fakeFetch();
    await drain({ fetch: again.fetch });
    expect(again.sent).toHaveLength(0);
    await discard(dropped?.id ?? '');
    expect((await items()).map((i) => i.id)).toEqual([failed?.id]);
  });

  it('a drain while another holds the Web Lock sends nothing and reports the queue', async () => {
    await note(V1);
    const request = vi.fn((_n: string, _o: LockOptions, cb: (l: Lock | null) => unknown) =>
      cb(null),
    );
    vi.stubGlobal('navigator', { locks: { request } });
    const { fetch, sent } = fakeFetch();
    expect(await drain({ fetch })).toEqual({ sent: 0, waiting: 1, stopped: 'done' });
    expect(sent).toHaveLength(0);
    expect(request.mock.calls[0]?.[1]).toEqual({ ifAvailable: true });
  });

  it('items survive a reopened database (reload)', async () => {
    await note(V1, 'kept');
    // A reload is a fresh module and a fresh connection on the same database.
    vi.resetModules();
    const fresh = await import('./outbox.js');
    const list = await fresh.items();
    expect(list).toHaveLength(1);
    expect(list[0]?.body).toEqual({ json: { body: 'kept' } });
  });

  it('ensureRoom throws StorageFullError when estimate leaves less than 2 × size + 20 MB; snapshots older than 2 days are evicted, outbox never (Review Focus 8)', async () => {
    const MB = 1024 * 1024;
    const estimate = vi.fn(() => Promise.resolve({ quota: 100 * MB, usage: 70 * MB }));
    vi.stubGlobal('navigator', { storage: { estimate } });
    await expect(ensureRoom(5 * MB)).resolves.toBeUndefined(); // 30 ≥ 10 + 20
    await expect(ensureRoom(5 * MB + 1)).rejects.toBeInstanceOf(StorageFullError);
    vi.unstubAllGlobals();

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    await note(V1, 'old item');
    await saveSnapshot('visit:old', { a: 1 });
    vi.setSystemTime(2 * 86_400_000 - 1);
    await saveSnapshot('visit:recent', { b: 2 });
    vi.setSystemTime(2 * 86_400_000 + 1);
    await saveSnapshot('visit:new', { c: 3 });
    expect(await loadSnapshot('visit:old')).toBeUndefined();
    expect(await loadSnapshot('visit:recent')).toEqual({ b: 2 });
    expect(await loadSnapshot('visit:new')).toEqual({ c: 3 });
    expect(await items()).toHaveLength(1);
  });

  it('a QuotaExceededError on write becomes StorageFullError and keeps the queue', async () => {
    await note(V1);
    // A full disk aborts the transaction with a QuotaExceededError (fake-indexeddb's internal _abort does the same).
    const put = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
    ) {
      (this.transaction as unknown as { _abort: (name: string) => void })._abort(
        'QuotaExceededError',
      );
      return {} as IDBRequest<IDBValidKey>;
    });
    await expect(note(V1)).rejects.toBeInstanceOf(StorageFullError);
    put.mockRestore();
    expect(await items()).toHaveLength(1);
  });

  it('uuid() is a v4 uuid and works without crypto.randomUUID', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const ids = Array.from({ length: 200 }, uuid);
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(200);
  });
});

function itemWith(o: Partial<OutboxItem>): OutboxItem {
  return {
    id: uuid(),
    seq: 1,
    visitId: V2,
    label: 'Note',
    method: 'POST',
    path: `/field/visits/${V2}/notes`,
    body: { json: { body: 'x' } },
    status: 'pending',
    attempts: 0,
    nextAt: 0,
    error: null,
    ...o,
  };
}
