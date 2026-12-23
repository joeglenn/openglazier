import { randomUUID } from 'node:crypto';
import type { CrewMember } from '@openglazier/contracts';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  authOf,
  buildDbTestApp,
  completeSetup,
  type Auth,
  type DbTestApp,
} from '../../test-app.js';
import { ownerClient } from '../sales/sales.test-support.js';
import { createDeviceService } from './devices.js';

export { codeOf, first } from '../sales/sales.test-support.js';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** The real app on a test database with a clock the test moves. */
export async function fieldApp(start = new Date()) {
  const db: TestDb = await startTestDb();
  const clock = { now: start };
  const t: DbTestApp = await buildDbTestApp(db, { clock: () => clock.now });
  const owner = await completeSetup(t);
  const api = ownerClient(t, owner);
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
    async close() {
      await t.close();
      await db.stop();
    },
  };
}
export type FieldApp = Awaited<ReturnType<typeof fieldApp>>;
