# Ops API contract (v1): backups

Owner: the account context (`apps/api/src/modules/account/backups.ts`, Phase 13 Task 6). Zod mirror: `packages/contracts/src/ops.ts`. Every route is under `/api`, needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

## Model

| Schema         | Fields                                                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BackupStatus` | `enabled: boolean` (false outside the image, where no `BACKUP_COMMAND` is set), `offsite: string \| null` (the masked `RESTIC_REPOSITORY`; null = offsite not set up), `lastDumpAt: datetime \| null`, `lastDumpBytes: int ≥ 0 \| null`, `lastOffsiteAt: datetime \| null`, `lastError: string \| null` (null after a successful run) |
| `BackupRun`    | `queued: true`                                                                                                                                                                                                                                                                                                                        |

**Masking:** any `user:password@` in the repository string is replaced by `***@`, for every scheme: `s3:https://key:secret@host/b` → `s3:https://***@host/b`, and `rest:https://u:p@host/r` → `rest:https://***@host/r`. A string without credentials is returned as is.

**Status files** (written by `og-backup`, read by the api; plain text, one value per file) in `$BACKUP_DIR/.status/`:

| File           | Content                                                  | Maps to                       |
| -------------- | -------------------------------------------------------- | ----------------------------- |
| `last-dump`    | `<ISO-8601 UTC timestamp> <bytes>` of the last good dump | `lastDumpAt`, `lastDumpBytes` |
| `last-offsite` | `<ISO-8601 UTC timestamp>` of the last restic success    | `lastOffsiteAt`               |
| `last-error`   | the last failed run's error line; removed on success     | `lastError`                   |

A missing file is `null`.

## Routes

| Route                        | Request | Response                                                         |
| ---------------------------- | ------- | ---------------------------------------------------------------- |
| `GET /settings/backups`      |         | `200 BackupStatus`                                               |
| `POST /settings/backups/run` |         | `202 BackupRun` · `409 BACKUPS_UNAVAILABLE` (`enabled` is false) |

## Errors

| Code                  | Status | When                                                  |
| --------------------- | ------ | ----------------------------------------------------- |
| `BACKUPS_UNAVAILABLE` | 409    | `POST /settings/backups/run` with no `BACKUP_COMMAND` |

## Changelog

- v1 (Phase 13): first version.
