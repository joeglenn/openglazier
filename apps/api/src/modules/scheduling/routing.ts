import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

/** RoutingService port (spec §2.4): drive minutes between two points. */
export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

export interface RoutingService {
  minutes(
    from: LatLng,
    to: LatLng,
    at: Date,
  ): Promise<{ minutes: number; source: 'ors' | 'straight-line' }>;
}

const EARTH_KM = 6371;
const ROAD_FACTOR = 1.35;
const KMH = 50;
const HOUR_MS = 3_600_000;
const BACKOFF_MS = 5 * 60_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle km × 1.35 at 50 km/h, rounded up (spec §2.4). */
export function straightLineMinutes(a: LatLng, b: LatLng): number {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  const km = 2 * EARTH_KM * Math.asin(Math.sqrt(h));
  return Math.ceil(((km * ROAD_FACTOR) / KMH) * 60);
}

const OrsDirections = z.object({
  routes: z.array(z.object({ summary: z.object({ duration: z.number().nonnegative() }) })).min(1),
});

/**
 * OpenRouteService directions (`POST <base>/v2/directions/driving-car`, the api.heigit.org host
 * since api.openrouteservice.org was retired), else the straight line: without a key, or when ORS
 * fails, times out or answers nonsense.
 */
export function createRoutingService(o: {
  apiKey: string | null;
  baseUrl: string;
  fetch?: typeof fetch;
  log: { warn(obj: object, msg: string): void };
}): RoutingService {
  const doFetch = o.fetch ?? fetch;
  // shortcut: in-memory cache, lost on restart; move to a table if the free tier's daily quota bites.
  const cache = new Map<string, number>();
  let backoffUntil = 0;
  let warnedAt = -Infinity;

  async function ors(key: string, from: LatLng, to: LatLng): Promise<number> {
    const call = () =>
      doFetch(`${o.baseUrl}/v2/directions/driving-car`, {
        method: 'POST',
        headers: {
          authorization: key,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          coordinates: [
            [from.lng, from.lat],
            [to.lng, to.lat],
          ],
        }),
        signal: AbortSignal.timeout(10_000),
      });
    let res = await call();
    if (res.status === 429 || res.status >= 500) {
      const wait = Number(res.headers.get('retry-after') ?? 1);
      await sleep(Math.min(Number.isFinite(wait) ? wait : 1, 10) * 1000);
      res = await call();
    }
    if (!res.ok) throw new Error(`ORS answered ${String(res.status)}`);
    const body = OrsDirections.parse(await res.json());
    return Math.ceil((body.routes[0]?.summary.duration ?? 0) / 60);
  }

  return {
    async minutes(from, to, at) {
      const straight = { minutes: straightLineMinutes(from, to), source: 'straight-line' as const };
      const now = Date.now();
      if (o.apiKey === null || now < backoffUntil) return straight;
      const key = `${String(from.lat)},${String(from.lng)}|${String(to.lat)},${String(to.lng)}|${String(Math.floor(at.getTime() / HOUR_MS))}`;
      const hit = cache.get(key);
      if (hit !== undefined) return { minutes: hit, source: 'ors' };
      try {
        const minutes = await ors(o.apiKey, from, to);
        cache.set(key, minutes);
        return { minutes, source: 'ors' };
      } catch (err) {
        backoffUntil = now + BACKOFF_MS;
        if (now - warnedAt >= HOUR_MS) {
          warnedAt = now;
          o.log.warn({ err }, 'OpenRouteService failed; using straight-line drive times');
        }
        return straight;
      }
    },
  };
}
