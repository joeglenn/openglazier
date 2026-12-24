import { z } from 'zod';

/** Zod mirror of docs/contracts/ops.md v1: backups. Routes are relative to `/api`. */

/** GET /settings/backups. */
export const BackupStatusSchema = z.object({
  /** False outside the image (no BACKUP_COMMAND): dev and tests. */
  enabled: z.boolean(),
  /** RESTIC_REPOSITORY with any user:password removed; null = offsite not set up. */
  offsite: z.string().nullable(),
  lastDumpAt: z.iso.datetime().nullable(),
  lastDumpBytes: z.int().nonnegative().nullable(),
  lastOffsiteAt: z.iso.datetime().nullable(),
  /** The last failed run's error line; null after a successful run. */
  lastError: z.string().nullable(),
});
/** POST /settings/backups/run → 202. 409 BACKUPS_UNAVAILABLE when `enabled` is false. */
export const BackupRunSchema = z.object({ queued: z.literal(true) });
export type BackupStatus = z.infer<typeof BackupStatusSchema>;
export type BackupRun = z.infer<typeof BackupRunSchema>;
