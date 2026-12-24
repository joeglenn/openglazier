#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { text } from 'node:stream/consumers';
import {
  CommitImportInputSchema,
  PASSWORD_MIN_LENGTH,
  SupplierInputSchema,
} from '@openglazier/contracts';
import { ImportProfileRules } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { PgBoss } from 'pg-boss';
import { ZodError } from 'zod';
import { loadConfig } from './config.js';
import { setPassword } from './modules/account/auth.service.js';
import { createSessionStore } from './modules/account/sessions.js';
import { createSetupService } from './modules/account/setup.service.js';
import {
  createImportService,
  profileRules,
  type ImportService,
} from './modules/catalog/import.service.js';
import { seedSampleCatalog } from './modules/catalog/sample-catalog.js';
import { sweepReminders } from './modules/comms/index.js';
import {
  SKIP_REASONS,
  commitCustomerImport,
  createCrmService,
  planCustomerImport,
} from './modules/crm/index.js';
import { loadHardwareProfile } from './modules/design/index.js';
import { seedReportFixture } from './modules/reporting/fixture.js';
import { createCpuPool } from './shared/cpu/cpu-pool.js';
import { deriveKey, open } from './shared/crypto.js';
import { createPrisma } from './shared/db/prisma.js';
import { AppError, ConflictError, ValidationError } from './shared/errors.js';
import { createJobQueue } from './shared/jobs/job-queue.js';
import { createFsStorage } from './shared/storage/object-storage.js';

export interface CliIo {
  readonly prisma: PrismaClient;
  readonly clock: () => Date;
  readonly print: (line: string) => void;
  readonly readStdin: () => Promise<string>;
  /** Only `import-price-sheet` uses it. */
  readonly imports?: ImportService;
  /** Only `sweep-reminders` uses it: one reminder sweep now; returns the documents queued. */
  readonly sweep?: () => Promise<number>;
  /** Only `seed-report-fixture` reads it (OG_ALLOW_SYNTHETIC=1); absent refuses. */
  readonly allowSynthetic?: boolean;
  /** Only `verify-key` uses it: the configured APP_ENCRYPTION_KEY. */
  readonly encryptionKey?: Buffer;
}

const USAGE =
  'usage: openglazier setup-token | openglazier reset-password <email> < new-password | openglazier seed-sample | openglazier seed-report-fixture | openglazier sweep-reminders | openglazier verify-key | openglazier load-hardware-profile < profile.json | openglazier import-price-sheet --supplier <name> --profile <profile.json> [--effective-from YYYY-MM-DD] [--commit] <sheet-file> | openglazier import-customers [--commit] [<file.csv>] (default stdin)';

async function resetPassword(email: string | undefined, io: CliIo): Promise<number> {
  const user =
    email === undefined
      ? null
      : await io.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (user === null) {
    io.print(`No owner with email ${email ?? '(none given)'}.`);
    return 1;
  }
  const password = (await io.readStdin()).replace(/\r?\n$/, '');
  if (password.length < PASSWORD_MIN_LENGTH) {
    io.print(`The new password needs at least ${PASSWORD_MIN_LENGTH} characters.`);
    return 1;
  }
  await io.prisma.$transaction((tx) => setPassword(tx, user.id, password, { actorId: null }));
  io.print('Password reset. Every session is signed out.');
  return 0;
}

