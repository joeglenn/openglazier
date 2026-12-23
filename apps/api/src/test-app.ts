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
import type { TestDb } from './shared/db/test-db.js';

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
      await rm(root, { recursive: true, force: true });
    },
  };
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
