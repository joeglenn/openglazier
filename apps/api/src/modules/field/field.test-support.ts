import { randomUUID } from 'node:crypto';
import {
  addDays,
  zonedParts,
  zonedToUtc,
  type CrewMember,
  type Job,
  type Visit,
  type WorkOrder,
} from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  authOf,
  buildDbTestApp,
  completeSetup,
  type Auth,
  type DbTestApp,
} from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { first, ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import type { RoutingService } from '../scheduling/index.js';
import { createDeviceService } from './devices.js';

export { codeOf, first } from '../sales/sales.test-support.js';

/** The shower module's inline door + panel template: glass, hardware and opening measures. */
export const SHOWER_BODY = {
  moduleId: 'shower',
  name: 'Door + panel',
  input: first(DESIGN_MODULES.shower.templates().filter((x) => x.id === 'door-panel')).input,
} as const;

// SYNTHETIC: every drive is 10 min, so no test reaches a routing service.
const routing: RoutingService = {
  minutes: () => Promise.resolve({ minutes: 10, source: 'straight-line' }),
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** The real app on a test database with a clock the test moves. */
export async function fieldApp(start = new Date()) {
  const db: TestDb = await startTestDb();
  const clock = { now: start };
  const t: DbTestApp = await buildDbTestApp(db, { clock: () => clock.now, routing });
  const owner = await completeSetup(t);
  const api = ownerClient(t, owner);
  await seedSampleCatalog(db.prisma);
  const tz = (await db.prisma.companyProfile.findFirst())?.timezone ?? 'America/Edmonton';
  /** The company-local date `n` days from the clock's today. */
  const day = (n = 0) => addDays(zonedParts(clock.now, tz).date, n);
  const devices = createDeviceService({ prisma: db.prisma, clock: () => clock.now });

  /** An HTTP client for one principal; writes carry a fresh Idempotency-Key unless one is given. */
  const client = (auth: Auth) => ({
    auth,
    req: (method: Method, url: string, payload?: object, headers: Record<string, string> = {}) =>
      t.app.inject({
        method,
        url,
        cookies: auth.cookies,
        headers: {
          ...auth.headers,
          ...(method === 'GET' ? {} : { 'idempotency-key': randomUUID() }),
          ...headers,
        },
        ...(payload === undefined ? {} : { payload }),
      }),
  });

  /** Pairs a phone for `crewMemberId` over HTTP, as the pairing page would. */
  async function pair(crewMemberId: string, ip = '10.0.0.9'): Promise<Auth> {
    const { url } = await devices.pairingLink(crewMemberId, 'http://localhost');
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/field/pair',
      headers: { 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 7)' },
      payload: { token: url.split('#')[1] ?? '' },
    });
    if (res.statusCode !== 200) throw new Error(`pair failed: ${res.body}`);
    return authOf(res);
  }

  const crew = (name: string) =>
    api.post<CrewMember>('/api/crew-members', { name, color: '#1c7ed6' });

  /**
   * A SYNTHETIC job (one item per design body, or a plain item for `null`), a work order over
   * every item, and a 3 h visit booked at `time` on local day `dayOffset`.
   */
  async function visitFor(
    crewMemberIds: readonly string[],
    o: {
      dayOffset?: number;
      time?: string;
      bodies?: readonly (object | null)[];
      kind?: 'measure' | 'install' | 'service';
      notes?: string;
    } = {},
  ) {
    const c = await seedCustomer(db.prisma, { phoneE164: '+14035550100' });
    const site = await db.prisma.site.create({
      data: { customerId: c.id, address: '1 Example Ave, Calgary AB', accessNotes: 'Side gate' },
    });
    const job = await api.post<Job>('/api/jobs', {
      customerId: c.id,
      siteId: site.id,
      title: 'Ensuite',
    });
    const items: { id: string; designId: string | null }[] = [];
    for (const [i, body] of (o.bodies ?? [SHOWER_BODY]).entries()) {
      const designId =
        body === null ? null : (await api.post<{ id: string }>('/api/designs', body)).id;
      items.push(
        await api.post(`/api/jobs/${job.id}/items`, {
          description: `Item ${String(i + 1)}`,
          designId,
        }),
      );
    }
    const wo = await api.post<WorkOrder>(`/api/jobs/${job.id}/work-orders`, {
      kind: o.kind ?? 'install',
      notes: o.notes ?? '',
    });
    const date = day(o.dayOffset ?? 0);
    const startsAt = zonedToUtc(date, o.time ?? '09:00', tz);
    const visit = await api.post<Visit>(`/api/work-orders/${wo.id}/visits`, {
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 3 * 3_600_000).toISOString(),
      crewMemberIds,
    });
    return { job, items, wo, visit };
  }

  return {
    db,
    t,
    clock,
    owner,
    api,
    devices,
    client,
    pair,
    crew,
    tz,
    day,
    visitFor,
    async close() {
      await t.close();
      await db.stop();
    },
  };
}
export type FieldApp = Awaited<ReturnType<typeof fieldApp>>;