/** The web import wizard's upload → preview → commit, from the owner's shell. */
async function importPriceSheet(args: readonly string[], io: CliIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        supplier: { type: 'string' },
        profile: { type: 'string' },
        'effective-from': { type: 'string' },
        commit: { type: 'boolean', default: false },
      },
      allowPositionals: true,
    });
  } catch {
    parsed = undefined; // an unknown or valueless flag
  }
  if (parsed === undefined) {
    io.print(USAGE);
    return 2;
  }
  const { values, positionals } = parsed;
  const { supplier: name, profile: profilePath } = values;
  const [sheetPath] = positionals;
  if (name === undefined || profilePath === undefined || sheetPath === undefined || !io.imports) {
    io.print(USAGE);
    return 2;
  }
  const { effectiveFrom } = CommitImportInputSchema.parse({
    effectiveFrom: values['effective-from'],
  });
  const rules = profileRules(await readFile(profilePath, 'utf8'));
  const bytes = await readFile(sheetPath);

  const supplier = await io.prisma.supplier.upsert({
    where: { name },
    create: SupplierInputSchema.parse({ name, kind: 'glass' }),
    update: {},
  });
  const saved = await io.prisma.importProfile.findUnique({ where: { name } });
  if (saved !== null && saved.supplierId !== supplier.id)
    throw new ConflictError(`The import profile ${name} belongs to another supplier.`);
  const profile =
    saved === null
      ? await io.prisma.importProfile.create({
          data: { name, supplierId: supplier.id, profile: rules },
        })
      : // jsonb reorders keys, so compare parsed values, not text.
        isDeepStrictEqual(ImportProfileRules.safeParse(saved.profile).data, rules)
        ? saved
        : await io.prisma.importProfile.update({
            where: { id: saved.id },
            data: { profile: rules, version: { increment: 1 } },
          });

  const { run } = await io.imports.upload(profile.id, { fileName: basename(sheetPath), bytes });
  const { added, changed, removed, unchanged } = run.diff;
  const suspicious = changed.filter((c) => c.suspicious).length;
  io.print(
    `${String(run.summary.lines)} lines: ${String(added.length)} added, ${String(changed.length)} changed, ${String(removed.length)} removed, ${String(unchanged)} unchanged; ${String(suspicious)} suspicious.`,
  );
  const byCode = new Map<string, number>();
  for (const e of run.errors) byCode.set(e.code, (byCode.get(e.code) ?? 0) + 1);
  io.print(
    `Row errors: ${byCode.size === 0 ? 'none' : [...byCode].map(([c, n]) => `${c} ${String(n)}`).join(', ')}.`,
  );
  if (!values.commit) {
    io.print(`Preview only (run ${run.id}); add --commit to make it the active price book.`);
    return 0;
  }
  const { result, created } = await io.imports.commit(
    run.id,
    { actorId: null, ip: 'cli' },
    effectiveFrom === undefined ? undefined : new Date(`${effectiveFrom}T00:00:00Z`),
  );
  io.print(
    created
      ? `Committed price book v${String(result.version)}, effective ${effectiveFrom ?? 'today'}.`
      : `Nothing changed; price book v${String(result.version)} stays active.`,
  );
  return 0;
}

const plural = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** A dry-run report first; `--commit` imports only a file with no errors (docs/ops/README.md). */
async function importCustomers(args: readonly string[], io: CliIo): Promise<number> {
  const commit = args[0] === '--commit';
  const rest = commit ? args.slice(1) : args;
  if (rest.length > 1 || rest[0]?.startsWith('-')) {
    io.print(USAGE);
    return 2;
  }
  const [path] = rest;
  const csv = path === undefined ? await io.readStdin() : await readFile(path, 'utf8');
  const plan = await planCustomerImport(io.prisma, csv);
  const by = SKIP_REASONS.map(
    (r) => `${r} ${String(plan.skip.filter((s) => s.reason === r).length)}`,
  ).join(', ');
  io.print(
    `${plural(plan.rows, 'row')}: ${String(plan.add.length)} to add, ${String(plan.skip.length)} skipped (${by}), ${plural(plan.errors.length, 'error')}.`,
  );
  for (const e of plan.errors.slice(0, 20)) {
    io.print(`${e.row === 0 ? 'file' : `row ${String(e.row)}`}: ${e.message}`);
  }
  if (!commit) {
    io.print('Dry run; add --commit to import.');
    return 0;
  }
  if (plan.errors.length > 0) {
    io.print(`Fix the ${plural(plan.errors.length, 'error')} first; nothing imported.`);
    return 1;
  }
  const n = await commitCustomerImport(createCrmService(io.prisma, io.clock), plan);
  io.print(`Imported ${String(n)} customers.`);
  return 0;
}

/** After a restore: does the configured key open what the database holds sealed? */
async function verifyKey(key: Buffer, io: CliIo): Promise<number> {
  const sealed = await io.prisma.user.findMany({
    where: { totpSecretEnc: { not: null } },
    select: { totpSecretEnc: true },
  });
  if (sealed.length === 0) {
    io.print('Nothing is sealed yet; any key works.');
    return 0;
  }
  try {
    for (const u of sealed) if (u.totpSecretEnc) open(key, u.totpSecretEnc);
  } catch {
    io.print(
      'APP_ENCRYPTION_KEY does not open the stored TOTP secret: this is not the key this database was created with.',
    );
    return 1;
  }
  io.print('The key opens the stored TOTP secret.');
  return 0;
}

