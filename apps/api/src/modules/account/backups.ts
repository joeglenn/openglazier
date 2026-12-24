import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { BackupStatus } from '@openglazier/contracts';
import type { Logger } from 'pino';
import type { Config } from '../../config.js';

const run = promisify(execFile);
const FOUR_HOURS_MS = 4 * 3600 * 1000;

/** `s3:https://key:secret@host/b` → `s3:https://***@host/b` (docs/contracts/ops.md). */
export function maskRepository(repo: string): string {
  return repo.replace(/\/\/[^@]+@/, '//***@'); // up to the first @, so an unescaped / in a password stays hidden
}

const iso = (s: string | undefined): string | null => {
  const t = s === undefined ? NaN : Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

async function line(dir: string, name: string): Promise<string | null> {
  try {
    return (await readFile(join(dir, '.status', name), 'utf8')).trim() || null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** Reads the status files `og-backup` writes; a missing file is null. */
export async function readBackupStatus(cfg: Config['backups']): Promise<BackupStatus> {
  if (cfg === null) {
    return {
      enabled: false,
      offsite: null,
      lastDumpAt: null,
      lastDumpBytes: null,
      lastOffsiteAt: null,
      lastError: null,
    };
  }
  const [dump, offsite, error] = await Promise.all(
    ['last-dump', 'last-offsite', 'last-error'].map((n) => line(cfg.dir, n)),
  );
  const [at, bytes] = dump?.split(/\s+/) ?? [];
  const n = Number(bytes);
  return {
    enabled: true,
    offsite: cfg.repository === null ? null : maskRepository(cfg.repository),
    lastDumpAt: iso(at),
    lastDumpBytes: Number.isSafeInteger(n) && n >= 0 && bytes !== undefined ? n : null,
    lastOffsiteAt: iso(offsite ?? undefined),
    lastError: error ?? null,
  };
}

/** Runs BACKUP_COMMAND; its stdout goes to the log, a failure rejects with its last stderr line. */
export async function runBackup(cfg: NonNullable<Config['backups']>, log: Logger): Promise<void> {
  try {
    const { stdout } = await run(cfg.command, [], { timeout: FOUR_HOURS_MS });
    for (const l of stdout.split('\n').filter(Boolean)) log.info(l);
  } catch (err) {
    const e = err as { stderr?: string; code?: unknown; signal?: unknown };
    const last = e.stderr
      ?.split('\n')
      .filter((l) => l.trim() !== '')
      .at(-1);
    throw new Error(last ?? `backup command failed (${String(e.signal ?? e.code)})`, {
      cause: err,
    });
  }
}
