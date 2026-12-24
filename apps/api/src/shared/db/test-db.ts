import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { PrismaClient } from '@prisma/client';
import { createPrisma } from './prisma.js';

export interface TestDb {
  readonly url: string;
  readonly prisma: PrismaClient;
  /** For tests that need the server itself (pg_dump and restore). */
  readonly container: StartedPostgreSqlContainer;
  stop(): Promise<void>;
}

const API_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** A fresh, migrated Postgres 16 for one test file. */
export async function startTestDb(): Promise<TestDb> {
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withLabels({ 'og-test': 'phase1' })
    .start();
  const url = container.getConnectionUri();
  await promisify(execFile)(join(API_ROOT, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: url },
  });
  const prisma = createPrisma(url);
  return {
    url,
    prisma,
    container,
    async stop() {
      await prisma.$disconnect();
      await container.stop();
    },
  };
}
