import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './shared/db/test-db.js';
import { unavailablePdf } from './shared/pdf/pdf-renderer.js';
import { createFsStorage } from './shared/storage/object-storage.js';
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

  it('GET /readyz → 200 {db, storage, pdf} all ok, without a session', async () => {
    const r = await t.app.inject('/readyz');
    expect([r.statusCode, r.json()]).toEqual([200, { db: 'ok', storage: 'ok', pdf: 'ok' }]);
  });

  it('/readyz → 503 with storage:error when the files root is read-only', async () => {
    const readOnly = await mkdtemp(join(tmpdir(), 'og-readonly-'));
    await chmod(readOnly, 0o500);
    const ro = await buildDbTestApp(db, { storage: createFsStorage(readOnly, Buffer.alloc(32)) });
    try {
      const r = await ro.app.inject('/readyz');
      expect([r.statusCode, r.json()]).toEqual([503, { db: 'ok', storage: 'error', pdf: 'ok' }]);
    } finally {
      await ro.close();
      await rm(readOnly, { recursive: true, force: true });
    }
  });

  it('/readyz reports pdf error and 503 when the renderer cannot ping', async () => {
    const noPdf = await buildDbTestApp(db, { pdf: unavailablePdf });
    try {
      const r = await noPdf.app.inject('/readyz');
      expect([r.statusCode, r.json()]).toEqual([503, { db: 'ok', storage: 'ok', pdf: 'error' }]);
    } finally {
      await noPdf.close();
    }
  });
});
