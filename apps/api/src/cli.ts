#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { text } from 'node:stream/consumers';
import { PASSWORD_MIN_LENGTH } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { loadConfig } from './config.js';
import { setPassword } from './modules/account/auth.service.js';
import { createSessionStore } from './modules/account/sessions.js';
import { createSetupService } from './modules/account/setup.service.js';
import { seedSampleCatalog } from './modules/catalog/sample-catalog.js';
import { loadHardwareProfile } from './modules/design/index.js';
import { createPrisma } from './shared/db/prisma.js';

export interface CliIo {
  readonly prisma: PrismaClient;
  readonly clock: () => Date;
  readonly print: (line: string) => void;
  readonly readStdin: () => Promise<string>;
}

const USAGE =
  'usage: openglazier setup-token | openglazier reset-password <email> < new-password | openglazier seed-sample | openglazier load-hardware-profile < profile.json';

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

/** `openglazier <command>`; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, arg] = argv;
  if (command === 'reset-password') return resetPassword(arg, io);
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
    io.print('SAMPLE catalogue loaded (suppliers, SYNTHETIC import profiles, one price book).');
    return 0;
  }
  io.print(USAGE);
  return 2;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const prisma = createPrisma(loadConfig(process.env).databaseUrl);
  try {
    process.exitCode = await runCli(process.argv.slice(2), {
      prisma,
      clock: () => new Date(),
      print: (line) => {
        process.stdout.write(`${line}\n`);
      },
      readStdin: () => text(process.stdin),
    });
  } finally {
    await prisma.$disconnect();
  }
}