/** `openglazier <command>`; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, arg] = argv;
  if (command === 'import-price-sheet') {
    try {
      return await importPriceSheet(argv.slice(1), io);
    } catch (thrown) {
      const err = thrown instanceof ZodError ? new ValidationError(thrown) : thrown;
      if (!(err instanceof AppError)) throw err;
      io.print(`${err.code}: ${err.message}`);
      if (err instanceof ValidationError)
        for (const i of err.issues) io.print(`${i.path.map(String).join('.')}: ${i.message}`);
      return 1;
    }
  }
  if (command === 'reset-password') return resetPassword(arg, io);
  if (command === 'import-customers') return importCustomers(argv.slice(1), io);
  if (command === 'setup-token') {
    const setup = createSetupService(io.prisma, createSessionStore(io.prisma), io.clock);
    const token = await setup.ensureSetupToken();
    if (token === null) {
      io.print('OpenGlazier is already configured; there is no setup token.');
      return 1;
    }
    io.print(token);
    return 0;
  }
  if (command === 'load-hardware-profile') {
    const r = await loadHardwareProfile(io.prisma, await io.readStdin());
    if (!r.ok) {
      for (const e of r.errors) io.print(e);
      return 1;
    }
    const { name, version, styles, items, cutouts } = r.profile;
    io.print(
      `Hardware profile ${name} v${String(version)} loaded: ${String(styles.length)} styles, ${String(items.length)} items, ${String(cutouts.length)} cutouts. New designs use it; saved designs keep their rules.`,
    );
    return 0;
  }
  if (command === 'seed-sample') {
    await seedSampleCatalog(io.prisma);
    io.print('SAMPLE catalogue loaded (suppliers, SYNTHETIC import profiles, SAMPLE price books).');
    return 0;
  }
  if (command === 'seed-report-fixture') {
    if (io.allowSynthetic !== true) {
      io.print('Refused: set OG_ALLOW_SYNTHETIC=1 (test instances only).');
      return 1;
    }
    io.print(
      (await seedReportFixture(io.prisma))
        ? 'SYNTHETIC report fixture loaded (Q1 2025).'
        : 'SYNTHETIC report fixture already loaded.',
    );
    return 0;
  }
  if (command === 'verify-key' && io.encryptionKey) return verifyKey(io.encryptionKey, io);
  if (command === 'sweep-reminders' && io.sweep) {
    // The running app's email/sms workers send what this queues, as after its own 15-minute sweep.
    io.print(`Queued reminders for ${String(await io.sweep())} document(s).`);
    return 0;
  }
  io.print(USAGE);
  return 2;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const config = loadConfig(process.env);
  const prisma = createPrisma(config.databaseUrl);
  const cpu = createCpuPool({ maxThreads: 1 });
  const storage = createFsStorage(
    config.storageRoot,
    deriveKey(config.encryptionKey, 'storage-url'),
  );
  const clock = () => new Date();
  try {
    process.exitCode = await runCli(process.argv.slice(2), {
      prisma,
      clock,
      print: (line) => {
        process.stdout.write(`${line}\n`);
      },
      readStdin: () => text(process.stdin),
      allowSynthetic: config.allowSynthetic,
      imports: createImportService(prisma, cpu, storage, clock),
      encryptionKey: config.encryptionKey,
      sweep: async () => {
        const boss = new PgBoss({
          connectionString: config.databaseUrl,
          max: 2,
          // Only to queue jobs: the app's own instance runs crons and maintenance.
          schedule: false,
          supervise: false,
          migrate: false,
        });
        await boss.start();
        try {
          const jobs = createJobQueue(boss);
          return await sweepReminders({
            prisma,
            jobs,
            smsConfigured: config.twilio !== null,
            now: clock(),
          });
        } finally {
          await boss.stop({ graceful: false });
        }
      },
    });
  } finally {
    await cpu.destroy();
    await prisma.$disconnect();
  }
}
