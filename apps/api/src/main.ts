import { setTimeout as sleep } from 'node:timers/promises';
import { PgBoss } from 'pg-boss';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { LOGIN_WINDOW_MS } from './modules/account/auth.service.js';
import { runBackup } from './modules/account/backups.js';
import { opsCheck } from './modules/account/ops-check.js';
import { createDnsLookup } from './modules/account/domain-name.js';
import { createSessionStore } from './modules/account/sessions.js';
import { createSetupService } from './modules/account/setup.service.js';
import { createSendHandlers, sweepReminders } from './modules/comms/index.js';
import { createStripeGateway } from './modules/billing/index.js';
import { expireQuotes } from './modules/sales/index.js';
import { partsForRole } from './roles.js';
import { createCpuPool } from './shared/cpu/cpu-pool.js';
import { deriveKey } from './shared/crypto.js';
import { createPrisma } from './shared/db/prisma.js';
import { createLogger } from './shared/log.js';
import { createLogMailTransport } from './shared/mail/mail-transport.js';
import { createSmtpTransport } from './shared/mail/smtp.js';
import { createTwilioSms } from './shared/sms/twilio.js';
import { createJobQueue, createQueues } from './shared/jobs/job-queue.js';
import { startWorkers } from './shared/jobs/workers.js';
import { createChromiumPdfRenderer } from './shared/pdf/chromium.js';
import { unavailablePdf } from './shared/pdf/pdf-renderer.js';
import { createFsStorage } from './shared/storage/object-storage.js';
import { shutdown } from './shutdown.js';

/** Composition root: every dependency is built here, by hand, and nowhere else. */
const config = loadConfig(process.env);
const log = createLogger(config.logLevel);
const clock = () => new Date();
const prisma = createPrisma(config.databaseUrl);
const boss = new PgBoss({ connectionString: config.databaseUrl, max: 4 });
boss.on('error', (err) => {
  log.error({ err }, 'pg-boss error');
});
await boss.start();
await createQueues(boss);

const cpu = createCpuPool({ maxThreads: config.cpuPoolThreads });
const pdf = config.chromiumPath
  ? createChromiumPdfRenderer({
      executablePath: config.chromiumPath,
      pages: config.pdfPages,
      noSandbox: config.chromiumNoSandbox,
      log,
    })
  : unavailablePdf;

const parts = partsForRole(config.role);
const storage = createFsStorage(config.storageRoot, deriveKey(config.encryptionKey, 'storage-url'));
const jobs = createJobQueue(boss);
// Without credentials nothing leaves the box: mail is logged and SMS is off (Settings shows it).
const mail = config.smtp ? createSmtpTransport(config.smtp) : createLogMailTransport(log);
const sms = config.twilio ? createTwilioSms(config.twilio) : null;
if (config.smtp === null) log.warn('SMTP_URL is not set: emails are logged, not sent');
if (sms === null) log.info('Twilio is not configured: SMS is off');
if (config.backups === null)
  log.warn('BACKUP_COMMAND is not set: no backups run outside the image');
else if (config.backups.repository === null) {
  log.warn(
    `RESTIC_REPOSITORY is not set: offsite backups are OFF; dumps stay in ${config.backups.dir}`,
  );
}
const app = parts.http
  ? buildApp({
      config,
      log,
      prisma,
      clock,
      storage,
      dns: createDnsLookup(),
      cpu,
      jobs,
      pdf,
      mail,
      gateway: config.stripe && createStripeGateway(config.stripe),
    })
  : undefined;
if (parts.http) {
  const setupToken = await createSetupService(
    prisma,
    createSessionStore(prisma),
    clock,
  ).ensureSetupToken();
  // Printed on purpose (spec: the wizard's token comes from the log); one-time and valid 24 h.
  if (setupToken !== null) log.warn(`Setup token (valid 24 h): ${setupToken}`);
}
if (parts.workers) {
  const sessions = createSessionStore(prisma);
  await boss.schedule('account.sweep-sessions', '0 * * * *');
  await boss.schedule('sales.expire-quotes', '0 * * * *');
  await boss.schedule('comms.reminder-sweep', '*/15 * * * *');
  await boss.schedule('ops.check', '*/15 * * * *');
  const backups = config.backups;
  if (backups) {
    // shortcut: the zone is read at boot, so a changed company timezone applies after a restart.
    const company = await prisma.companyProfile.findFirst({ select: { timezone: true } });
    await boss.schedule(
      'ops.backup',
      '30 3 * * *',
      {},
      { tz: company?.timezone ?? 'America/Edmonton' },
    );
  }
  const send = createSendHandlers({ prisma, mail, sms, pdf, storage, jobs, clock, log });
  await startWorkers(boss, {
    'account.sweep-sessions': {
      concurrency: 1,
      handler: async () => {
        const now = clock();
        await sessions.sweep(now);
        await prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lte: now } } });
        const lockoutOver = new Date(now.getTime() - LOGIN_WINDOW_MS);
        await prisma.loginAttempt.deleteMany({ where: { windowStart: { lte: lockoutOver } } });
      },
    },
    'sales.expire-quotes': { concurrency: 1, handler: () => expireQuotes(prisma, clock()) },
    'email.send': { concurrency: 2, handler: send.email },
    // Spec §4: one SMS at a time, a second apart.
    'sms.send': {
      concurrency: 1,
      handler: async (data, ctx) => {
        await send.sms(data, ctx);
        await sleep(1000);
      },
    },
    'comms.reminder-sweep': {
      concurrency: 1,
      handler: async () => {
        const queued = await sweepReminders({
          prisma,
          jobs,
          smsConfigured: sms !== null,
          now: clock(),
        });
        if (queued > 0) log.info({ queued }, 'reminders queued');
      },
    },
    'ops.check': {
      concurrency: 1,
      handler: async () => {
        await opsCheck({ prisma, config, mail, log, now: clock() });
      },
    },
    ...(backups && {
      'ops.backup': { concurrency: 1, handler: () => runBackup(backups, log) },
    }),
    'email.dead': { concurrency: 1, handler: send.emailDead },
    'sms.dead': { concurrency: 1, handler: send.smsDead },
  });
}

let stopping = false;
function stop(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  shutdown({ app, boss, cpu, pdf, prisma }).then(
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
