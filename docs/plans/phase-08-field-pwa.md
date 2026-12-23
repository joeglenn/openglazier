# Phase 8: Field PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** the owner and the crew run the day from a phone, including in basements with no signal. The field app shows:

- today's visits;
- each visit's site, directions, access notes, glass list, hardware picking list and drawings;
- a task checklist with outcomes.

From it they can take tagged photos and notes, enter site measures (which update the designs and flag approximate ones), clock in and out, take the customer's name and signature, and mark the visit **Done**. Every change made offline syncs exactly once when the phone reconnects.

**Architecture:** three parts joined by one contract (`docs/contracts/field.md`).

- **Server.** A new CRUD context, `apps/api/src/modules/field/` (`routes.ts` + `service.ts` + `devices.ts`, spec §2.1). It owns the field routes under `/api/field/`, crew device links (ADR-013) and the visit bundle.
  - Visit tasks and time logs are scheduling tables (spec §2.3). They live in `modules/scheduling/{visit-tasks,time-logs}.ts`, and field calls them through `scheduling/index.ts`.
  - **Every field write carries an `Idempotency-Key`.** A new helper, `shared/http/idempotency.ts`, stores the key, a hash of the request and the response in the existing `idempotency_keys` table (made in `0001_account` and swept hourly by `main.ts`). It does this in the same transaction as the write's effects, so a resent request replays the stored answer and never repeats the effect.
  - Measures are the exception. Their effect runs through `DesignService.update` (its own transaction and a CpuPool solve), so they are **idempotent by state**: a resend whose values already match the stored ones answers `200` whatever its `version`.
  - The visit bundle reuses the work order's installation-report data. Task 6 splits `WorkOrderService.pdf` into `sheet()` + `pdf()`: the glass list, `pickingList` and `svg.views`.
- **Client.** The field routes of `apps/web` (`features/field/`) sit outside the office shell, like the portal page, so a crew device never calls an owner-only API.
  - Reads come from the network when it answers. Each visit bundle is also saved in **IndexedDB**, and the app reads it from there when offline. **API responses are never cached by the service worker** (the Phase 1 rule stays).
  - Writes go into an **IndexedDB outbox** with a client uuid that doubles as the `Idempotency-Key`. The outbox is drained in FIFO order:
    - when the app opens;
    - on the `online` event;
    - every 30 s while items are waiting;
    - on "Sync now";
    - by the service worker's `sync` event where the browser has one (Chromium/Android). iOS has none, so ADR-006's sync on open plus "Sync now" covers it.
  - Photos are shrunk on the phone (long side 2560 px, JPEG 0.85) and sent in one retry-safe request. The api re-encodes them with `normaliseImage` (EXIF and GPS removed) and stores them content-addressed, so a resent photo is the same file.
- **Owner side.** The owner can do these from the office:
  - pair and revoke crew phones;
  - edit time logs (F3);
  - see outcomes, time and sign-off in the visit dialog;
  - see labour time and cost in job costing.

  The designer shows the job's measurement photos (D19).

**Tech Stack:** TypeScript strict, zod 4, Fastify 5, Prisma 6 + Postgres 16, `sharp` (existing), React 19, Mantine 9, TanStack Router/Query, MSW, `vite-plugin-pwa` 2 (already configured in `apps/web/vite.config.ts` since Phase 1), Vitest, Playwright.

The phase adds **three dev dependencies**, all in `apps/web`:

- `fake-indexeddb`, so the outbox tests run in jsdom;
- `workbox-precaching` and `workbox-routing`, for the `injectManifest` service worker. They are bundled into `sw.js` and are not runtime deps.

There is no IndexedDB wrapper library, no signature-pad library, no QR-code library and no geolocation library: the platform APIs and about 60 lines of promise wrapper cover them.

**Spec:** [`../spec.md`](../spec.md):

- §1.5 rows F1, F2, F3, F4 (stamp), F5, F6, F7, F9 and F11;
- §1.1 row D19 and §1.2 row Q15;
- §2.3 (`field`, `scheduling`) and §2.4 (idempotency keys);
- §3 (scheduling tables);
- §5 items 3, 4 and 8;
- §6 items 2, 4 and 8;
- §7 E2E 2.

