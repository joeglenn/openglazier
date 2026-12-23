import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { partsForRole } from './roles.js';
import { createCpuPool } from './shared/cpu/cpu-pool.js';
import { createPrisma } from './shared/db/prisma.js';
import { createQueues } from './shared/jobs/job-queue.js';
import { startWorkers } from './shared/jobs/workers.js';
import { shutdown } from './shutdown.js';

/** Composition root: every dependency is built here, by hand, and nowhere else. */
const config = loadConfig(process.env);
const log = pino({ level: config.logLevel });
const prisma = createPrisma(config.databaseUrl);
const boss = new PgBoss({ connectionString: config.databaseUrl, max: 4 });
boss.on('error', (err) => {
  log.error({ err }, 'pg-boss error');
});
await boss.start();
await createQueues(boss);

const cpu = createCpuPool({ maxThreads: config.cpuPoolThreads });

const parts = partsForRole(config.role);
const app = parts.http ? await buildApp({ config, log }) : undefined;
if (parts.workers) await startWorkers(boss, {});

let stopping = false;
function stop(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  shutdown({ app, boss, cpu, prisma }).then(
    () => process.exit(0),
    (err: unknown) => {
      log.error({ err }, 'shutdown failed');
      process.exit(1);
    },
  );
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

// Loopback only: Caddy (image) or Vite (dev) is the only client (spec §2.7).
await app?.listen({ host: '127.0.0.1', port: config.port });
log.info({ role: config.role }, 'started');
