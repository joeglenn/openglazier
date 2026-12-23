#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { loadConfig } from './config.js';
import { createSessionStore } from './modules/account/sessions.js';
import { createSetupService } from './modules/account/setup.service.js';
import { createPrisma } from './shared/db/prisma.js';

export interface CliIo {
  readonly prisma: PrismaClient;
  readonly clock: () => Date;
  readonly print: (line: string) => void;
}

const USAGE = 'usage: openglazier setup-token';

/** `openglazier <command>`; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command] = argv;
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
    });
  } finally {
    await prisma.$disconnect();
  }
}
