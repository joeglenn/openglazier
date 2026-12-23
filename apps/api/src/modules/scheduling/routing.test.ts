import { describe, expect, it } from 'vitest';
import { createRoutingService, straightLineMinutes, type LatLng } from './routing.js';

const A: LatLng = { lat: 51, lng: -114 };
const B: LatLng = { lat: 51.27, lng: -114 };
const AT = new Date('2027-01-12T16:00:00.000Z');
const BASE = 'https://routing.example.com/openrouteservice';
const quiet = { warn: () => undefined };

/** A fetch that answers each call with the next response and records what it was asked. */
function fakeFetch(...answers: (() => Response)[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch: typeof globalThis.fetch = (url, init) => {
    calls.push({ url: typeof url === 'string' ? url : 'not a string', init });
    const next = answers[calls.length - 1] ?? answers.at(-1);
    return next === undefined ? Promise.reject(new Error('no answer')) : Promise.resolve(next());
  };
  return { calls, fetch };
}
const route = (seconds: number) => () =>
  Response.json({ routes: [{ summary: { duration: seconds } }] });

describe('routing', () => {
  it('straight line: (51.0, −114.0) → (51.27, −114.0) is 30.02 km → 49 min', () => {
    // 30.0225 km × 1.35 / 50 km/h = 48.6 min, rounded up.
    expect(straightLineMinutes(A, B)).toBe(49);
    expect(straightLineMinutes(A, A)).toBe(0);
  });

  it('ORS: duration 1500 s → 25 min from the fake fetch; a second call in the same hour is cached', async () => {
    const f = fakeFetch(route(1500));
    const r = createRoutingService({ apiKey: 'k', baseUrl: BASE, fetch: f.fetch, log: quiet });
    expect(await r.minutes(A, B, AT)).toEqual({ minutes: 25, source: 'ors' });
    expect(await r.minutes(A, B, new Date(AT.getTime() + 59 * 60_000))).toEqual({
      minutes: 25,
      source: 'ors',
    });
    expect(f.calls.map((c) => c.url)).toEqual([`${BASE}/v2/directions/driving-car`]);
    const init = f.calls[0]?.init;
    expect(new Headers(init?.headers).get('authorization')).toBe('k');
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual({
      coordinates: [
        [-114, 51],
        [-114, 51.27],
      ],
    });
  });

  it('no key, a 500 or an unparsable body → the straight-line answer', async () => {
    const none = fakeFetch(route(1500));
    const off = createRoutingService({
      apiKey: null,
      baseUrl: BASE,
      fetch: none.fetch,
      log: quiet,
    });
    expect(await off.minutes(A, B, AT)).toEqual({ minutes: 49, source: 'straight-line' });
    expect(none.calls).toEqual([]);

    const down = fakeFetch(() => new Response('oops', { status: 500 }));
    const warned: unknown[] = [];
    const r = createRoutingService({
      apiKey: 'k',
      baseUrl: BASE,
      fetch: down.fetch,
      log: { warn: (o) => warned.push(o) },
    });
    expect(await r.minutes(A, B, AT)).toEqual({ minutes: 49, source: 'straight-line' });
    expect(down.calls).toHaveLength(2); // one retry
    // Backs off after a failure, so an outage does not cost a timeout per pair; logged once.
    expect(await r.minutes(B, A, AT)).toEqual({ minutes: 49, source: 'straight-line' });
    expect([down.calls.length, warned.length]).toEqual([2, 1]);

    const junk = fakeFetch(() => Response.json({ routes: [] }));
    const j = createRoutingService({ apiKey: 'k', baseUrl: BASE, fetch: junk.fetch, log: quiet });
    expect(await j.minutes(A, B, AT)).toEqual({ minutes: 49, source: 'straight-line' });
  });

  it('a 429 is retried once after Retry-After', async () => {
    const f = fakeFetch(
      () => new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      route(600),
    );
    const r = createRoutingService({ apiKey: 'k', baseUrl: BASE, fetch: f.fetch, log: quiet });
    expect(await r.minutes(A, B, AT)).toEqual({ minutes: 10, source: 'ors' });
  });

  it.skipIf(!process.env['ORS_API_KEY'])(
    'roadmap exit: two public points about 35 km apart by highway are 20–35 min through ORS',
    async () => {
      const r = createRoutingService({
        apiKey: process.env['ORS_API_KEY'] ?? null,
        baseUrl: 'https://api.heigit.org/openrouteservice',
        log: quiet,
      });
      const m = await r.minutes(
        { lat: 51.0453, lng: -114.0581 },
        { lat: 51.2917, lng: -114.0144 },
        new Date(),
      );
      expect(m.source).toBe('ors');
      expect(m.minutes).toBeGreaterThanOrEqual(20);
      expect(m.minutes).toBeLessThanOrEqual(35);
    },
  );
});