Roadmap: [Phase 8](../roadmap.md#phase-8-field-pwa). ADRs 006, 009, 010, 012 and **013 (crew field links, written with this plan)**.

**Base:** `origin/main` with Phase 7 merged (Task 19 of [`phase-07-scheduling-and-railing.md`](phase-07-scheduling-and-railing.md), including its Deviations). Check before starting a lane.

From Phase 7, used as-is (names from its Interfaces and Deviations):

- `VisitSchema`, `VisitStatusSchema`, `VISIT_STATUSES` and `VisitListQuerySchema` (`packages/contracts/src/scheduling.ts`).
- `zonedParts`, `zonedToUtc`, `zonedDayRange` and `addDays` (`zoned.ts`).
- `VISIT_FLOW` and `createVisitService` (`modules/scheduling/visits.ts`), plus `companyZone(db)`.
- `mintToken(tx, kind, subjectId, now, days)` and `findToken(db, raw, now, kind)`, exported from `sales/index.ts`.
- `syncScheduledFor`.
- The `visits` table, with `crew_member_ids uuid[]` and no FK.
- The `crew_members` table, with `active`.
- `features/schedule/{api.ts,VisitDialog.tsx,SchedulingSettings.tsx}`, and `mocks/{work-db,schedule-handlers}.ts`.

From earlier phases:

- `idempotency_keys` (`key` unique, `request_hash`, `response jsonb`, `expires_at`) and its hourly sweep.
- `addEntry`, `normaliseImage`, `sniffUpload`, `ObjectStorage.put`/`signedUrl`, `UPLOAD_MAX_BYTES` and `AttachmentTagSchema`.
- `createWorkOrderService` (`pickingList`, `svg.views`, `units()`), `WO_FLOW` and `createDesignService` (`update` with `version`, `409 CONFLICT`).
- `JobCostingSchema` and `costing(jobId)` (`procurement/application/reworks.ts`), and `readQuotingSettings` (`labourRatePerHour`).
- `csrfFor`, `readCookie`, `clientOf`, `PUBLIC_ROUTES`, `PRE_SESSION` and `registerAuth` (`shared/http/auth-hook.ts`), and `createSessionStore` (TTL and touch pattern).
- `apiFetch`, `ApiError` and `NetworkError` (`apps/web/src/api/client.ts`).
- `parseLength`, `formatMeasured` and `formatCut` (core units).
- `MeasureInput { valueTicks, accuracy }` (every module) and `MEASURE_APPROXIMATE` (PO send refuses it: Phase 6).
- `buildDbTestApp`/`completeSetup`/`createRecordingJobQueue`.
- The `phone` Playwright project (Pixel 7, 390 × 844) and `e2e-real` against real Caddy at `http://openglazier`.

## Global Constraints

- **Single user plus device links (ADR-009, ADR-013).** There are no roles.
  - The owner session works everywhere.
  - A **crew device** works only on `/api/field/*`, and only for visits whose `crew_member_ids` contains its crew member and which start between yesterday and today + 7 days in the company timezone. Anything else is the same `404` as an unknown id. Every other route is `401` for a device.
  - Field responses carry **no money**: no prices, costs or margins in any field DTO.
- **Exactly once.**
  - Every `POST`/`PUT` under `/api/field/` (except `POST /api/field/pair`) requires the `Idempotency-Key` header, a uuid. Without it the answer is `400 IDEMPOTENCY_KEY_REQUIRED`.
  - Keys are namespaced by principal (`owner:` or `crew:<crewMemberId>:`) and live **30 days** (spec §5.4 is amended for field keys).
  - The same key with the same request replays the stored status and body, with the header `Idempotency-Replayed: true`. The same key with a different request is `422 IDEMPOTENCY_KEY_REUSED`.
  - The effects and the key row commit in one transaction, except measures (idempotent by state; see Architecture).
- **Conflict rules (one table, enforced by the server; the client only shows them):**

  | Data                                | Rule                                                                                                                                                                                                                                                |
  | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Notes, photos, sign-off attachments | **Append-only.** They land on any visit the principal can see, including a cancelled or done one. The diary is append-only (0005 trigger).                                                                                                          |
  | Time logs                           | **Facts.** A clock-in is accepted on any visit the principal can see. A clock-out sets the value once; resending the same value is `200`, and a different value on a closed log is `409 CONFLICT` (the office edited it).                           |
  | Visit status and task outcomes      | **The server wins.** Done on a `CANCELLED` visit, or an outcome on a `DONE`/`CANCELLED` visit, is `409 ILLEGAL_TRANSITION`. The client drops the item with a notice and keeps everything else. Done on a `DONE` visit is `200` and changes nothing. |
  | Measures                            | **Last write wins only with the current `version`.** A stale `version` with values different from the stored ones is `409 CONFLICT`. The client shows both values and offers "Use mine" (resend with the fresh version) or "Keep office value".     |

- **Client clocks are not trusted blindly.**
  - A field timestamp (`at`) must be no more than 5 minutes ahead of the server's clock and no more than 7 days behind it; otherwise it is `400` on `at`.
  - A time log is at most 16 hours, and `clockOut > clockIn`.
  - The owner can edit any log afterwards (`source = 'office'`).
- **Time:** instants are UTC `timestamptz`. "Today" and day lists use `zonedDayRange`/`zonedParts` in the company timezone (Phase 7 rule: no SQL `AT TIME ZONE`, no hard-coded offsets in code or tests; `America/Edmonton` moved to permanent UTC−6 in tzdata 2026c). Tests fix the clock with an instant and derive expectations through `Intl`.
- **Lengths** are integer ticks. Field measure entry uses `parseLength` (it accepts the install's units, with a metric toggle) and shows values with `formatMeasured`; glass rows show sizes with `formatCut` (down). A measure stays `{ valueTicks, accuracy }`.
- **No GPU in the field app.** Drawings are SVG strings from `svg.views`. They are shown through `<img src="data:image/svg+xml,…">`, so no script inside an SVG can ever run. `features/field/**` must not import `three`, `Viewer3D` or `features/design/**`; a dependency-cruiser rule enforces it. The real-phone GPU question only matters for the online designer pages (F6, Q15).
- **Plain HTTP degrades, never breaks.** A phone on the LAN over `http://` is not a secure context. It has no service worker, no `crypto.randomUUID`, no `navigator.storage`, no Web Locks and no geolocation, but it does have IndexedDB and `crypto.getRandomValues`. The outbox works without the others: ids come from `getRandomValues`, and the app shows the banner "Install and offline reload need HTTPS: set your domain in Settings".
- **Storage.**
  - The app asks for `navigator.storage.persist()` once.
  - Before queueing a photo it checks `navigator.storage.estimate()`. If quota − usage < 2 × the photo + 20 MB, the photo is refused with "Phone storage is full: sync or free some space". A `QuotaExceededError` on write gets the same message.
  - **Queued items are never evicted.** Cached visit bundles older than 2 days are deleted first.
- **Uploads:** `sniffUpload` + `normaliseImage` (no EXIF, so no GPS), `UPLOAD_MAX_BYTES` (25 MB). The signature is a PNG of at most 256 KB, checked by `sniffUpload` and re-encoded.
- **Rate limits:** `POST /api/field/pair` is 10/min per IP (the portal's `writes`). Field writes are 120/min per principal: a phone draining a long queue must not hit the limit.
- Audit (G4) is unchanged except that `wo.complete` fires when Done completes a work order (`actor_id` is null for a device).
- **Contract first:** Task 1 writes `docs/contracts/field.md` (v1), `scheduling.md` v1.1 (`DONE`, visit tasks) and `procurement.md` v1.2 (labour in costing), with zod, before any route. `contract.test.ts` hits every route, and the MSW mocks refuse what the api refuses, including a missing key and a reused key.
- **Migration: `0009_field`** (one migration, lane 0, Task 2). Phase 9 takes `0010_*`.
- The repo is public: docs, fixtures and tests name no person, host or private address; use `example.com`. Test photos are SYNTHETIC images generated with `sharp` in the test.
- **Gate after every task:** `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck`, plus `pnpm -w build` before reporting. Run `pnpm --filter @openglazier/api exec prisma generate` after every rebase, before lint. Never `pkill` by pattern on the dev box.
- **Integrator-owned files touched** (smallest edit; call them out in the report):
  - `apps/api/prisma/schema.prisma`: one contiguous block, plus back-relations on `Visit`, `CrewMember` and `InstanceSettings.field`.
  - `apps/api/src/app.ts`: route registration, and the device store into `registerAuth`.
  - `apps/api/src/contract.test.ts`: one `describe`.
  - `apps/api/src/shared/http/auth-hook.ts`: the principal, the field prefix, `PUBLIC_ROUTES` and `PRE_SESSION` += 1.
  - `apps/api/src/shared/http/route-table.test.ts`: the device sweep.
  - `.dependency-cruiser.cjs`: one rule.
  - `apps/web/vite.config.ts`: `injectManifest` and `start_url`.
  - `apps/web/src/router.tsx`, `apps/web/src/Shell.tsx` (the "Field" link), and `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts` (handler lists).
  - `docs/roadmap.md` and `docs/spec.md`: rows §0.2, A2, F3, §2.3, §3 and §5.4 are updated in this plan's branch.

## Review Focus

1. **A device token on an office route.**
   - Expected: every route in the route table that is not under `/api/field/` answers `401` to a request carrying only a valid `og_field` cookie and its CSRF header. The sweep is in `route-table.test.ts`, so a new route can't leak.
   - A device cookie sent to `/api/field/pair` or with a revoked or expired row, or a crew member who has been deactivated, is `401`.
   - The cookie has `Path=/api/field`, `HttpOnly` and `SameSite=Strict`.
   - Test in Task 5.
2. **A crew device asks for a visit that isn't theirs, or is outside the window.**
   - Expected: the same `404` (body and code) as a random uuid, for a visit with another crew member, a visit 8 days out, and that visit's designs, tasks and time logs.
   - The owner sees all of them.
   - Test in Tasks 6 and 7.
3. **A pairing token replayed, expired or guessed.**
   - Expected: it works once (a second use is `404`) and is `404` after 15 minutes; 11 tries in a minute give `429`.
   - It never appears in logs: the link carries it in the fragment, and the api log redaction test covers a body token.
   - Pairing over plain HTTP from a public address is `403 HTTPS_REQUIRED`, and a cross-origin request is `403 ORIGIN_MISMATCH` (the login rules).
   - Test in Task 5.
4. **The response is lost and the phone resends** (the exit criterion, at the API level).
   - Expected: the same `Idempotency-Key` and body, sent twice (including concurrently), give one diary entry, one attachment row, one time log and one `wo.complete` audit row. The second answer is the stored one, with `Idempotency-Replayed: true`.
   - The same key with a different body is `422 IDEMPOTENCY_KEY_REUSED`.
   - The same raw key from the owner and from a device counts as two keys.
   - Test in Tasks 5 and 7.
5. **A measure entered offline on a design the office edited meanwhile.**
   - Expected: `409 CONFLICT`, and nothing changes.
   - Resending the same values after a success that lost its response is `200` (idempotent by state).
   - An `approximate` measure makes the design carry `MEASURE_APPROXIMATE`, so PO send refuses it (Phase 6).
   - Test in Tasks 3 and 7.
6. **"Unsuccessful" or "partial" without a note** (the roadmap exit).
   - Expected: `400` on `note` from the api, the same from the mock, and the UI button stays disabled until a note is typed.
   - Done is `422 VISIT_TASKS_PENDING` while any task is `pending`.
   - Test in Tasks 1, 7, 9 and 11.
7. **A visit cancelled in the office while the phone was offline.**
   - Expected: the queued note, photo and clock-out land.
   - The queued outcome and Done are `409 ILLEGAL_TRANSITION`. They are shown once as "The office cancelled this visit; your notes and photos were kept" and removed from the queue.
   - Test in Tasks 7 and 11.
8. **The phone's clock is wrong, or the storage is full.**
   - Expected: an `at` 6 minutes in the future or 8 days in the past is `400 at`.
   - A photo that doesn't fit the quota is refused before it is queued; existing items stay.
   - Test in Tasks 4 and 7.
9. **Hostile content in the visit.**
   - Expected: an SVG or HTML upload is `400 file` (sniff).
   - A stored JPEG has no EXIF (`sharp(...).metadata().exif` is `undefined`).
   - A customer name with `<script>` shows as text, and the drawing `<img>` never executes its SVG.
   - Test in Tasks 7 and 10.

---

## Decisions this plan makes (one line each)

- **Crew phones** get device links (ADR-013), not accounts. The owner uses his own session on his phone; pairing is for crew only.
- **Visit tasks** are seeded when a visit is booked: one per work-order item (the WO's `jobItemIds`, or every item of the job when empty), titled with the item's description. A WO with no items gets one task, "Measure", "Install" or "Service call". Migration `0009` backfills existing visits. There are no ad-hoc tasks (`shortcut:`).
- **Time is clocked per visit and per person** (a crew member, or null for the owner), not per task. `shortcut: per-visit time, add visit_task_id if task-level costing is asked for` (spec F3 is amended).
- **One open log per person per visit** (partial unique index); a second clock-in is `409 ALREADY_CLOCKED_IN`. A clock-in carries a client uuid, so the clock-out can name it before the server has answered.
- The **location stamp** on clock-in (F4) is off by default (`instance_settings.field.stampLocation`). When it is on, the app asks for one fix with a 5 s timeout, rounds it to 4 decimals (about 11 m) and sends nothing if it is denied.
- **Done** = status `DONE` (`visits_status_check` is replaced) plus `done_at`. The optional sign-off is a name, with an optional signature PNG; the diary gets an `acceptance` entry when signed, otherwise a `system` entry.
  - "Finish the work order" completes the WO through `WO_FLOW` in the same transaction. It is offered only when the WO is `ISSUED`, and ticked by default when every task is `complete`.
  - A `DONE` visit can't be edited, moved or cancelled (`409 ILLEGAL_TRANSITION`), and it stays visible on the calendar with a tick.
- **Photos and notes from the field** are diary entries tagged `field` and `visit:<visitId>`. The visit page lists its own entries by that tag, and a crew device sees only those entries, never the rest of the job's diary.
- **Measures:** the field app edits any `{ valueTicks, accuracy }` object in a design's input, found by a generic walker in `packages/core` (`measureFields`). The label is the path ("opening.widthTop"). There is no per-module measure SPI (`shortcut:`). Creating or restructuring designs stays online-only (ADR-006).
- **Offline reads** come from IndexedDB snapshots of `GET /api/field/visits/:id`, saved when each visit is opened. The day list pre-fetches every bundle and marks each card "Ready offline". The service worker caches only the app shell.
- **Background sync:** `injectManifest` with `apps/web/src/sw.ts`. It precaches as before (same globs, same navigate fallback and denylist) and runs the same `drain()` on `sync`. The page writes the CSRF value into IndexedDB `meta` for the service worker.
- **Photo upload** is one request per photo after the phone shrinks it, retried whole. There is no chunked or resumable (tus) upload (`shortcut: whole-file retry, add chunking if 2 MB photos fail on site`).
- **Pairing** uses a copyable link plus `sms:` and `mailto:` links. There is no QR code (owner question 7).
- **F7 and Q15** (customers, quotes and WOs on site) and F6 (designs on site) reuse the office pages online. Task 13 adds a phone e2e and fixes what overflows at 390 px. Payment on site arrives with Phase 9.
- **D19** is the job's `measurement`-tagged photos shown beside the measures in every designer page (a strip and a full-size view). There is no drawing on photos (owner question 8).
- **Labour in costing:** `JobCosting.labour = { minutes, cost }`. Minutes are the sum of closed logs, each rounded down to a whole minute. The cost is minutes × `labourRatePerHour` ÷ 60, half-up. `actualMarginBp` now includes labour. One rate for everyone (owner question 9).
- **Install start:** the manifest's `start_url` becomes `/field`; the owner reaches the office from the field header's "Office" link.
- **Installability exit:** Lighthouse 12 removed its PWA audits, so the roadmap's "Installable PWA (Lighthouse)" is checked with Chromium's own installability check, CDP `Page.getInstallabilityErrors` returning `[]` on the built app. The roadmap wording is updated in this branch.

---

## File structure

| File                                                                                                  | Responsibility                                                                 |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `docs/adr/013-crew-field-links.md` (this branch)                                                      | why crew get device links                                                      |
| `docs/contracts/field.md` (v1), `scheduling.md` (v1.1), `procurement.md` (v1.2)                       | field routes, idempotency, conflicts; `DONE` + visit tasks; labour in costing  |
| `packages/contracts/src/{field,scheduling,procurement,index}.ts`, `phase8.test.ts`                    | zod mirrors                                                                    |
| `apps/api/prisma/migrations/0009_field/migration.sql`                                                 | `visit_tasks`, `time_logs`, `field_devices`, visit `DONE` + sign-off, settings |
| `packages/core/src/design-engine/measures.ts`                                                         | `measureFields`, `withMeasures`                                                |
| `apps/api/src/shared/http/idempotency.ts`                                                             | `idempotent()`                                                                 |
| `apps/api/src/modules/field/{routes,service,devices,index}.ts`                                        | field routes, the bundle, device links and pairing                             |
| `apps/api/src/modules/scheduling/{visit-tasks,time-logs,visits,index}.ts`                             | seeding, outcomes, Done; clock in/out, owner edit, `labourMinutes`             |
| `apps/api/src/modules/sales/application/work-orders.ts`, `sales/index.ts`                             | `sheet()`; `completeWorkOrderInTx`                                             |
| `apps/api/src/modules/procurement/application/reworks.ts`                                             | labour in `costing`                                                            |
| `apps/web/src/features/field/{idb,outbox,uuid,photo}.ts`                                              | IndexedDB, outbox and drain, ids, shrinking photos                             |
| `apps/web/src/features/field/{api.ts,FieldRoot,TodayPage,VisitPage,SyncBar,SignaturePad,…}.tsx`       | the field app                                                                  |
| `apps/web/src/features/field/PairPage.tsx`                                                            | `/pair#token`                                                                  |
| `apps/web/src/sw.ts`, `apps/web/vite.config.ts`                                                       | the service worker: precache + background sync                                 |
| `apps/web/src/features/schedule/{VisitDialog,SchedulingSettings,…}.tsx`, `features/jobs/CostingPanel` | owner side: outcomes, time, sign-off, devices, labour                          |
| `apps/web/src/features/design/designer-shell.tsx`                                                     | measurement photos (D19)                                                       |
| `apps/web/src/mocks/field-handlers.ts`, `mocks/work-db.ts`                                            | MSW state and handlers                                                         |
| `apps/web/e2e/field.spec.ts`, `apps/web/e2e-real/phase8.spec.ts`                                      | mock and real e2e                                                              |

## Parallel lanes

Lanes touch disjoint files except the registration points listed under Global Constraints. A task starts when the tasks under "Needs" are merged into the lane's branch (or cherry-picked).

- Dispatch **one child per lane**; the child chains its lane's tasks in order and pushes after each.
- **At most 4 heavy children on the dev box at once.**

| Lane                  | Tasks            | Files                                                                                                                           | Needs                                     | Agent-h |
| --------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------- |
| 0: contracts + schema | 1 → 2            | `docs/contracts/*`, `packages/contracts/src/{field,scheduling,procurement,index}.ts`, `prisma/`                                 | Phase 7 merged                            | 0.6     |
| A: pure               | 3, 4             | `packages/core/src/design-engine/measures.ts`, `apps/web/src/features/field/{idb,outbox,uuid,photo}.ts`                         | 3: —; 4: —                                | 0.7     |
| B: api                | 5 → 6 → 7 → 8    | `shared/http/{idempotency,auth-hook}.ts`, `modules/{field,scheduling}/**`, `sales/…/work-orders.ts`, `procurement/…/reworks.ts` | 5: Task 2; 6: Task 5; 7: Tasks 3, 6       | 2.1     |
| C: web field          | 9 → 10 → 11 → 12 | `apps/web/src/features/field/**` (except lane A files), `mocks/field-handlers.ts`, `sw.ts`, `vite.config.ts`                    | 9: Tasks 1, 4; e2e:real waits for the api | 2.0     |
| D: web office         | 13               | `features/{schedule,jobs,design}/…`, `routes/settings.tsx`                                                                      | Task 9                                    | 0.8     |
| —                     | 14               | e2e (mock + real), the exit check, roadmap                                                                                      | all                                       | 0.6     |

Waves (never more than 4 children at once):

- **Wave 1:** Tasks 1, 3 and 4.
- **Wave 2:** Tasks 2 and 9.
- **Wave 3:** Tasks 5, 10 and 13.
- **Wave 4:** Tasks 6 and 11.
- **Wave 5:** Tasks 7 and 12.
- **Wave 6:** Task 8.
- **Wave 7:** Task 14.

Lanes 0 and A finish in wave 2. **Total ≈ 6.8 agent-h** (the roadmap gives Phase 8 7 h). The critical path is 1 → 2 → 5 → 6 → 7 → 8 → 14, about 3 h.

**Cross-lane hand-offs:**

- Lane 0 pushes Task 1 early, as its own commit naming the task; lanes C and D cherry-pick it.
- Lane A pushes Task 3 as `feat(core): measureFields and withMeasures (Task 3)` and Task 4 as `feat(web): field outbox (Task 4)`. Lane B cherry-picks Task 3; lane C cherry-picks Task 4.
- Consumers poll `git fetch` for up to about 20 minutes, and otherwise build against the Interfaces below.

---

## Lane 0: contracts and schema

### Task 1: Contracts (field v1, scheduling v1.1, procurement v1.2)

**Files:**

- Create: `docs/contracts/field.md`, `packages/contracts/src/field.ts` and `packages/contracts/src/phase8.test.ts`.
- Modify: `docs/contracts/{scheduling,procurement}.md`, and `packages/contracts/src/{scheduling,procurement,index}.ts`.

**Interfaces:**

- Consumes: `Id`, `Name`, `Version` and `withRow` (catalog), `Timestamp`/`DateOnly`, `VisitSchema`, `DiaryEntrySchema`, `AttachmentTagSchema`, `DesignModuleIdSchema`, `MoneySchema`, `WorkOrderStatusSchema`.
- Produces (each `…Schema` has its `z.infer` type without the suffix):

```ts
// scheduling.ts (v1.1)
export const VISIT_STATUSES = [
  'SCHEDULED',
  'CONFIRMED',
  'CHANGE_REQUESTED',
  'CANCELLED',
  'DONE',
] as const;
// VisitSchema gains:
//   doneAt: Timestamp.nullable(),
//   tasks: z.object({ total: z.int(), open: z.int() }), // pending outcomes
//   signedBy: z.string().nullable(),

// field.ts
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const FIELD_KEY_TTL_DAYS = 30;
export const VISIT_TASK_OUTCOMES = ['pending', 'complete', 'partial', 'unsuccessful'] as const;
export const VisitTaskSchema = z.object({
  id: Id,
  visitId: Id,
  jobItemId: Id.nullable(),
  title: z.string(),
  outcome: z.enum(VISIT_TASK_OUTCOMES),
  outcomeNote: z.string(),
  version: Version,
});
export const VisitTaskOutcomeSchema = z
  .object({
    outcome: z.enum(['complete', 'partial', 'unsuccessful']),
    note: z.string().trim().max(2000).default(''),
  })
  .refine((o) => o.outcome === 'complete' || o.note !== '', {
    path: ['note'],
    error: 'Say what happened',
  });
export const TimeLogSchema = z.object({
  id: Id,
  visitId: Id,
  crewMemberId: Id.nullable(), // null = the owner
  who: z.string(), // crew name or "Owner"
  clockIn: Timestamp,
  clockOut: Timestamp.nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  source: z.enum(['field', 'office']),
  version: Version,
});
export const ClockInSchema = z.object({
  id: Id, // client uuid; the clock-out names it
  at: Timestamp,
  lat: z.number().min(-90).max(90).nullable().default(null),
  lng: z.number().min(-180).max(180).nullable().default(null),
});
export const ClockOutSchema = z.object({ at: Timestamp });
export const TimeLogEditSchema = z.object({
  version: Version,
  clockIn: Timestamp,
  clockOut: Timestamp.nullable(),
}); // refine: out > in, ≤ 16 h
export const FieldNoteSchema = z.object({ body: z.string().trim().min(1).max(10_000) });
export const MeasureFieldSchema = z.object({
  path: z.string().min(1).max(200),
  label: z.string(),
  valueTicks: z.int().nonnegative(),
  accuracy: z.enum(['accurate', 'approximate']),
});
export const FieldDesignSchema = z.object({
  designId: Id,
  version: Version,
  name: z.string(),
  item: z.string(),
  moduleId: DesignModuleIdSchema,
  measures: z.array(MeasureFieldSchema),
});
export const FieldMeasuresWriteSchema = z.object({
  version: Version,
  measures: z
    .array(MeasureFieldSchema.omit({ label: true }))
    .min(1)
    .max(50), // unique paths (refine)
});
export const GlassRowSchema = z.object({
  item: z.string(),
  panelId: z.string(),
  widthTicks: z.int(),
  heightTicks: z.int(),
  glass: z.string(),
});
export const PickingRowSchema = z.object({
  sku: z.string(),
  qty: z.int(),
  lengthTicks: z.int().nullable(),
});
export const FieldVisitSchema = z.object({
  visit: VisitSchema,
  customerPhone: z.string().nullable(),
  accessNotes: z.string(),
  workOrderNotes: z.string(),
  glass: z.array(GlassRowSchema),
  picking: z.array(PickingRowSchema),
  drawings: z.array(z.object({ item: z.string(), plan: z.string(), elevation: z.string() })),
  tasks: z.array(VisitTaskSchema),
  timeLogs: z.array(TimeLogSchema),
  entries: z.array(DiaryEntrySchema), // tagged visit:<id>, newest first
  designs: z.array(FieldDesignSchema),
  fetchedAt: Timestamp,
});
export const VisitDoneSchema = z
  .object({
    at: Timestamp,
    signedBy: z.string().trim().min(1).max(200).nullable().default(null),
    signaturePng: z.base64().max(350_000).nullable().default(null), // ≤ 256 KB decoded (checked in the api)
    completeWorkOrder: z.boolean().default(false),
  })
  .refine((d) => d.signaturePng === null || d.signedBy !== null, {
    path: ['signedBy'],
    error: 'Type the name of the person signing',
  });
export const FieldMeSchema = z.object({
  kind: z.enum(['owner', 'crew']),
  name: z.string(),
  crewMemberId: Id.nullable(),
  timeZone: z.string(),
  units: z.enum(['imperial', 'metric']),
  stampLocation: z.boolean(),
});
export const FieldSettingsSchema = z.object({ stampLocation: z.boolean() });
export const FIELD_DEFAULTS: FieldSettings; // { stampLocation: false }
export const FieldDeviceSchema = z.object({
  id: Id,
  crewMemberId: Id,
  label: z.string(),
  createdAt: Timestamp,
  lastSeenAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
});
export const PairingLinkSchema = z.object({ url: z.string(), expiresAt: Timestamp });
export const PairSchema = z.object({ token: z.string().min(1).max(100) });
export const PairedSchema = z.object({ crewMemberName: z.string() });

// procurement.ts (v1.2): JobCostingSchema gains
//   labour: z.object({ minutes: z.int().nonnegative(), cost: MoneySchema }),
// and actualMarginBp counts labour (null while nothing is received and no time is logged).
```

The routes (`field.md`, laid out like `scheduling.md`: model table, route table with every status and code, idempotency and conflicts sections, changelog). F = owner session **or** a crew device. O = owner only. P = public, pre-session.

| Route                                 | Who | Request                                    | Response                                                                                                                                                    |
| ------------------------------------- | --- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /field/pair`                    | P   | `Pair`                                     | `200 Paired` + `og_field`/`og_csrf` cookies · `404` (every bad, used or expired token) · `403 HTTPS_REQUIRED` · `403 ORIGIN_MISMATCH` · `429`               |
| `GET /field/me`                       | F   |                                            | `200 FieldMe` · `401`                                                                                                                                       |
| `GET /field/visits?date=`             | F   | `date` = company-local `YYYY-MM-DD`        | `200 Visit[]` starting that local day, not cancelled, by `startsAt` (a device sees its own only) · `404` (a device outside its window)                      |
| `GET /field/visits/:id`               | F   |                                            | `200 FieldVisit` · `404`                                                                                                                                    |
| `POST /field/visits/:id/notes`        | F   | `FieldNote` + key                          | `201 DiaryEntry` · `404`                                                                                                                                    |
| `POST /field/visits/:id/photos`       | F   | multipart `file`, `body`, `attachmentTags` | `201 DiaryEntry` · `400 file` · `413` · `404`                                                                                                               |
| `POST /field/visits/:id/clock-in`     | F   | `ClockIn` + key                            | `201 TimeLog` · `400 at` · `409 ALREADY_CLOCKED_IN` · `409 CONFLICT` (id used by another log) · `404`                                                       |
| `POST /field/time-logs/:id/clock-out` | F   | `ClockOut` + key                           | `200 TimeLog` · `400 at` (≤ clock-in, > 16 h, skew) · `409 CONFLICT` (closed with another value) · `404` (another person's log too)                         |
| `PUT /field/visit-tasks/:id/outcome`  | F   | `VisitTaskOutcome` + key                   | `200 VisitTask` · `400 note` · `409 ILLEGAL_TRANSITION` (visit done or cancelled) · `404`                                                                   |
| `PUT /field/designs/:id/measures`     | F   | `FieldMeasuresWrite` + key                 | `200 FieldDesign` · `400 measures.<i>.path` · `409 CONFLICT` · `422 DESIGN_TIMEOUT` · `404` (not on a visible visit)                                        |
| `POST /field/visits/:id/done`         | F   | `VisitDone` + key                          | `200 Visit` · `400 signaturePng` · `422 VISIT_TASKS_PENDING` · `409 ILLEGAL_TRANSITION` (cancelled; the WO isn't `ISSUED` when `completeWorkOrder`) · `404` |
| `GET/PUT /settings/field`             | O   | `FieldSettings`                            | `200`                                                                                                                                                       |
| `POST /crew-members/:id/devices`      | O   | `{}`                                       | `201 PairingLink` (15 min, single use) · `404` · `409 ILLEGAL_TRANSITION` (inactive member)                                                                 |
| `GET /crew-members/:id/devices`       | O   |                                            | `200 FieldDevice[]` (newest first)                                                                                                                          |
| `DELETE /field-devices/:id`           | O   |                                            | `204` · `404`                                                                                                                                               |
| `GET /jobs/:id/time-logs`             | O   |                                            | `200 TimeLog[]` (by `clockIn`)                                                                                                                              |
| `PUT /time-logs/:id`                  | O   | `TimeLogEdit`                              | `200 TimeLog` (`source` → `office`) · `400` · `409 CONFLICT`                                                                                                |
| `GET /visits/:id/field`               | O   |                                            | `200 { tasks: VisitTask[], timeLogs: TimeLog[], signOff: { name, at, signatureUrl: string \| null } \| null }` (the visit dialog)                           |

Every `POST`/`PUT` under `/field/` except `pair` requires the key and is `400 IDEMPOTENCY_KEY_REQUIRED` without it; it can also answer `422 IDEMPOTENCY_KEY_REUSED`. A replay carries `Idempotency-Replayed: true`.

`scheduling.md` v1.1: `DONE`; `PUT /visits/:id` and `POST /visits/:id/cancel` on a `DONE` visit are `409 ILLEGAL_TRANSITION`; `Visit` gains `doneAt`, `tasks` and `signedBy`.

- [ ] **Step 1: Write the failing tests**

```ts
// packages/contracts/src/phase8.test.ts
it('an unsuccessful or partial outcome needs a note; complete does not (roadmap exit, Review Focus 6)', () => {
  expect(VisitTaskOutcomeSchema.safeParse({ outcome: 'unsuccessful' }).success).toBe(false);
  expect(VisitTaskOutcomeSchema.safeParse({ outcome: 'partial', note: '   ' }).success).toBe(false);
  expect(VisitTaskOutcomeSchema.parse({ outcome: 'complete' }).note).toBe('');
});
it('a signature needs a name; Done with neither is fine', () => {
  /* … */
});
it('measures paths are unique; a negative value is refused', () => {
  /* … */
});
it('VISIT_STATUSES includes DONE; FIELD_DEFAULTS parses', () => {
  /* … */
});
it('JobCosting carries labour minutes and cost', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail.** `pnpm exec vitest run packages/contracts/src/phase8.test.ts` → FAIL (`VisitTaskOutcomeSchema` is not exported).
- [ ] **Step 3: Write the contract docs and the zod file** with exactly the names above. Refined objects are not `.extend`ed (the zod 4 lesson from Phase 7's Deviations).
- [ ] **Step 4: Run the tests to verify they pass** (same command), then the gate. The Phase 7 web code that switches over `VisitStatus` must handle `DONE`: add the badge text `Done` in `VisitCard` and the dialog so the switch stays exhaustive. That is the only web edit in this task.
- [ ] **Step 5: Commit and push at once.** `git add docs/contracts packages/contracts apps/web/src/features/schedule && git commit -m "docs(contract): field v1, scheduling v1.1 (DONE, visit tasks), procurement v1.2 (labour) (Task 1)"`

**Deviations (as built):**

- `scheduling.md` was already v1.1 and `procurement.md` v1.2 (Phases 7 and 6), so this phase makes them **scheduling v1.2** and **procurement v1.3**; the commit is `docs(contract): field v1, scheduling v1.2 (DONE, visit tasks), procurement v1.3 (labour) (Task 1)`.
- Extra exports: `FieldVisitsQuerySchema` (`{ date }`, so `GET /field/visits` is `400 date` in the api and the mock alike) and `VisitFieldReportSchema` (the `GET /visits/:id/field` body). `FieldMe.units` reuses `UnitsSchema`. The outcome union has no type of its own (`VisitTask['outcome']`); `VisitTaskOutcome` is the PUT body.
- `TimeLogEditSchema` reports both refines on `clockOut`; `FieldMeasuresWriteSchema` reports a repeated path on `measures`.
- The new required fields are shimmed so the gate stays green: the api's `toVisit` and the mock's `view` return `tasks: { total: 0, open: 0 }` (`TODO(Task 6)` / `TODO(Task 9)`), and both `costing` handlers return `labour: { minutes: 0, cost: 0 }` (`TODO(Task 8)` / `TODO(Task 9)`). `VISIT_FLOW` gains `DONE: {}` (no way out). `TimeGrid` and `VisitDialog` show a teal `Done` badge. The customer's appointment page says "This visit is done" and offers no confirm or change, and the schedule mock refuses edits, cancels and answers on a `DONE` visit as the api's `VISIT_FLOW` does (tests in `visits.test.ts`, `schedule-handlers.test.ts`, `appointment.test.tsx`).

### Task 2: Migration `0009_field`

**Files:**

- Create: `apps/api/prisma/migrations/0009_field/migration.sql`.
- Modify: `apps/api/prisma/schema.prisma`: a block headed `// ── field (0009_field) ── keep this block contiguous`; back-relations `tasks VisitTask[]` and `timeLogs TimeLog[]` on `Visit`, and `devices FieldDevice[]` and `timeLogs TimeLog[]` on `CrewMember`; `field Json @default("{}")` on `InstanceSettings`.
- Test: `apps/api/src/shared/db/schema.test.ts` (extend).

**Interfaces** (standard columns `id uuid v7, created_at, updated_at, version int, created_by`):

- `visit_tasks(visit_id uuid NOT NULL REFERENCES visits ON DELETE RESTRICT, job_item_id uuid NULL REFERENCES job_items ON DELETE RESTRICT, title text, sort int, outcome text DEFAULT 'pending' CHECK (outcome IN ('pending','complete','partial','unsuccessful')), outcome_note text DEFAULT '', CHECK (outcome IN ('pending','complete') OR outcome_note <> ''))`, index `(visit_id)`.
- `time_logs(visit_id uuid NOT NULL REFERENCES visits ON DELETE RESTRICT, crew_member_id uuid NULL REFERENCES crew_members ON DELETE RESTRICT, clock_in timestamptz, clock_out timestamptz NULL, lat double precision NULL, lng double precision NULL, source text DEFAULT 'field' CHECK (source IN ('field','office')), CHECK (clock_out IS NULL OR (clock_out > clock_in AND clock_out - clock_in <= interval '16 hours')))`. Its `id` is client-supplied (no DB default needed, but keep `uuid(7)` for office inserts). Indexes: `(visit_id)`, and the unique partial `time_logs_one_open` on `(visit_id, coalesce(crew_member_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE clock_out IS NULL`.
- `field_devices(crew_member_id uuid NOT NULL REFERENCES crew_members ON DELETE RESTRICT, token_hash text UNIQUE, label text, last_seen_at timestamptz NULL, expires_at timestamptz, revoked_at timestamptz NULL)`, index `(crew_member_id)`.
- `visits`: add `done_at timestamptz NULL`, `signed_by text NULL`, `signature_key text NULL`, `signed_at timestamptz NULL`. Drop and re-add `visits_status_check` with `'DONE'`. Add `CHECK (signature_key IS NULL OR signed_by IS NOT NULL)`.
- `instance_settings.field jsonb NOT NULL DEFAULT '{}'` (expand-only).
- Backfill: one `INSERT INTO visit_tasks … SELECT` per existing visit, from its WO's `job_item_ids` (empty = every item of the job, by `sort`), or one task titled from the WO kind when there are none. It runs inside the migration (expand-only, idempotent: `WHERE NOT EXISTS`).

- [ ] **Step 1: Write the failing tests**

```ts
it('an unsuccessful visit task without a note violates visit_tasks_outcome_note_check', async () => {
  /* raw insert → 23514 */
});
it('two open time logs for the same person on one visit violate time_logs_one_open; the owner and a crew member may both be open', async () => {
  /* … */
});
it('a 16 h 1 min time log violates the check', async () => {
  /* … */
});
it('visits accept status DONE; a signature without signed_by is refused', async () => {
  /* … */
});
it('the backfill gives an existing visit one task per WO item (empty jobItemIds = every item)', async () => {
  /* migrate to 0008, seed a WO + visit, apply 0009, count tasks */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/db` → FAIL (no `visit_tasks`).
- [ ] **Step 3: Implement.** Generate the base SQL with `prisma migrate diff --from-schema-datamodel <main's schema> --to-schema-datamodel prisma/schema.prisma --script`, then add the CHECKs, the partial index and the backfill by hand (as `0007` and `0008` did).
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit.** `git add apps/api && git commit -m "feat(api): 0009_field: visit tasks, time logs, field devices, visit DONE and sign-off, field settings"`

**Deviations (as built):**

- `JobItem` also gets `visitTasks VisitTask[]` (Prisma needs both sides of a relation). Deleting a job item that has visit tasks is refused like one with PO lines (`409` via `dbConflicts`).
- Extra CHECKs: `visit_tasks_outcome_check`, `time_logs_source_check`, and the signature CHECK is named `visits_signature_check`.
- The backfill test cannot migrate to `0008` first (`startTestDb` always migrates to the head), so it re-runs the migration's own `INSERT`s on visits added afterwards and checks a second run adds nothing. The 0008 status test now probes `FINISHED` instead of `DONE`.
- `toVisit` maps `doneAt` and `signedBy` from the new columns; only the task counts stay `TODO(Task 6)`.
- `idempotent()` (`shared/http/idempotency.ts`) is lane B's Task 5 in the lanes table, so lane 0 does not write it.

---

## Lane A: pure pieces

### Task 3: `measureFields` and `withMeasures` (core)

**Files:**

- Create: `packages/core/src/design-engine/measures.ts` and `measures.test.ts`.
- Modify: `packages/core/src/design-engine/index.ts` (export).

**Interfaces:**

```ts
/** Every `{ valueTicks, accuracy }` object in a design input, depth-first in key order (arrays by index). */
export function measureFields(input: unknown): {
  readonly path: string; // dot path: "opening.widthTop", "runs.1.length"
  readonly valueTicks: number;
  readonly accuracy: 'accurate' | 'approximate';
}[];
/** A copy with the measures at those paths replaced; an unknown path throws `MeasurePathError(path)`. */
export function withMeasures(
  input: unknown,
  updates: readonly { path: string; valueTicks: number; accuracy: 'accurate' | 'approximate' }[],
): unknown;
export class MeasurePathError extends Error {
  readonly path: string;
}
```

A measure is an object with exactly the keys `valueTicks` (a non-negative integer) and `accuracy` (`accurate` | `approximate`). Nothing is imported from `design-modules` (the layering rule).

- [ ] **Step 1: Write the failing tests**

```ts
it('finds the shower opening measures in key order and a return depth by array index', () => {
  const t = DESIGN_MODULES.shower.templates()[2]!.input; // door-panel-return-90
  expect(measureFields(t).map((m) => m.path)).toContain('opening.widthTop');
  /* the elements.<i>.depth path is present */
});
it('every template of every module round-trips: withMeasures(input, measureFields(input)) deep-equals input', () => {
  /* loop DESIGN_MODULES */
});
it('setting one measure approximate changes only that object; the input stays parseable by its schema', () => {
  /* … */
});
it('an unknown path or a path to a non-measure throws MeasurePathError', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-engine/measures.test.ts` → FAIL.
- [ ] **Step 3: Implement** as a recursive walk plus `structuredClone` and a path set.
- [ ] **Step 4: Run** the same command → PASS; core coverage stays ≥ 90%.
- [ ] **Step 5: Commit and push at once.** `git add packages/core && git commit -m "feat(core): measureFields and withMeasures (Task 3)"`

**Deviations (as built):**

- The test is `packages/core/src/design-modules/measures.test.ts`: the core-folders rule bars `design-engine` (its tests too) from importing `DESIGN_MODULES`.
- `withMeasures` copies through JSON, not `structuredClone`: core's lib has neither DOM nor Node types, and design inputs are JSON (jsonb). The updates are typed `readonly MeasureField[]` (exported), the same shape `measureFields` returns.

### Task 4: The field outbox (web, no React)

**Files:**

- Create: `apps/web/src/features/field/{idb,outbox,uuid,photo}.ts` and `apps/web/src/features/field/outbox.test.ts`.
- Modify: `apps/web/package.json` (devDependency `fake-indexeddb`), and `apps/web/src/test/setup.ts` (`import 'fake-indexeddb/auto'`).

**Interfaces:**

```ts
// uuid.ts — works in insecure contexts (no crypto.randomUUID there)
export function uuid(): string; // v4 from crypto.getRandomValues

// idb.ts — ~60 lines; database 'og-field' v1, stores: outbox (keyPath id, index seq), snapshots (keyPath key), meta (keyPath key)
export function idb(): Promise<IDBDatabase>;
export function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T>;

// outbox.ts — runs in the page and in the service worker (no document, no window)
export interface OutboxItem {
  readonly id: string; // = the Idempotency-Key
  readonly seq: number; // FIFO
  readonly visitId: string;
  readonly label: string; // "Note", "Photo (after)", "Clock out 16:05"
  readonly method: 'POST' | 'PUT';
  readonly path: string; // "/field/visits/<id>/notes"
  readonly body:
    | { readonly json: unknown }
    | { readonly form: Readonly<Record<string, string>>; readonly file: Blob };
  status: 'pending' | 'sending' | 'failed' | 'conflict' | 'dropped';
  attempts: number;
  nextAt: number; // epoch ms
  error: { readonly status: number; readonly code: string; readonly detail: string } | null;
}
export function enqueue(
  i: Omit<OutboxItem, 'seq' | 'status' | 'attempts' | 'nextAt' | 'error'>,
): Promise<void>;
export function items(): Promise<OutboxItem[]>; // by seq
export function retry(id: string): Promise<void>; // failed/conflict → pending, nextAt = 0
export function discard(id: string): Promise<void>;
export function setCsrf(token: string): Promise<void>; // meta 'csrf', read by drain
export type DrainResult = {
  readonly sent: number;
  readonly waiting: number;
  readonly stopped: 'done' | 'offline' | 'signed-out';
};
/** Sends due items one at a time in seq order. Network error/5xx/429 → backoff 2^attempts s (max 300 s, ±20 %), stop.
 *  401 → stop, keep everything ('signed-out'). 409 ILLEGAL_TRANSITION → 'dropped' (shown once). 409 CONFLICT → 'conflict'.
 *  Other 4xx → 'failed'. 2xx → deleted. An item whose earlier same-visit item is failed/conflict waits behind it. */
export function drain(o?: {
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}): Promise<DrainResult>;
export function saveSnapshot(key: string, value: unknown): Promise<void>; // evicts snapshots older than 2 days
export function loadSnapshot<T>(key: string): Promise<T | undefined>;
export class StorageFullError extends Error {}
/** Throws StorageFullError when navigator.storage says the blob won't fit (2 × size + 20 MB); a QuotaExceededError on write → StorageFullError. */
export function ensureRoom(bytes: number): Promise<void>;

// photo.ts
/** Long side ≤ 2560 px, JPEG 0.85, EXIF orientation applied (createImageBitmap 'from-image'); re-encoding drops all metadata. */
export function shrinkPhoto(file: Blob): Promise<Blob>;
```

`drain` sends `x-csrf-token` from meta, `idempotency-key: <id>` and `credentials: 'include'`. It is serialised in the page with `navigator.locks` when available. Without it, two tabs may send the same item twice, and the server's key makes that harmless (one-line comment).

- [ ] **Step 1: Write the failing tests**

```ts
it('drains FIFO and deletes each item on 2xx; every request carries its id as Idempotency-Key and the CSRF header', async () => {
  /* fake fetch records */
});
it('a lost response: the first send commits on the fake server then throws; the next drain resends the same key; the fake server stores one note (Review Focus 4)', async () => {
  /* fake server keyed by idempotency-key */
});
it('network error → backoff, item stays pending; 401 → stopped "signed-out", nothing removed', async () => {
  /* … */
});
it('409 CONFLICT → conflict and the later same-visit items wait; another visit’s items still go', async () => {
  /* … */
});
it('409 ILLEGAL_TRANSITION → dropped (Review Focus 7)', async () => {
  /* … */
});
it('items survive a reopened database (reload)', async () => {
  /* close + reopen idb */
});
it('ensureRoom throws StorageFullError when estimate leaves less than 2 × size + 20 MB; snapshots older than 2 days are evicted, outbox never (Review Focus 8)', async () => {
  /* stub navigator.storage.estimate */
});
it('uuid() is a v4 uuid and works without crypto.randomUUID', () => {
  /* delete randomUUID in the test */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/field/outbox.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `pnpm add -D --filter @openglazier/web fake-indexeddb` (name it in the report). `shrinkPhoto` is tested in the e2e (jsdom has no canvas); it carries a `shortcut:` comment saying so.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit and push at once.** `git add apps/web && git commit -m "feat(web): field outbox: IndexedDB queue, idempotent FIFO drain, snapshots, storage checks (Task 4)"`

**Deviations (as built):**

- The commit is `feat(web): field outbox (Task 4)` (the lane hand-off name). `DrainResult` is an `interface` (lint rule).
- The FIFO is global: a pending item still in backoff ends the drain (`stopped: 'done'`, `waiting > 0`), so a later item never overtakes it. Only failed/conflict items let other visits' items pass.
- `drain` takes the Web Lock with `ifAvailable`: a second drain while one runs (say, a slow photo upload) answers `{ sent: 0, waiting, stopped: 'done' }` at once instead of queueing behind it. An item left `sending` by a closed tab is sent again.
- `retry` resets any item to pending, due now (also clears a pending item's backoff, for "Sync now"). Problem details come from `toApiError`; the photo's blob is the multipart field `file`.
- `seq` is the store's last `seq` + 1 in the same transaction, not the clock, so a phone clock that jumps back cannot reorder the queue.
- Test notes: Node's `structuredClone` (used by `fake-indexeddb`) turns a jsdom `Blob` into `{}`, so the multipart test stubs it; a full disk is simulated with `fake-indexeddb`'s `_abort('QuotaExceededError')`, which is what a browser's quota abort looks like.

---

## Lane B: api

### Task 5: Idempotency, the field principal and crew device pairing

**Files:**

- Create: `apps/api/src/shared/http/idempotency.ts` + `idempotency.test.ts`; `apps/api/src/modules/field/{devices,routes,index}.ts` + `modules/field/devices.test.ts`.
- Modify:
  - `shared/http/auth-hook.ts`: `Principal`, `FIELD_PREFIX`, the device path, and `PUBLIC_ROUTES`/`PRE_SESSION` += `POST /api/field/pair`.
  - `shared/http/route-table.test.ts`: the device sweep.
  - `app.ts`: the device store into `registerAuth`, and registering `fieldRoutes`.
  - `shared/log.ts`: redact `body.token` on `/api/field/pair`, if the existing redaction doesn't already cover it.
  - `contract.test.ts`.

**Interfaces:**

```ts
// idempotency.ts
export interface Replayable<T> {
  readonly status: number;
  readonly body: T;
}
/** Runs `run` and stores its answer under `scope:key` in one transaction; a resend replays it.
 *  pg_advisory_xact_lock(hashtextextended(scope:key, 0)) serialises concurrent resends.
 *  Missing/non-uuid key → ValidationError('IDEMPOTENCY_KEY_REQUIRED', path 'idempotency-key'), 400.
 *  Same key, different sha256(canonical JSON of `request`) → DomainError('IDEMPOTENCY_KEY_REUSED'), 422.
 *  A thrown error stores nothing (the transaction rolls back). */
export function idempotent<T>(
  prisma: PrismaClient,
  o: {
    readonly scope: string;
    readonly key: string | undefined;
    readonly request: unknown;
    readonly now: Date;
    readonly ttlDays: number;
  },
  run: (tx: Tx) => Promise<Replayable<T>>,
): Promise<Replayable<T> & { readonly replayed: boolean }>;

// auth-hook.ts
export const FIELD_PREFIX = '/api/field/';
export const FIELD_COOKIE = 'og_field';
export type Principal =
  | { readonly kind: 'owner'; readonly userId: string }
  | {
      readonly kind: 'crew';
      readonly deviceId: string;
      readonly crewMemberId: string;
      readonly name: string;
    };
// FastifyRequest gains `principal: Principal | null`. On a field route: a valid og_session → owner; otherwise a valid og_field → crew;
// CSRF is checked against whichever token authenticated (csrfFor(token)). On any other route og_field is ignored (→ 401 without a session).
// AuthDeps gains `devices: FieldDeviceStore`.
export function requirePrincipal(req: FastifyRequest): Principal;
export const keyScope = (p: Principal): string =>
  p.kind === 'owner' ? 'owner' : `crew:${p.crewMemberId}`;

// devices.ts
export interface FieldDeviceStore {
  /** Null when unknown, revoked, expired, or its crew member is inactive. Touches last_seen_at / expires_at (180 d) at most once a minute. */
  read(token: string, now: Date): Promise<Extract<Principal, { kind: 'crew' }> | null>;
}
export function createFieldDeviceStore(prisma: PrismaClient): FieldDeviceStore;
export function createDeviceService(deps: { prisma; clock }): {
  pairingLink(crewMemberId: string, origin: string): Promise<PairingLink>; // mintToken(tx, 'field-pair', id, now, 15 / 1440); url `${base}/pair#${token}`
  pair(
    raw: string,
    meta: { ip: string; userAgent: string },
  ): Promise<{ token: string; csrf: string; crewMemberName: string }>; // findToken(…, 'field-pair'); revoke it in the same tx (single use); label = a short UA summary
  list(crewMemberId: string): Promise<FieldDevice[]>;
  revoke(id: string): Promise<void>;
};
```

`POST /api/field/pair` sets `og_field=<token>; HttpOnly; Path=/api/field; SameSite=Strict; Max-Age=<180 d>[; Secure]` and the `og_csrf` cookie (`Path=/`, readable, like `setSessionCookies`). `Secure` is added whenever `clientOf(req).https`.

- [ ] **Step 1: Write the failing tests**

```ts
// idempotency.test.ts
it('the same key and body twice runs the effect once and replays status + body (Review Focus 4)', async () => {
  /* run inserts a diary note; count = 1; second result.replayed === true */
});
it('two concurrent calls with one key: one effect, both get the same answer', async () => {
  /* Promise.all */
});
it('the same key with a different body is 422 IDEMPOTENCY_KEY_REUSED; a missing key is 400', async () => {
  /* … */
});
it('a thrown error stores no key, so a corrected resend runs', async () => {
  /* … */
});
it('the key expires after ttlDays (the hourly sweep deletes it)', async () => {
  /* … */
});
// devices.test.ts
it('pairing: link → pair sets og_field (HttpOnly, Path=/api/field, SameSite=Strict) → GET /api/field/me is crew; the link a second time is 404 (Review Focus 3)', async () => {
  /* … */
});
it('a pairing link after 15 min is 404; 11 pair attempts in a minute → 429; plain HTTP from a public address → 403 HTTPS_REQUIRED', async () => {
  /* fixed clock */
});
it('revoking the device, or deactivating its crew member, makes the next field request 401', async () => {
  /* … */
});
// route-table.test.ts
it('a crew device is 401 on every route outside /api/field/ (Review Focus 1)', async () => {
  /* for each route in app.printRoutes()/the route table: inject with only the og_field cookie + x-csrf-token */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/http src/modules/field` → FAIL.
- [ ] **Step 3: Implement.** The `/api/field/*` routes register in `modules/field/routes.ts` (only `pair` and `me` in this task; Tasks 6 and 7 add the rest). `GET /field/me` reads the company timezone, units and `instance_settings.field`.
- [ ] **Step 4: Run** the same command, plus `src/contract.test.ts` → PASS.
- [ ] **Step 5: Commit.** `git add apps/api && git commit -m "feat(field): idempotency keys, the field principal and crew device pairing (ADR-013)"`

**Deviations (as built):**

- `FieldDeviceStore` and `CrewPrincipal` are declared in `auth-hook.ts` (the consumer) and implemented in `devices.ts`, so the hook and the field module do not import each other (depcheck counts `import type` cycles).
- `createDeviceService` already has `list` and `revoke` (the revocation test needs them); Task 8 only adds their routes. The pairing token is `mintToken(tx, crewMemberId, now, 'field-pair', now + 15 min)`: `TokenKind` gains `'field-pair'`, and `sales/index.ts` also exports `hashToken`.
- The pair route's `og_csrf` cookie is `Path=/; SameSite=Lax` like `setSessionCookies`; `og_field` is `HttpOnly; Path=/api/field; SameSite=Strict`, both with `Max-Age` 180 d and `Secure` over HTTPS.
- `shared/log.ts` is unchanged: request bodies are never logged; `log.test.ts` now proves a pairing body token stays out of the log.
- `idempotent()` runs its transaction with a 30 s timeout (Prisma's default is 5 s), because site measures solve inside it.

### Task 6: Field reads: today's visits and the visit bundle; visit tasks seeded on booking

**Files:**

- Create: `modules/scheduling/visit-tasks.ts` and `modules/field/service.ts`; `modules/field/read.test.ts`.
- Modify:
  - `modules/scheduling/{visits,index}.ts`: `create` calls `seedVisitTasks`; `VisitSchema`'s new fields; export the tasks API.
  - `modules/sales/application/work-orders.ts`: `sheet()`, which `pdf()` then uses.
  - `modules/sales/index.ts`: export `WorkOrderSheet`.
  - `modules/field/routes.ts` and `contract.test.ts`.

**Interfaces:**

```ts
// work-orders.ts — pdf() keeps its output byte-for-byte (the existing PDF tests are the check)
export interface WorkOrderSheet {
  readonly job: {
    number: string;
    title: string;
    customer: string;
    site: string | null;
    access: string;
  };
  readonly glass: GlassRow[];
  readonly picking: PickingRow[];
  readonly views: { item: string; plan: string; elevation: string }[];
  readonly designs: { designId: string; item: string }[];
}
// WorkOrderService gains sheet(id): Promise<WorkOrderSheet>

// visit-tasks.ts (scheduling)
export function seedVisitTasks(
  tx: Tx,
  visitId: string,
  wo: { kind: WorkOrderKind; jobId: string; jobItemIds: readonly string[] },
): Promise<void>;
export function listVisitTasks(db: Tx | PrismaClient, visitId: string): Promise<VisitTask[]>;

// field/service.ts
export function createFieldService(deps: {
  prisma;
  workOrders: WorkOrderService;
  designs: DesignService;
  storage: ObjectStorage;
  clock;
}): {
  visits(p: Principal, date: string): Promise<Visit[]>;
  visit(p: Principal, id: string): Promise<FieldVisit>;
  /** The one scope check: the visit exists and, for crew, lists the member and starts in [today − 1, today + 8) local. Else NotFoundError. */
  visible(p: Principal, visitId: string, db?: Tx): Promise<VisitRow>;
};
```

- The `visit(…)` bundle includes:
  - `visit` (the Phase 7 DTO);
  - `customerPhone` and `accessNotes` from the job's customer and site;
  - `workOrderNotes`;
  - `sheet(woId)` for `glass`, `picking` and `drawings`;
  - `designs`, from each sheet design's current `designs.get(id)`: `version`, name and `measureFields(input)` labelled with the path;
  - `tasks`;
  - `timeLogs` (all people);
  - `entries` (diary entries with the tag `visit:<id>`, mapped like `DiaryService.list`);
  - `fetchedAt`.

  There are no prices anywhere; a test walks the JSON for `cents` keys.

- `visits(p, date)`: the local day via `zonedDayRange`. For crew, a date outside the window is `404`, and only their own visits are listed. Cancelled visits are left out.

- [ ] **Step 1: Write the failing tests**

```ts
it('booking a visit for a WO with two items seeds two pending tasks; a WO with none seeds "Install"', async () => {
  /* … */
});
it('GET /field/visits?date=today lists the day’s visits for the owner; a device sees only its crew member’s', async () => {
  /* dates via zonedParts on the fixed clock */
});
it('a device asking for another crew’s visit, or one 8 days out, gets the same 404 as a random uuid (Review Focus 2)', async () => {
  /* compare bodies minus traceId */
});
it('the bundle has the glass list, picking rows, both SVG views per design, tasks and measures; no "cents" key anywhere', async () => {
  /* SYNTHETIC shower WO */
});
it('the WO PDF HTML is unchanged after the sheet() split', async () => {
  /* existing work-orders.test.ts passes unchanged */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/field src/modules/scheduling src/modules/sales/work-orders.test.ts` → FAIL on the new tests.
- [ ] **Step 3: Implement.** depcheck: `field` imports `scheduling`, `sales`, `design` and `diary` only through their `index.ts`.
- [ ] **Step 4: Run** the same command, plus contract and route-table → PASS.
- [ ] **Step 5: Commit.** `git add apps/api && git commit -m "feat(field): today's visits and the offline visit bundle (glass, picking, drawings, tasks, measures); visit tasks seeded on booking"`

**Deviations (as built):**

- `GET /field/visits` reuses `VisitService.list` (`to` = date + 1; a device adds its `crewMemberId`), so field and office lists agree, conflicts included. `visible()` compares company-local dates `[today − 1, today + 7]`.
- `VISIT_INCLUDE` also loads each visit's task outcomes, so `toVisit` counts `tasks` with no extra query (the `TODO(Task 6)` is gone). `seedVisitTasks` is called from `VisitService.create` with the same titles as the 0009 backfill.
- `diary/index.ts` exports `readEntry(db, storage, id)` and `taggedEntries(db, storage, tag)` (the DTO mapper moved to module level): `DiaryService.list` has no tag filter, and a write's answer must be read inside its transaction.
- `scheduling/time-logs.ts` starts here with `listTimeLogs`/`toTimeLog` for the bundle.
- `WorkOrderService.pdf()` builds from the private `build(id)` that also backs `sheet()`; the PDF input is unchanged (the existing PDF tests pass as they were).

### Task 7: Field writes: notes, photos, clock in/out, outcomes, measures, Done

**Files:**

- Create: `modules/scheduling/time-logs.ts`; `modules/field/write.test.ts`.
- Modify:
  - `modules/scheduling/{visit-tasks,visits,index}.ts`: `setOutcome`, `markDone`, `VISIT_FLOW` gains `complete`, and `update`/`cancel` refuse `DONE`.
  - `modules/sales/{application/work-orders.ts,index.ts}`: `completeWorkOrderInTx`.
  - `modules/field/{service,routes}.ts` and `contract.test.ts`.

**Interfaces:**

```ts
// visits.ts (scheduling): every live status gains complete → 'DONE'; DONE: {}.
export function markDone(
  tx: Tx,
  visitId: string,
  o: { at: Date; signedBy: string | null; signatureKey: string | null; actor: Actor },
): Promise<'done' | 'already-done'>;
// visit-tasks.ts
export function setOutcome(tx: Tx, taskId: string, o: VisitTaskOutcome): Promise<VisitTask>; // the visit must be live and not DONE → else ILLEGAL_TRANSITION
// time-logs.ts
export function clockIn(
  tx: Tx,
  visitId: string,
  crewMemberId: string | null,
  c: ClockIn,
  now: Date,
): Promise<TimeLog>;
export function clockOut(
  tx: Tx,
  logId: string,
  crewMemberId: string | null,
  c: ClockOut,
  now: Date,
): Promise<TimeLog>;
export function checkSkew(at: Date, now: Date): void; // > now + 5 min or < now − 7 d → fieldError('at', …)
export function labourMinutes(db: Tx | PrismaClient, jobId: string): Promise<number>; // closed logs, floor per log
// sales/index.ts
export function completeWorkOrderInTx(tx: Tx, id: string, actor: Actor): Promise<void>; // WO_FLOW complete, diary + audit wo.complete, as WorkOrderService.complete does
```

Each route calls `requirePrincipal`, `visible(…)`, then `idempotent(prisma, { scope: keyScope(p), key: req.headers['idempotency-key'], request: { route, params, body }, now, ttlDays: FIELD_KEY_TTL_DAYS }, (tx) => …)`. It sets `Idempotency-Replayed: true` on a replay.

- **Notes:** `addEntry(tx, { jobId, kind: 'note', body: '<who>: <body>', tags: ['field', 'visit:<id>'] })`.
- **Photos:**
  - `sniffUpload` (an image only, else `400 file`), `normaliseImage`, then `storage.put`. The put happens before the transaction: content-addressed, so a retry is the same file and an orphan file is harmless.
  - Then, in the transaction, `addEntry(… kind 'photo', attachments: [{ key, mime, bytes, tags: attachmentTags }])`.
  - The request hash is sha256(file) + the fields.
- **Clock-in:**
  - `checkSkew`.
  - An existing id with the same visit, person and `clockIn` → `201` with that log (resend); an existing id otherwise → `409 CONFLICT`.
  - The partial unique index → `409 ALREADY_CLOCKED_IN`.
  - When `stampLocation` is off, the server drops `lat`/`lng`.
- **Clock-out:**
  - `checkSkew`, then `at > clockIn` and ≤ 16 h (else `400 at`).
  - The same value on a closed log → `200`; a different value → `409 CONFLICT`.
  - A crew device may close only its own member's logs (`404` otherwise).
- **Outcome:** `setOutcome`; diary `system` "<who>: <task> — unsuccessful: <note>" for partial and unsuccessful only.
- **Measures:** `FieldMeasuresWrite` → the design must be in the visit sheet of a visible visit (`404`).
  - If every path already has the sent value and accuracy → `200` with the current `FieldDesign` (idempotent by state, no write).
  - Otherwise `withMeasures` (a `MeasurePathError` → `400 measures.<i>.path`), then `designs.update(id, { version, input })` (a stale version → `409 CONFLICT`).
  - Then a diary `note` "Site measures for <design>: <label> <formatMeasured> (approximate)…".
  - This route is wrapped by `idempotent` only for the key check and reuse detection: its effect runs in the design service's own transaction, so the stored answer is written after success (`shortcut:` comment, Review Focus 5).
- **Done:**
  - Every task non-pending, else `422 VISIT_TASKS_PENDING`.
  - A signature: base64 decoded ≤ 256 KB, `sniffUpload` = PNG (else `400 signaturePng`), `normaliseImage`, then `storage.put`.
  - Then `markDone`. When `already-done` → `200`, no new effects.
  - Diary: `acceptance` "Work signed off by <name> (<WO number>)" with the signature attachment when signed, else `system` "Visit done: 3 complete, 1 partial (<WO number>)".
  - When `completeWorkOrder`: the WO must be `ISSUED` (else `409 ILLEGAL_TRANSITION`), then `completeWorkOrderInTx` (the job moves to MEASURED / AWAITING_INVOICE through `v_job_progress`, unchanged).
  - Actor: `{ actorId: p.kind === 'owner' ? p.userId : null, ip }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('a note sent twice with one key is one diary entry tagged visit:<id>; the second answer is replayed (Review Focus 4)', async () => {
  /* … */
});
it('a photo with GPS EXIF is stored without EXIF; tagged after + show_customer; an SVG is 400 file (Review Focus 9)', async () => {
  /* sharp-generated SYNTHETIC JPEG with withExif GPS */
});
it('clock in → clock out → 2 h log; the same clock-out again is 200; another value is 409 CONFLICT', async () => {
  /* … */
});
it('a second open clock-in for the same person is 409 ALREADY_CLOCKED_IN; owner and crew can be open together', async () => {
  /* … */
});
it('at 6 min in the future or 8 days ago is 400 at (Review Focus 8)', async () => {
  /* fixed clock */
});
it('unsuccessful without a note is 400 note; with a note it is stored with a diary line (roadmap exit)', async () => {
  /* … */
});
it('Done with a pending task is 422 VISIT_TASKS_PENDING; after outcomes it is DONE with a signed-off acceptance entry and the signature attachment', async () => {
  /* … */
});
it('Done with completeWorkOrder on an ISSUED install WO completes it once (one wo.complete audit row on a resend) and the job is AWAITING_INVOICE', async () => {
  /* … */
});
it('the office cancels the visit: a queued note still lands; the outcome and Done are 409 ILLEGAL_TRANSITION (Review Focus 7)', async () => {
  /* … */
});
it('a measure write with the current version re-solves the design; approximate → MEASURE_APPROXIMATE on the design; PO send refuses it (Review Focus 5)', async () => {
  /* reuse procurement.test-support */
});
it('a measure write with a stale version and other values is 409; the same values after success are 200 with no new version', async () => {
  /* … */
});
it('PUT /visits/:id or cancel on a DONE visit is 409 ILLEGAL_TRANSITION', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/field src/modules/scheduling` → FAIL on the new file.
- [ ] **Step 3: Implement.** The field write routes get a 120/min per-principal rate limit (`keyGenerator` = `keyScope`).
- [ ] **Step 4: Run** the same command, plus contract and route-table → PASS.
- [ ] **Step 5: Commit.** `git add apps/api && git commit -m "feat(field): notes, photos, clock in/out, task outcomes, site measures and Done with sign-off, each exactly once"`

**Deviations (as built):**

- `markDone(tx, visitId, { at, signedBy, signatureKey })` takes no actor: the only audited effect is the work order's, and `completeWorkOrderInTx(tx, id, actor, now)` writes it (the shared `moved()` helper behind `WorkOrderService.move`). The pending-task check (`422 VISIT_TASKS_PENDING`) sits inside `markDone`, after the row lock and after the `CANCELLED` transition check, so a cancelled visit answers `409` first.
- `ConflictError` gains the code `ALREADY_CLOCKED_IN`. `DesignService.update` (and the repo) take `actorId: string | null`, so a device's measures record `created_by = NULL`.
- Done's answer is `toVisit(row, [])` read inside the key's transaction: a done visit reports no conflicts in that answer (`GET /visits/:id` still computes them).
- A field photo must be an image (`400 file` for a PDF too); the request hash is `sha256(file)` plus `body` and `attachmentTags`. Field diary lines are `<who>: …`, and outcome, Done and measure lines are tagged `field` + `visit:<id>` too.
- Review Focus 5's PO refusal is not re-tested here: the test asserts `MEASURE_APPROXIMATE` on the design result, which Phase 6's PO send already refuses.
- An unseen visit's time log, task or design is a `404` naming that log, task or design, never the visit.

### Task 8: Owner side: devices, time-log edits, field settings, labour in costing

**Files:**

- Modify: `modules/field/routes.ts` (the owner routes), `modules/scheduling/{time-logs,routes}.ts` (`GET /jobs/:id/time-logs`, `PUT /time-logs/:id`, `GET /visits/:id/field`), and `modules/procurement/application/reworks.ts` + `procurement/index.ts` (labour); `contract.test.ts`.
- Test: `modules/field/owner.test.ts` and `modules/procurement/reworks.test.ts` (extend).

**Interfaces:** the owner rows of the Task 1 table.

- `PUT /time-logs/:id`: a version guard; `source = 'office'`; the same CHECKs (`400` on `clockOut`). It may set an open log's clock-out.
- `costing(jobId)`:
  - `labour.minutes = labourMinutes`, imported from `scheduling/index.ts`;
  - `labour.cost = Money.fromCents(minutes) × rate ÷ 60`, half-up, through the `Money` API (no `number` money);
  - `actualMarginBp` over `actual + labour.cost`, and null only while nothing is received **and** `minutes === 0`.
- `GET /visits/:id/field`: `signatureUrl` is a 1 h signed URL.

- [ ] **Step 1: Write the failing tests**

```ts
it('pair link for an inactive crew member is 409; list shows label and last seen; DELETE revokes', async () => {
  /* … */
});
it('the owner edits a log to 1 h 30; source office; a stale version is 409', async () => {
  /* … */
});
it('costing: 90 + 45 min at $85/h → labour 135 min, $191.25; margin counts it; no logs → labour 0 and the Phase 6 cases unchanged', async () => {
  /* 135 × 8500 / 60 = 19125 cents exactly */
});
it('GET /visits/:id/field shows tasks with outcomes, logs and the sign-off with a signed signature URL', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/field src/modules/procurement` → FAIL on the new tests.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, plus contract and route-table → PASS.
- [ ] **Step 5: Commit.** `git add apps/api && git commit -m "feat(field): owner pairing and revocation, time-log edits, field settings; labour minutes and cost in job costing"`

**Deviations (as built):**

- `GET/PUT /settings/field` and the three device routes live in `modules/field/routes.ts`; `GET /jobs/:id/time-logs`, `PUT /time-logs/:id` and `GET /visits/:id/field` live in `scheduling/routes.ts`, whose deps gain `prisma` and `storage` (the report signs the signature URL for 1 h).
- `PUT /time-logs/:id` maps a reopened log that clashes with another open one (`time_logs_one_open`) to `409 ALREADY_CLOCKED_IN`.
- `actualMarginBp` is non-null once a quote is accepted and either something is received or `minutes > 0`; the labour cost is `rate.mulFrac(minutes, 60)` (half-up), and the `TODO(Task 8)` is gone.

---

## Lane C: web field app

### Task 9: Data layer and MSW mocks

**Files:**

- Create: `apps/web/src/features/field/api.ts`, `apps/web/src/mocks/field-handlers.ts` and `apps/web/src/mocks/field-handlers.test.ts`.
- Modify: `apps/web/src/mocks/work-db.ts` (state: visit tasks, time logs, devices, field settings, idempotency keys, sign-offs), `mocks/browser.ts` and `test/server.ts`.

**Interfaces:**

- Query options mirroring `features/schedule/api.ts`: `fieldMeQuery`, `fieldVisitsQuery(date)` and `fieldVisitQuery(id)`. The visit query uses a `queryFn` that saves the bundle with `saveSnapshot` on success and returns `loadSnapshot` on a `NetworkError`, with `meta: { offline: true }` so the page can show "Offline copy from 08:12". `networkMode: 'offlineFirst'`.
- **Writes never call `apiFetch` directly:** `fieldWrite.note(visitId, body)`, `photo(visitId, blob, tags, body)`, `clockIn(visitId, at, pos?)`, `clockOut(logId, at)`, `outcome(taskId, o)`, `measures(designId, version, list)` and `done(visitId, d)` each `enqueue` an outbox item and then kick `drain()`. A `useOutbox()` hook polls `items()` every second while any item is waiting, and on `online`/`visibilitychange`.
- Owner-side queries and mutations: `devicesQuery(crewId)`, `devicesApi` (`pair`, `revoke`), `timeLogsQuery(jobId)`, `timeLogsApi.update`, `visitFieldQuery(visitId)` and `fieldSettingsQuery`/`fieldSettingsApi`.
- **The mock refuses what the api refuses:**
  - a missing `idempotency-key` → `400 IDEMPOTENCY_KEY_REQUIRED`;
  - the same key → the stored answer with `idempotency-replayed`;
  - the same key with another body → `422`;
  - unsuccessful or partial without a note → `400 note`;
  - Done with a pending task → `422 VISIT_TASKS_PENDING`;
  - an outcome or Done on a cancelled visit → `409 ILLEGAL_TRANSITION`;
  - a stale measures version with other values → `409 CONFLICT`;
  - a second open clock-in → `409 ALREADY_CLOCKED_IN`;
  - a skewed `at` → `400 at`;
  - a used pairing token → `404`.

  The mock computes `measureFields` with the real core function. Mock-only shortcuts, named in the file: photos are stored as blob URLs, and drawings are the real `drawPlanSvg`/`drawElevationSvg` of the design's result.

- [ ] **Step 1: Write the failing tests**

```ts
it('mock: a note sent twice with one key is one entry; the second response has idempotency-replayed', async () => {
  /* … */
});
it('mock: unsuccessful without a note is 400 note; Done with a pending task is 422', async () => {
  /* … */
});
it('mock: a stale measures version is 409; the same values are 200', async () => {
  /* … */
});
it('fieldVisitQuery falls back to the IndexedDB snapshot when fetch throws', async () => {
  /* fake-indexeddb + MSW network error */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/mocks/field-handlers.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, plus `pnpm --filter @openglazier/web exec vitest run` → PASS.
- [ ] **Step 5: Commit.** `git add apps/web && git commit -m "feat(web): field data layer over the outbox and MSW mocks that refuse what the api refuses"`

**Deviations (as built):**

- `fieldMeQuery`, `fieldVisitsQuery(date)` and `fieldVisitQuery(id)` resolve to `{ data, offline }` (not `meta: { offline }`). The day list and `me` are saved too (keys `day:<date>` and `me`), so Today opens offline; the saved copy is used on a `NetworkError` or a 5xx.
- `fieldWrite.outcome(visitId, taskId, title, o)`, `clockOut(visitId, logId, at)` and `done(visitId, d)` take the visit id and a label, which the outbox item needs. `pairApi.pair(token)` is extra.
- `useOutbox()` returns `{ items, stopped }` (the last drain's stop, for the 401 hint). `syncNow(force?)` queues page drains behind each other (no Web Locks on plain HTTP or in jsdom, and a forced drain must not race one that is backing off) and copies `og_csrf` into IndexedDB before each drain.
- Mock state lives in `WorkDb`: `visitTasks`, `timeLogs`, `devices`, `pairTokens`, `fieldDevice` (stands in for the `og_field` cookie), `fieldSettings`, `signOffs` and `idempotency`. Tasks are seeded at booking, and on first sight for older visits (`visitTasksOf`, `work-db.ts`). The schedule mock's `view` is exported and fills `doneAt`, `tasks` and `signedBy`; the costing mock counts labour from closed logs (both `TODO(Task 9)`s are gone). `design-handlers.saveDesignInput` solves a measures write.
- The mock keeps a key only for a 2xx answer (the api's transaction rolls back on an error), and measures keep no key (idempotent by state). Mock-only: `navigator.onLine === false` answers a network error, so `context.setOffline` works with the MSW worker.
- Test helpers `src/test/field.ts` (`fieldVisit`, `send`).

### Task 10: Field shell, pairing page, today's visits and the visit page (read)

**Files:**

- Create: `features/field/{FieldRoot,TodayPage,VisitPage,VisitHeader,GlassList,PickingList,Drawings,TaskList,PairPage}.tsx` and `features/field/field.test.tsx`.
- Modify:
  - `router.tsx`: `/field`, `/field/visits/$id` and `/pair` as public-shell routes beside `p/$token`, lazy, no office `Shell`.
  - `Shell.tsx`: `['/field', 'Field']` in `WORK_NAV`.
  - `.dependency-cruiser.cjs`: rule `field-no-3d`, so `apps/web/src/features/field` must not reach `three` or `apps/web/src/features/design`.

**Interfaces:**

- **`FieldRoot`:**
  - It calls `fieldMeQuery`. A `401` shows "This phone isn't paired. Owner: sign in. Crew: ask for a pairing link", with a link to `/login?next=/field`.
  - A header with the name, the `SyncBar` (Task 11), and "Office" (owner only).
  - The HTTPS banner when `!isSecureContext`.
  - It calls `setCsrf()` from the `og_csrf` cookie on mount.
- **`TodayPage`:**
  - The date (company timezone, ‹ › days, "Today").
  - Visit cards in time order, each showing: the local time range and arrival window, kind, WO number, customer, address, crew colour dots, the status badge (Confirmed, Change requested, Done ✓), the highlight, "Ready offline" once its bundle is saved, and pending sync counts.
  - It pre-fetches every visit's bundle once online.
- **`VisitPage`:**
  - Customer, `tel:` phone, address, a **Directions** link (`directionsUrl`, new tab), access notes, WO notes, highlight.
  - Sections in this order: Tasks, Glass, Picking (tick boxes are local only, kept in `sessionStorage`; `shortcut:`), Drawings (an `<img>` data URL per view, tap for full screen with native pinch zoom), Measures, Photos & notes, Time, Finish.
  - "Offline copy from <time>" when it is served from the snapshot.
- **`PairPage`:**
  - It reads `location.hash` (then clears it with `history.replaceState`), posts `/field/pair`, shows "Paired as <name>" and goes to `/field`.
  - A `404` shows "This link has expired or was already used. Ask for a new one."
- Every text comes through React (no `dangerouslySetInnerHTML`). The touch targets are ≥ 44 px.

- [ ] **Step 1: Write the failing tests**

```ts
it('today lists the day’s visits in the company timezone with directions links and a Done badge', async () => {
  /* MSW; times via zonedParts */
});
it('the visit page shows glass rows with formatCut sizes, picking rows, and drawings as <img> data URLs (no inline <svg>) (Review Focus 9)', async () => {
  /* … */
});
it('a customer named "<script>x</script>" renders as text', async () => {
  /* … */
});
it('offline: the visit page renders the saved snapshot and says "Offline copy"', async () => {
  /* MSW network error after one online load */
});
it('pair page: posts the fragment token, clears the hash, shows the crew name', async () => {
  /* … */
});
it('unpaired and signed out: shows the pairing hint, not the login redirect loop', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/field/field.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with Mantine (`Card`, `Badge`, `Table`) as one scrolling page with section anchors, not tabs.
- [ ] **Step 4: Run** the same command, plus `pnpm -w depcheck` (the new rule) → PASS.
- [ ] **Step 5: Commit.** `git add apps/web .dependency-cruiser.cjs && git commit -m "feat(web): field app shell, crew pairing page, today's visits and the offline-ready visit page"`

**Deviations (as built):**

- `GlassList`, `PickingList`, `Drawings` and the section frame live in `VisitPage.tsx`; `ui.ts` holds `TOUCH` and `clock` (it breaks a `FieldRoot` ↔ `SyncBar` import cycle).
- No crew colour dots on Today: a crew phone can't read `/crew-members` (`shortcut:` in `TodayPage.tsx`).
- The pair page shows "Paired as <name>" with an "Open today's visits" button rather than navigating away at once. It posts through a query keyed by the token, so React's double mount posts the single-use token once.
- `router.tsx`: the global 401 → `/login` redirect skips `/field` and `/pair` (the page shows the pairing hint). `routes/login.tsx` honours `?next=/field` (only that value). `Shell.tsx`'s office "You are offline" banner is hidden on `/field`.
- Drawings use the house `dark.css` invert in dark mode, like the designer pages.
- `field-no-3d` exempts `*.test.tsx` (tests seed designs through `features/design/api`).

### Task 11: Capture and sync: notes, photos, outcomes, clock, measures, sign-off and Done

**Files:**

- Create: `features/field/{NoteForm,PhotoCapture,OutcomeDialog,ClockPanel,MeasuresForm,FinishPanel,SignaturePad,SyncBar,ConflictDialog}.tsx` and `features/field/capture.test.tsx`.

**Interfaces:**

- **`PhotoCapture`:**
  - `<input type="file" accept="image/*" capture="environment" multiple>` (no `getUserMedia`, so it works over plain HTTP).
  - Tag chips: Before, After, Measurement, Show customer.
  - An optional caption.
  - Per photo: `shrinkPhoto`, then `ensureRoom`, then `fieldWrite.photo`. A `StorageFullError` shows its message, and nothing is queued.
- **`OutcomeDialog`:** Complete, Partial or Unsuccessful. The note is required for the last two (Save stays disabled until it is filled, plus the zod error under the field).
- **`ClockPanel`:**
  - "Clock in" or "Clock out", showing the running time, and every log on the visit.
  - When `me.stampLocation` is on, clock-in first tries `navigator.geolocation.getCurrentPosition` (5 s, `maximumAge` 60 s), rounds the fix to 4 decimals and sends none when it is denied or unavailable.
  - The open log's id is kept locally, so clock-out works offline before the server has answered.
- **`MeasuresForm`:**
  - Per design, one row per `measures[]` entry: the label, a length input (`parseLength`, with the install's units and the metric toggle), and an "Approximate" switch.
  - Save sends only the changed rows with the bundle's `version`.
  - An approximate value shows "Ordering is blocked until this is re-measured".
- **`FinishPanel`:**
  - The open task count. Done is disabled while any task is pending.
  - The "Customer name" input, the `SignaturePad` and "Finish the work order" (shown when the WO is `ISSUED`, ticked when every task is complete).
  - A warning when the current person is still clocked in, with a "Clock out now" button.
- **`SignaturePad`:**
  - A `<canvas>` with Pointer Events (`touch-action: none`), Clear, and `toBlob('image/png')`. The PNG is base64-encoded into `signaturePng`.
  - It is keyboard accessible through its typed-name alternative (the name alone is a valid sign-off).
- **`SyncBar`:**
  - "All synced", "3 waiting" or "Offline · 3 waiting", plus **Sync now**.
  - It opens a sheet listing every item with its label and state (waiting, sending, needs attention, dropped notice) and Retry or Discard on failed items.
  - A `401` stop shows "Sign in (owner) or re-pair (crew) to send 3 waiting items". **Nothing is deleted** except by Discard, which asks first.
  - The owner's logout from the field header warns when items are waiting.
- **`ConflictDialog`** (a measures `409`): "Changed in the office: 36 1/8\" (accurate). Yours: 36 1/4\" (approximate)", with **Use mine** (refetch the version, re-enqueue with a new key) or **Keep office value** (discard).
- **Optimistic display:** pending notes, photos (an object URL), outcomes and logs are overlaid on the bundle and marked "Waiting to sync".

- [ ] **Step 1: Write the failing tests**

```ts
it('Unsuccessful: Save is disabled until a note is typed; the queued item carries the note (roadmap exit, Review Focus 6)', async () => {
  /* … */
});
it('offline: note + clock-out are queued and shown "Waiting to sync"; back online they drain and the bar says All synced', async () => {
  /* MSW network error toggle */
});
it('a measures 409 opens the conflict dialog; Use mine resends with the new version and a new key', async () => {
  /* … */
});
it('a dropped ILLEGAL_TRANSITION item shows the "office cancelled this visit" notice once (Review Focus 7)', async () => {
  /* … */
});
it('storage full: the photo is refused before queueing and the message says so', async () => {
  /* stub ensureRoom */
});
it('Done is disabled with a pending task; with a name and signature it queues one done item with signedBy and signaturePng', async () => {
  /* canvas toBlob stubbed in jsdom */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/field/capture.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with the house patterns (`fields.tsx`, `applyFieldErrors`, `WriteError`).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit.** `git add apps/web && git commit -m "feat(web): field capture (photos, notes, outcomes, clock, measures, sign-off, Done) with per-item sync status and conflict handling"`

**Deviations (as built):**

- Files: `Capture.tsx` (`NoteForm`, `PhotoCapture`, `PendingPhotos`, `OutcomeDialog`, `TaskList`, `ClockPanel`, `MeasuresForm` and the `pendingOf` overlay), `FinishPanel.tsx` (with `SignaturePad`) and `SyncBar.tsx` (with `ConflictDialog`).
- The open log's id comes from the outbox overlay (a queued clock-in) or the bundle, so no separate local copy is kept.
- The dropped notice is a Mantine notification. Resolve opens only for a measures conflict; any other conflict (a clock-out the office changed) offers Discard, since a retry would conflict again.
- The owner's field header has Sign out, which warns with the waiting count (native confirm).
- Measure rows are labelled with the path, with a metric switch per design. The signature PNG is painted on white, so it reads on any background.

### Task 12: Service worker, background sync, persistence and installability

**Files:**

- Create: `apps/web/src/sw.ts` and `apps/web/src/features/field/sw-register.ts`.
- Modify:
  - `apps/web/vite.config.ts`: `strategies: 'injectManifest'`, `srcDir: 'src'`, `filename: 'sw.ts'`, `injectManifest: { globPatterns }` (the same globs as today), `manifest.start_url: '/field'`, and `manifest.shortcuts` with Today.
  - `apps/web/package.json`: devDependencies `workbox-precaching` and `workbox-routing`.
  - `features/field/FieldRoot.tsx`: `persist()` once, and the install hint.

**Interfaces:**

```ts
// sw.ts
/// <reference lib="webworker" />
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api\//, /^\/internal\//, /^\/healthz/, /^\/readyz/],
  }),
);
// No runtime caching: API responses are never cached (Phase 1 rule).
self.addEventListener('sync', (e) => {
  if (e.tag === 'og-outbox') e.waitUntil(drain());
});
self.addEventListener('message', (e) => {
  if (e.data === 'drain') void drain();
});
// sw-register.ts: after enqueue → registration.sync?.register('og-outbox') when SyncManager exists; else nothing (iOS).
```

- `injectRegister` stays `script-defer` and `registerType` stays `autoUpdate`. `assert-no-msw.mjs` and `assert-lazy-three.mjs` must still pass on the built `dist` (`sw.js` must not import MSW or three).
- The install hint shows on the field header when `beforeinstallprompt` fired (Android). On iOS Safari, when not in standalone mode, it says "Share → Add to Home Screen". It is dismissible and remembered in `localStorage`.

- [ ] **Step 1: Write the failing tests**

```ts
// The built sw.js itself is checked by the build's assert scripts and Task 14's e2e.
it('sw-register registers the og-outbox sync tag when SyncManager exists, and does nothing without it (iOS)', async () => {
  /* stub navigator.serviceWorker.ready */
});
it('persist() is requested once and its result remembered', async () => {
  /* stub navigator.storage */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/field` → FAIL on the new test.
- [ ] **Step 3: Implement.** `pnpm add -D --filter @openglazier/web workbox-precaching workbox-routing` (name them in the report). Run `pnpm --filter @openglazier/web build`; it must exit 0 with both assertion scripts passing.
- [ ] **Step 4: Run** the same command, plus the build → PASS.
- [ ] **Step 5: Commit.** `git add apps/web && git commit -m "feat(web): injectManifest service worker: app-shell precache and background outbox sync; storage persistence; field start URL"`

**Deviations (as built):**

- `sw.ts` types the few service-worker members it uses (the app's tsconfig has the DOM lib only) and declares `Window.__WB_MANIFEST`. It calls `skipWaiting` and `clients.claim` for `registerType: 'autoUpdate'`.
- `sw-register.ts` also holds `persistOnce()`; `requestSync()` runs after every enqueue. The built `sw.js` is about 39 kB gzipped (zod comes in through `toApiError`).
- Task 14's mock half: `e2e/field.spec.ts` runs on phone and desktop (outcome, photo, clock in, offline note and clock-out, reconnect, signature, Done, calendar). It uses `context.setOffline` with the mock's `navigator.onLine` check, and it does not reload offline (the dev server has no service worker). `e2e-real/phase8.spec.ts` is a skipped placeholder (`TODO(Task 14)`). `e2e/helpers.ts`'s `shot` gains a `fullPage` flag.

---

## Lane D: web office side

### Task 13: Crew devices, field settings, visit outcomes and time, labour, D19 and the phone pass

**Files:**

- Modify:
  - `features/schedule/SchedulingSettings.tsx`: each crew row gets "Phones": Pair a phone (a dialog with the link, Copy, `sms:` and `mailto:`, and the countdown to expiry), plus the device list with last seen and Revoke.
  - `routes/settings.tsx`: a "Field" tab with the location stamp switch.
  - `features/schedule/VisitDialog.tsx`: a read-only "On site" section from `visitFieldQuery` (tasks with outcomes and notes, time logs, sign-off with the signature image). Move, Edit and Cancel are disabled on `DONE`.
  - `features/schedule/VisitCard.tsx`: `DONE` greyed with a ✓.
  - `features/jobs/CostingPanel.tsx`: a labour row (minutes as `h:mm`, cost), plus a time-log table with inline edit (`TimeLogEdit`, `409` → reload).
  - `features/design/designer-shell.tsx` (D19): when opened with `?jobId=` (the job page's item link adds it), a "Measurement photos" strip from `GET /jobs/:id/diary?kind=photo`, filtered client-side to the `measurement` tag; tap for full size.
  - `features/jobs/JobPage.tsx`: the item's design link carries `?jobId=`.
- Create: `features/schedule/field-office.test.tsx` and `apps/web/e2e/phone-office.spec.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
it('Pair a phone shows the link once with Copy and an expiry countdown; Revoke removes the device', async () => {
  /* … */
});
it('the visit dialog shows outcomes, logs and the sign-off of a DONE visit and disables Move/Cancel', async () => {
  /* … */
});
it('costing shows labour 2:15 and $191.25; editing a log updates it', async () => {
  /* … */
});
it('the designer opened from a job item shows its measurement photos and not its other photos', async () => {
  /* … */
});
// e2e/phone-office.spec.ts (phone project only): customer → job → shower design → quote → work order on a 390 px viewport; no horizontal scroll on each page (F7, Q15)
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/schedule/field-office.test.tsx` and `pnpm --filter @openglazier/web e2e:docker -- --project=phone e2e/phone-office.spec.ts` → FAIL.
- [ ] **Step 3: Implement.** Fix any overflow the phone spec finds in the page that owns it, using Mantine responsive props only and no new layout system. List the pages touched under Deviations.
- [ ] **Step 4: Run** the same commands → PASS.
- [ ] **Step 5: Commit.** `git add apps/web && git commit -m "feat(web): crew phone pairing and revocation, field settings, on-site outcomes and time in the visit dialog, labour in costing, measurement photos in the designer, phone pass"`

**Deviations (as built):**

- The phone pass (`e2e/phone-office.spec.ts`, phone project) found no page that scrolls sideways at 390 px (customers, customer, job, shower designer, quote, job with a work order), so no page was touched for overflow. The spec's second test (both projects) books a visit, writes its clock-in/out, outcomes and a signed Done through the field routes, and saves the MOCK screenshots of the pairing dialog and the visit field report.
- `VisitCard` lives in `TimeGrid.tsx`: a `DONE` card is greyed with a ✓ and can be neither dragged nor nudged. The visit dialog shows "On site" (from `visitFieldQuery`) for any visit once something was recorded, and disables its fields, Save and Cancel on `DONE`.
- The Field tab's panel is `FieldSettingsPanel` in `SchedulingSettings.tsx` (same lazy chunk). Pair a phone shows only for an active crew member; the device list shows unrevoked devices.
- D19: the four saved-designer routes take `?jobId=` (`validateSearch` in `router.tsx`); the strip sits at the top of `ResultColumn` and reuses the job's `diaryQuery`, filtered client-side to `photo` entries with a `measurement`-tagged attachment, so it shares the diary's cache instead of a `?kind=photo` query. Full size is a modal, not a new tab.
- In `field-office.test.tsx` the pairing call restores the owner's `og_csrf` afterwards: the mock pairs in the same jsdom document, which a real phone never shares with the office browser.

---

### Task 14: End-to-end (mock and real) and the phase exit check

**Files:**

- Create: `apps/web/e2e/field.spec.ts` and `apps/web/e2e-real/phase8.spec.ts`.
- Modify:
  - `apps/web/playwright.real.config.ts`: `launchOptions.args: ['--unsafely-treat-insecure-origin-as-secure=http://openglazier']`, so the service worker and `navigator.storage` work on the compose hostname, and a `phone` project for `phase8.spec.ts` only.
  - `docs/roadmap.md`: Phase 8 exit ticks, only where they hold.

- [x] **Step 1: Write the failing tests**

```ts
// e2e/field.spec.ts (MSW, phone + desktop)
test('today → visit → set outcomes (unsuccessful needs a note) → photo (after) → clock in/out → sign → Done; the calendar card shows Done', async ({
  page,
}) => {
  /* setInputFiles with a SYNTHETIC JPEG made by sharp in global setup */
});
test('pairing link in a fresh context: crew sees only their visit; the office URL /jobs redirects to the pairing hint', async ({
  browser,
}) => {
  /* … */
});

// e2e-real/phase8.spec.ts (real api, Postgres, Caddy, Chromium, phone viewport)
test('installable: CDP Page.getInstallabilityErrors is [] on /field (roadmap exit; Lighthouse 12 has no PWA audit)', async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]);
});
test('spec E2E 2: offline note + photo + clock-out queue, survive a reload offline, and sync exactly once on reconnect', async ({
  page,
  context,
  request,
}) => {
  /* seed: job, issued install WO, visit today (API); open /field/visits/:id online (snapshot saved), clock in online;
     context.setOffline(true); add a note, a photo, clock out → SyncBar "Offline · 3 waiting";
     page.reload() while offline → app shell from the service worker, bundle from IndexedDB, still 3 waiting;
     context.setOffline(false) → "All synced";
     via request (owner API): GET /jobs/:id/diary has exactly 1 note and 1 photo tagged visit:<id>, GET /jobs/:id/time-logs has exactly 1 closed log;
     click Sync now again → counts unchanged */
});
test('a resent key through Caddy replays: POST the same note twice with one Idempotency-Key → one entry, the second has Idempotency-Replayed', async ({
  request,
}) => {
  /* … */
});
test('crew device through Caddy: pair in a fresh context, /api/jobs is 401, another crew’s visit is 404, revoke → 401', async ({
  browser,
  request,
}) => {
  /* … */
});
test('an unsuccessful outcome without a note is rejected (roadmap exit): 400 note from the api', async ({
  request,
}) => {
  /* … */
});
```

- [x] **Step 2: Run them to verify they fail.** `pnpm --filter @openglazier/web e2e:docker` and `pnpm e2e:real` → FAIL on the new specs.
- [x] **Step 3: Fix what the e2e finds** in the task that owns the code, and record it under a Deviations heading in this plan. If Chromium's offline emulation doesn't reach the service worker's navigation handling, keep the reload step through `context.route('**/*', (r) => r.abort('internetdisconnected'))` for non-navigation requests, and record which one is used.
- [x] **Step 4: Run everything.**

Run: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build && pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real`

Expected: every command exits 0.

Then check the roadmap's Phase 8 exit criteria:

- installable PWA (Chromium installability check, Task 14);
- the airplane-mode e2e: note + photo + clock-out sync exactly once on reconnect (Task 14, real stack; Tasks 4, 5 and 7 cover the lost response);
- an unsuccessful outcome without a note is rejected (Tasks 1, 7, 9 and 11, plus e2e);
- the gate is green.

- [x] **Step 5: Commit.** `git add apps/web docs/roadmap.md && git commit -m "test(e2e): phase 8 field app: installability, offline note + photo + clock-out exactly once, crew device scope (mock and real)"`

**Deviations (as built):**

- `playwright.real.config.ts` has two projects: `desktop` (phases 1–7, as before) and `phone` (Pixel 7, `phase8.spec.ts` only, `dependencies: ['desktop']` so phase 1 signs the owner in first). The phone project runs full Chromium (`channel: 'chromium'`, the new headless): the default headless shell ignores `--unsafely-treat-insecure-origin-as-secure`, and `http://openglazier` then has no service worker.
- The installability test runs in a persistent context on a temporary profile: Playwright's contexts are incognito, which Chromium reports as `in-incognito`.
- `context.setOffline(true)` does reach the service worker's navigation handling (the offline reload is served from the precache), so the `context.route(… abort)` fallback is not used.
- **Bugs the real stack found, fixed where they live:**
  1. **The service worker never installed** (Task 12). `injectManifest.globPatterns` matched `webmanifest`, and vite-plugin-pwa adds the manifest itself, so the precache list held `manifest.webmanifest` twice with different revisions and workbox threw `add-to-cache-list-conflicting-entries` while the worker was evaluated: no offline reload, no background sync, not installable. Nothing had run the built worker before (the mock e2e uses the dev server; `e2e:real` had no secure context). `vite.config.ts` drops `webmanifest` from the glob.
  2. **Opening the field app with no signal showed "This page could not load"** (Task 10). The root route's `beforeLoad` fetches `/setup/status`, which fails offline before any field page can read the phone's copy. In `router.tsx`, a network error or a 5xx there counts as configured on `/field…` only. The `field.test.tsx` offline test now fails every `/api/*` GET (it failed only `/api/field/*`, which hid this).
  3. **The dropped-item notice always said "The office cancelled this visit"**, also when an outcome was refused because the visit was already done (Tasks 7 and 11). `IllegalTransitionError` takes an optional detail: `setOutcome` says "This visit is already done." or "The office cancelled this visit.", `markDone` on a cancelled visit says the latter, and Done with `completeWorkOrder` on a work order that is no longer issued says "Only an issued work order can be finished." The mock answers the same details. The sync bar shows `<the server's detail> Your notes and photos were kept.`, so Review Focus 7's notice reads "The office cancelled this visit. Your notes and photos were kept." (`field.md`'s conflicts row says so; tests in `write.test.ts` and `capture.test.tsx`).
- The SYNTHETIC camera photo is made by `sharp` in the spec (a new `apps/web` devDependency; already in the lockfile for the api): 3200 × 1600 stored pixels, red top and blue bottom, EXIF Orientation 6 and a GPS IFD. The spec captures the multipart body the browser sends (`context.route`) and checks the bytes, not the stored file (the api strips EXIF too): a JPEG with no EXIF and no orientation, 1280 × 2560, red on the right (rotated 90° clockwise). This check rides in the E2E 2 test, whose photo it is.
- The crew test pairs through the office's Pair a phone dialog against the real api and reads the link from it. `/api/jobs` → `401` and another crew's visit → `404` (same code as a random id) are asserted with the device's own cookies sent explicitly, since a browser never sends the `og_field` cookie (`Path=/api/field`) to `/api/jobs`.
- An extra real-stack test covers the office side: a visit's outcome (with its note), time and signature through the field UI, then the visit dialog's On site section (the signature image loads through Caddy) and Labour `1:30` in job costing (`labour.minutes` 90 from the api).
- Mock half: `e2e/field.spec.ts` gains the fresh-context pairing test. The mock api lives in localStorage, so the phone context gets a copy of the data without the owner session. On a crew phone `/jobs` goes to the login page (office routes have no pairing hint; the plan said "redirects to the pairing hint").
- `e2e/phone-office.spec.ts` (Task 13) raced the schedule dialog: it checked for the warnings' Done button before Save had answered and could read the visit list too early (flaky on the phone project). It now polls the visit list until the booking exists.

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real
```

Expected: exit 0, with `packages/core` and `packages/pricing` coverage ≥ 90%. Then run `ponytail:ponytail-audit` for the phase and push.

**Real-phone check (manual, by the owner; it does not block the merge, and the integrator records the results in the roadmap).** Over HTTPS on the domain, on one iPhone (Safari) and one Android phone (Chrome):

1. Install to the home screen; it opens at Today.
2. Pair a second phone as a crew member; it sees only its own visit.
3. Take three photos with the camera, one tagged Show customer.
4. Turn on airplane mode: add a note, clock out, reload the app; everything is still waiting.
5. Turn airplane mode off. On Android it syncs within a minute without the app open (background sync); on iPhone, on open or with "Sync now".
6. Sign with a finger and mark Done.
7. Check Settings → storage: "persisted" granted or not.
8. Note the photo upload time on one bar of signal.

No 3D or GPU is needed on these pages: drawings are SVG. The phone-GPU question remains open only for the designers' 3D view (F6 and Q15 on site).

## Open questions for the owner (none block the build)

1. Do your crew carry their own phones? If so, each one gets a pairing link from Settings → Crew (it shows only their visits, no prices). If they only ever use your phone, the feature simply stays unused.
2. Should clock-in record the phone's location (off today)? It is one reading at clock-in, never tracking.
3. Must the customer sign before a visit can be marked Done, or is a typed name (or nothing) fine when they're not home? Optional today.
4. When a visit is marked Done with every task complete, should the work order always be finished (moving the job to "awaiting invoice"), or do you want to decide each time? Today it is a checkbox, ticked by default.
5. Is clocking per visit enough, or do you want time per task (e.g. "remove old door" vs "install")? Per visit today.
6. Which phones do you and the crew use (iPhone/Android and model)? We'll run the real-phone check above on them, especially offline in a basement.
7. Is a link you text to the crew phone fine for pairing, or do you want a QR code to scan from your screen? A QR code adds one small library.
8. For measurement photos in the designer: is seeing them beside the measures enough, or do you want to draw dimension lines on the photo?
9. One labour rate for all time in job costing ($85/h, SYNTHETIC, your quoting rate), or a rate per crew member?

Already open from earlier phases (repeat in the phase report):

- crew names, work hours, travel buffer and visit lengths;
- an OpenRouteService key;
- railing systems and code heights;
- the entrance patch-fitting line and templates;
- the PO self-check wording;
- custom job statuses;
- shower deductions and hinge ratings;
- supplier price sheets;
- Flexijet sample exports.
