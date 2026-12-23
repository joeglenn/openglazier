import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './shared/db/test-db.js';
import { buildDbTestApp, type DbTestApp } from './test-app.js';

let db: TestDb;
let t: DbTestApp;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('health', () => {
  it('GET /healthz → 200 {status:"ok"} without a session, even before setup', async () => {
    const r = await t.app.inject('/healthz');
    expect([r.statusCode, r.json()]).toEqual([200, { status: 'ok' }]);
  });
});
