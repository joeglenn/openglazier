# Job diary API contract (v1)

Owner: the diary context (`apps/api/src/modules/diary`, Phase 5a Task 8). Zod mirror: `packages/contracts/src/diary.ts`. Every route is under `/api`, needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

The diary is a job's timeline. **Entries are append-only**: after insert only `pinned` may change (the database refuses anything else, and refuses deletes). Other contexts write entries (quote sent, viewed, accepted, customer questions, enquiry photos); the owner adds notes and files.

## Model

| Schema       | Fields                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DiaryEntry` | `id`, `jobId`, `jobNumber`, `kind`, `body`, `pinned`, `tags: string[]`, `createdAt`, `attachments: Attachment[]`                                                         |
| `kind`       | `note` · `photo` · `file` · `email` · `sms` · `system` · `acceptance` · `payment`                                                                                        |
| `Attachment` | `id`, `mime` (`image/png` · `image/jpeg` · `application/pdf`), `bytes`, `tags` (`before` · `after` · `measurement` · `show_customer`), `url` (signed `/api/files/` link) |
| `NoteInput`  | `body` (trimmed, 1–10 000), `pinned = false`, `tags: string[] = []` (each 1–50 characters, at most 20)                                                                   |
| `Pin`        | `{ pinned: boolean }`                                                                                                                                                    |

Tag `customer-question` marks a question from the portal; it stays pinned until the owner unpins it.

## Routes

| Route                        | Request                                                                                 | Response                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /jobs/:id/diary`        | `?kind=`                                                                                | `200 DiaryEntry[]`: pinned first, then newest first · `404` (job)                                                                                                                     |
| `POST /jobs/:id/diary`       | `NoteInput`                                                                             | `201 DiaryEntry` (`kind: note`) · `404`                                                                                                                                               |
| `POST /jobs/:id/diary/files` | multipart: `file`, `body`, `tags` (comma-separated), `attachmentTags` (comma-separated) | `201 DiaryEntry` (`photo` for an image, else `file`) · `400 VALIDATION_FAILED` path `file` (not PNG, JPEG, WebP or PDF by magic bytes) · `404` · `413 REQUEST_REJECTED` (over 25 MiB) |
| `PUT /diary/:id/pin`         | `Pin`                                                                                   | `200 DiaryEntry` · `404`                                                                                                                                                              |
| `GET /diary/search`          | `?q=&kind=&jobId=`                                                                      | `200 DiaryEntry[]`: Postgres full-text match on `body` (English stemming, so `tempered` finds "Tempered glass"), newest first, at most 50                                             |

Images are re-encoded on upload (PNG stays PNG, everything else becomes JPEG, at most 4096 px on the long side), which drops all EXIF, GPS included. There is no edit or delete route.

## Changelog

- v1 (2026-12-23): first version.
