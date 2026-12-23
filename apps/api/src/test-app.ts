import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { pino } from 'pino';
import { z } from 'zod';
import { buildApp, createServer, type AppDeps } from './app.js';
import { loadConfig } from './config.js';
import { createSessionStore } from './modules/account/sessions.js';
import { createSetupService } from './modules/account/setup.service.js';
import { createCpuPool } from './shared/cpu/cpu-pool.js';
import { deriveKey } from './shared/crypto.js';
import type { TestDb } from './shared/db/test-db.js';
import type { JobQueue, SendOptions } from './shared/jobs/job-queue.js';
import type { JobData, QueueName } from './shared/jobs/queues.js';
import { createFakePdfRenderer } from './shared/pdf/pdf-renderer.js';
import { createFsStorage } from './shared/storage/object-storage.js';

const KEY_HEX = 'ab'.repeat(32);
const silent = pino({ level: 'silent' });

/** A silent server for error-path tests: `/api/_echo`, `/api/_boom` and `/api/_typed`, no auth. */
export function buildTestApp(): FastifyInstance {
  const app = createServer(silent);
  app.post('/api/_echo', (req) => req.body);
  app.get('/api/_boom', () => {
    throw new Error('pg password=hunter2');
  });
  app
    .withTypeProvider<ZodTypeProvider>()
    .post(
      '/api/_typed',
      { schema: { body: z.object({ owner: z.object({ email: z.email() }) }) } },
      (req) => req.body,
    );
  return app;
}

export interface RecordingJobQueue extends JobQueue {
  readonly sent: { queue: QueueName; data: JobData[QueueName]; opts: SendOptions }[];
}

/** shortcut: ignores `tx`, so a send inside a transaction that later rolls back is still recorded. */
export function createRecordingJobQueue(): RecordingJobQueue {
  const sent: RecordingJobQueue['sent'] = [];
  return {
    sent,
    send(_tx, queue, data, opts = {}) {
      sent.push({ queue, data, opts });
      return Promise.resolve();
    },
  };
}

export interface DbTestApp {
  readonly app: FastifyInstance;
  /** Every route the app registered, HEAD included. */
  readonly routes: readonly { method: string; url: string }[];
  readonly deps: AppDeps;
  close(): Promise<void>;
}

/** The real app on a test database, with its own storage dir. */
export async function buildDbTestApp(
  db: TestDb,
  overrides: Partial<Omit<AppDeps, 'config'>> & { env?: Record<string, string> } = {},
): Promise<DbTestApp> {
  const root = await mkdtemp(join(tmpdir(), 'og-api-test-'));
  const { env = {}, ...rest } = overrides;
  const config = loadConfig({
    DATABASE_URL: db.url,
    APP_ENCRYPTION_KEY: KEY_HEX,
    STORAGE_FS_ROOT: root,
    ...env,
  });
  const deps: AppDeps = {
    config,
    log: silent,
    prisma: db.prisma,
    clock: () => new Date(),
    storage: createFsStorage(root, deriveKey(config.encryptionKey, 'storage-url')),
    dns: { resolve: () => Promise.resolve([]) },
    // Threads start on first use; they load worker.ts from source, so they need tsx.
    cpu:
      rest.cpu ??
      createCpuPool({ maxThreads: 2, execArgv: ['--import', import.meta.resolve('tsx')] }),
    jobs: createRecordingJobQueue(),
    pdf: createFakePdfRenderer(),
    ...rest,
  };
  const app = buildApp(deps);
  const routes: { method: string; url: string }[] = [];
  app.addHook('onRoute', (r) => {
    for (const method of [r.method].flat()) routes.push({ method, url: r.url });
  });
  await app.ready();
  return {
    app,
    routes,
    deps,
    async close() {
      await app.close();
      if (rest.cpu === undefined) await deps.cpu.destroy();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export const OWNER = { email: 'owner@example.com', password: 'correct horse battery' } as const;

export interface Auth {
  readonly cookies: Record<string, string>;
  readonly headers: { 'x-csrf-token': string };
}

/** The cookies and CSRF header a browser would send after `res`. */
export function authOf(res: { cookies: { name: string; value: string }[] }): Auth {
  const cookies = Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
  return { cookies, headers: { 'x-csrf-token': cookies['og_csrf'] ?? '' } };
}

/** Runs the real setup over HTTP and returns the owner's session. */
export async function completeSetup(
  t: DbTestApp,
  body: Record<string, unknown> = {},
): Promise<Auth> {
  const { prisma, clock } = t.deps;
  const setupToken = await createSetupService(
    prisma,
    createSessionStore(prisma),
    clock,
  ).ensureSetupToken();
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: { setupToken, owner: OWNER, ...body },
  });
  if (res.statusCode !== 201) throw new Error(`setup failed: ${res.body}`);
  return authOf(res);
}

/** Empties every account table, so each test starts unconfigured. */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`TRUNCATE users, sessions, login_attempts, company_profile, instance_settings, audit_log CASCADE`;
}

/** A finished setup with one owner, written straight to the database. */
export async function seedOwner(prisma: PrismaClient, email = 'owner@example.com'): Promise<void> {
  await prisma.user.create({ data: { email, passwordHash: 'unused' } });
  await prisma.instanceSettings.create({
    data: { setupCompletedAt: new Date(), setupTokenHash: '' },
  });
}
