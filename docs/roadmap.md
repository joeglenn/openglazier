# OpenGlazier roadmap

**Spec:** [`spec.md`](spec.md). Row ids (D1, Q6b …) are the feature-inventory rows in spec §1.

**How phases run:** Phases run in the order below, one at a time. Each phase gets its own plan in [`plans/`](plans/), in superpowers:writing-plans format, written **just in time**: right before the phase starts, so its Interfaces match the code that exists then. Plans exist today for Phases 1–11 and 13. Each phase ends with a green gate on the dev box and a ponytail-audit. The VPS comes last (Phase 13). Before that, "deployable" means it runs on the dev box's stack: the compose Postgres, the app under `node` and the SPA under Vite. Production is one all-in-one container (ADR-012), built in Phase 13.

**Estimates** are agent-hours of build, test and debug time, reviews included. They are not human developer-weeks.

| Order | Phase                                                          | Agent-h  | Plan                                                                                                             |
| ----- | -------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| 0     | Foundations (done)                                             | 3        | — (built: scaffold, units, money, tax, errors, state machine, dev compose)                                       |
| 1     | Platform                                                       | 6        | [`plans/phase-01-platform.md`](plans/phase-01-platform.md)                                                       |
| 2     | Catalogue, pricing and price-sheet import                      | 6        | [`plans/phase-02-pricing-and-import.md`](plans/phase-02-pricing-and-import.md)                                   |
| 3     | Geometry core, designer shell, drawings, DXF, 3D               | 8        | [`plans/phase-03-geometry-core.md`](plans/phase-03-geometry-core.md)                                             |
| 4     | Shower designer                                                | 10       | [`plans/phase-04-shower.md`](plans/phase-04-shower.md)                                                           |
| 5     | CRM, jobs, quotes, portal, diary, flat-glass, DXF importer     | 12       | [`5a`](plans/phase-05a-crm-jobs-quotes.md) (7 h) + [`5b`](plans/phase-05b-flat-glass-and-dxf-import.md) (5 h)    |
| 6     | Job statuses, tasks, dashboard, procurement, entrance designer | 9        | [`plans/phase-06-statuses-tasks-procurement-entrance.md`](plans/phase-06-statuses-tasks-procurement-entrance.md) |
| 7     | Scheduling and railing designer                                | 8        | [`plans/phase-07-scheduling-and-railing.md`](plans/phase-07-scheduling-and-railing.md)                           |
| 8     | Field PWA                                                      | 7        | [`plans/phase-08-field-pwa.md`](plans/phase-08-field-pwa.md)                                                     |
| 9     | Invoicing, payments, messages, reminders                       | 8        | [`plans/phase-09-invoicing-payments-messages.md`](plans/phase-09-invoicing-payments-messages.md)                 |
| 10    | Reporting                                                      | 5        | [`plans/phase-10-reporting.md`](plans/phase-10-reporting.md)                                                     |
| 11    | Accountant export and stock                                    | 3        | [`plans/phase-11-accountant-export-and-stock.md`](plans/phase-11-accountant-export-and-stock.md)                 |
| 13    | Package as a single image + go-live on DO                      | 9.5      | [`plans/phase-13-image-and-go-live.md`](plans/phase-13-image-and-go-live.md)                                     |
|       | **Subtotal to go-live**                                        | **94.5** |                                                                                                                  |
| 14    | Web configurator and custom report builder (after go-live)     | 4        | just in time                                                                                                     |
|       | **Total**                                                      | **98.5** |                                                                                                                  |
| 12    | Deferred, only on request                                      | —        | not estimated                                                                                                    |

Phase 12 keeps its number so older references stay valid. It is a bucket, not a step in the order. All four designers (shower, flat-glass, entrance, railing) and the DXF importer ship before go-live, each designer with interactive 3D (spec §0.4).

---

## Phase 0: Foundations (done)

- **Goal:** a repo where every later phase can run the gate.
- **Scope:** monorepo scaffold, TS strict, ESLint + Prettier, dependency-cruiser, Vitest with coverage, CI, compose and Caddy, `Length`/`Money`/`parseLength`, `computeTax`, error taxonomy, state machine, quote status flow, D18 (exact units). The code-fixes branch then moves this to ticks, half-up, CAD-only and `packages/core`.
- **Exit:** gate green on `main` (183 tests at `de75f12`).

## Phase 1: Platform

- **Goal:** the owner can set up and sign in to the app running on the dev box, with jobs, sessions, file storage and CPU work in place for every later phase.
- **Scope:** A1, A11 (app side), G4 (audit helper), spec §2.2 (one app process with the ROLE switch; dev-only compose Postgres), §2.7 (setup wizard, domain, TLS ask, plain-HTTP rule), §3 account tables, §4 (pg-boss with transactional send, `CpuPool`, graceful shutdown), §5, §6 items 1–5, 7–8, ADR-010 `fs` storage, web shell.
- **Exit criteria:**
  - On the dev box, the dev stack (`docker compose -p og-phase1 up postgres`, then the app and Vite) serves the SPA on the LAN/tailnet, and `/readyz` returns `200 { db, storage }`. Phase 5 adds `pdf`.
  - Playwright: setup wizard → login over the tailnet URL → dashboard placeholder → `GET /api/auth/me` 200.
  - The pg-boss spike result is recorded in ADR-005 (`send({ db })` works with a Prisma transaction, or the `job_outbox` fallback is in use).
  - The route-table test fails when a route is made public by accident.
  - Gate green.

## Phase 2: Catalogue, pricing and price-sheet import

- **Goal:** the owner can load suppliers' price sheets through per-supplier profiles and price a glass-and-hardware bill of materials.
- **Scope:** Q1, Q2, Q3, Q4 (engine), Q5, Q6, Q6b, I11 (tax-code settings).
- **Exit criteria:**
  - All four SYNTHETIC sheets in `fixtures/price-sheets/` import through their profiles with the README spot-check values.
  - Importing the same sheet twice shows an all-unchanged diff.
  - Pricing golden tests pass on a hand-calculated synthetic book; `MARGIN_BELOW_MIN` fires below the threshold.
  - The SAMPLE seed catalogue is idempotent.
  - Gate green.
- **Follow-up (IN-1):** one real profile per supplier when the owner sends sheets, each with its real sheet as a fixture.

## Phase 3: Geometry core, designer shell, drawings, DXF, 3D

- **Goal:** a designer shell that solves a minimal test module live in the browser and on the server, and produces drawings, DXF, 3D and a live price.
- **Scope:** D2, D4, D5, D11, D12 (engine), D13 (SPI), D14, D16, D17 (viewer), O9, Q4 (designer panel).
- **Exit criteria:**
  - The same input gives the same `resultHash` in the browser worker and in the server `CpuPool`.
  - A solve timeout becomes `422 DESIGN_TIMEOUT` problem+json.
  - The DXF output parses back to the same polygon within 1 tick.
  - `area(rect(w, h))` is exact for w, h ≤ 120".
  - Cut-size labels round down.
  - Gate green.

## Phase 4: Shower designer

- **Goal:** the owner designs real showers (inline, 90°, neo-angle, sliders, knee walls) and gets glass sizes, hardware, drawings, DXF, 3D and a price.
- **Scope:** D6, D12 (styles), D13 (templates), D15, D17 (shower).
- **Exit criteria:**
  - The 60" door + panel template gives the hand-calculated SYNTHETIC sizes, plus drawing, DXF, 3D and price, end to end.
  - The Review Focus cases (out-of-order measures, 0" return, door wider than the opening, metric input on an imperial install, unknown hinge rating) give diagnostics, never exceptions.
  - Gate green.
- **Follow-up (IN-2):** real fixtures from the owner's past jobs, within ±1/32".

## Phase 5: CRM, jobs, quotes, portal, diary, flat-glass, DXF importer

- **Goal:** design → quote → send → the customer views and accepts online, with everything logged in the diary.
- **Scope:** J1, J4 (quote), J8, Q7, Q8, Q9, Q10, Q11, Q12, G1, G2, G3, G4 (quote events), G5, D1, D3, D8, D17 (flat-glass 3D), D20, O11, A9. The DXF importer is built right after the flat-glass module.
- **Plans:** two sibling plans that run in parallel.
  - [`plans/phase-05a-crm-jobs-quotes.md`](plans/phase-05a-crm-jobs-quotes.md) (7 h): J1, J4 (quote), J8, Q7–Q12, G1–G5, D20, A9, and the headless-Chromium PDF pool.
  - [`plans/phase-05b-flat-glass-and-dxf-import.md`](plans/phase-05b-flat-glass-and-dxf-import.md) (5 h): D1, D3, D8, D17 (flat-glass 3D), O11.
- **Exit criteria:**
  - Portal e2e: opening the link sets VIEWED; accepting sets ACCEPTED, adds a diary entry and queues an email job in the same transaction. ✓ (05a)
  - Sending freezes the revision snapshot and the price-book versions it used. ✓ (05a)
  - The quote PDF renders through the headless-Chromium `PdfRenderer` page pool (ADR-012), and its text contains the customer name and total. `/readyz` gains `pdf`. ✓ (05a)
  - A 96" glass wall with 3 panels and 2 outlets sums to 96" minus clearances.
  - DXF importer: SYNTHETIC files using LWPOLYLINE with bulges, POLYLINE, LINE, ARC and CIRCLE, in inches and in mm (`$INSUNITS`), with outline/holes/cutouts layers, import as flat-glass designs; exporting them again gives the same shapes within 1 tick. Real Flexijet exports become fixtures when the owner sends them (spec §10, IN-3).
  - Photos keep no GPS tags. ✓ (05a)
  - Gate green.

- **Plan 05b (flat-glass, glass/mirror walls, DXF importer):** [`plans/phase-05b-flat-glass-and-dxf-import.md`](plans/phase-05b-flat-glass-and-dxf-import.md), about 6 of the phase's 12 agent-h.

## Phase 6: Job statuses, tasks, dashboard, procurement, entrance designer

- **Goal:** from an accepted quote to glass on order and received, with the job's status derived automatically.
- **Scope:** J2, J3, J4 (WO/PO), J5, J6, J7, P8 (cards), O1, O2, O3, O4, O5, O6, O7, D7, D17 (entrance 3D).
- **Plan:** [`plans/phase-06-statuses-tasks-procurement-entrance.md`](plans/phase-06-statuses-tasks-procurement-entrance.md) (9 h): workflow and procurement lanes beside the entrance and partition designer (frameless storefront, patch and pivot doors, sidelites, transoms, fins, partitions, sliding partition doors).
- **Exit criteria:**
  - ✅ Every automatic status has a fixture (`packages/contracts/src/phase6.test.ts`: all 12; `v_job_progress` in `apps/api/src/shared/db/job-progress.test.ts`).
  - ✅ A PO can't be sent until the self-check is ticked, or while any line comes from an approximate measure (`procurement/send.test.ts`; `e2e-real/phase6.spec.ts` also refuses a stale line).
  - ✅ Receiving all lines flips "materials ready" (`procurement/receive.test.ts`; `e2e-real/phase6.spec.ts`: Awaiting install and the Ready to install card).
  - ⏳ One real order's DXF has been sent to the owner's fabricator and opened in their software (manual, by the owner; does not block the merge).
  - ✅ Entrance: door + 2 sidelights + transom gives hand-calculated sizes, with 3D (`entrance/module.test.ts`, `e2e/entrance.spec.ts`, `e2e-real/phase6.spec.ts`).
  - ✅ Gate green (Task 21: gate, `test:pdf`, `e2e:docker`, `e2e:real`).

## Phase 7: Scheduling and railing designer

- **Goal:** the owner books measures and installs on a calendar with travel times.
- **Scope:** S1, S2, S3, S4, S5, S6, S8, S9 (ICS), F10, D9, D17 (railing 3D).
- **Plan:** [`plans/phase-07-scheduling-and-railing.md`](plans/phase-07-scheduling-and-railing.md) (8 h): a calendar of work-order visits with crew lanes, conflict and travel warnings, customer confirmation by link, reminders and a tokenised ICS feed, beside the railing, balustrade and pool-fence designer (base shoe, standoff, spigot, post and clamp; caps, stairs, corners, gates) with code-clause warnings.
- **Exit criteria:**
  - ✅ Dragging a visit to tomorrow persists it (`e2e/schedule.spec.ts`; `e2e-real/phase7.spec.ts` drags it to the next day, reloads, and the work order's date follows).
  - ⏳ Two seeded test addresses about 35 km apart by highway give a 20–35 min travel time through OpenRouteService; with the key unset, the straight-line fallback answers. The fallback is ✅ (`scheduling/routing.test.ts`); the live ORS case is skipped until `ORS_API_KEY` is set on the dev box (ORS: not run yet).
  - ✅ The ICS feed validates with `ical.js` (`scheduling/ical.test.ts`, `scheduling/feed.test.ts`).
  - ✅ Railing: an L-shaped run with 2 corners gives 45° mitres, the cut-list labels match the plan, with 3D (`deck-2-corners`: `railing/*.test.ts`, `e2e/railing.spec.ts` with 6 DXF outlines, `e2e-real/phase7.spec.ts` with api hash parity).
  - ✅ Gate green (Task 19: gate, `test:pdf`, `e2e:docker`, `e2e:real`).

## Phase 8: Field PWA

- **Goal:** the owner runs the day from a phone, including in basements with no signal.
- **Scope:** F1, F2, F3, F4 (stamp), F5, F6, F7, F9, F11, D19, Q15.
- **Plan:** [`plans/phase-08-field-pwa.md`](plans/phase-08-field-pwa.md) (7 h): an offline-first field app for the owner and crew phones (ADR-013 device links). It covers today's visits, the glass and picking lists, SVG drawings, task outcomes, tagged photos, notes, site measures, clock in/out, sign-off and Done. An IndexedDB outbox syncs exactly once through idempotency keys.
- **Exit criteria:**
  - ✅ Installable PWA: Chromium's installability check (`Page.getInstallabilityErrors` is empty), since Lighthouse 12 dropped its PWA audits (`e2e-real/phase8.spec.ts`, through Caddy with the built service worker).
  - ✅ Airplane-mode e2e: note + photo + clock-out sync exactly once on reconnect (`e2e-real/phase8.spec.ts`: queued offline, kept through an offline reload from the service worker and IndexedDB, then one note, one photo and one closed time log; a resent `Idempotency-Key` through Caddy replays; the lost response is covered by `field/write.test.ts` and `outbox.test.ts`).
  - ✅ An unsuccessful outcome without a note is rejected (`field/write.test.ts`, `field-handlers.test.ts`, `capture.test.tsx`, `e2e/field.spec.ts`, and `400 note` from the real api in `e2e-real/phase8.spec.ts`).
  - ⏳ Real-phone check on one iPhone (Safari) and one Android phone (Chrome) over HTTPS: install, pair a crew phone, camera photos, airplane mode, background sync, signature, storage persistence (manual, by the owner; does not block the merge; see the plan's Phase exit).
  - ✅ Gate green (Task 14: gate, `test:pdf`, `e2e:docker`, `e2e:real`).

## Phase 9: Invoicing, payments, messages, reminders

- **Goal:** invoice, get paid online, and message customers, with reminders that survive a restore.
- **Scope:** I1, I2, I3, I4, I5, I6, I7, Q13, S7, F8, G6, G7, A3 (fixed reminders), A4, A5 (send), A6.
- **Plan:** [`plans/phase-09-invoicing-payments-messages.md`](plans/phase-09-invoicing-payments-messages.md) (8 h): invoices and credit notes from the accepted quote (immutable once issued), a customer invoice page with tagged photos, Stripe card payments through the Payment Element with Canadian surcharge guardrails, idempotent webhooks, refunds, aging, real email through `MailTransport`, optional Twilio SMS, and a restore-safe reminder sweep. Migration `0010_billing_comms`.
- **Exit criteria:**
  - 🚧 A replayed Stripe webhook gives one payment; a bad signature gives 400. **Not met against Stripe:** no Stripe keys exist yet. A replayed event signed locally with a test secret gives one payment (`billing/payments.test.ts`, `stripe-gateway.test.ts`), and a forged webhook through Caddy is `400` (`e2e-real/phase9.spec.ts`), but nothing has run in Stripe test mode (TODO(real-data) in that spec).
  - 🚧 Surcharge tests: debit 0, prepaid 0, credit at 3% configured → 2.4%, Quebec 0, disabled 0 (`pricing/billing.test.ts`, through the api with the fake gateway in `billing/payments.test.ts`). **The spike that pins Stripe's current Canadian surcharge flow has not run:** no Stripe key (plan Task 11 Step 0 has the commands).
  - ✅ A reminder sweep sends each due reminder exactly once, including after a DB restore (`comms/reminders.test.ts` with `pg_dump`/`pg_restore`; on the real stack `e2e-real/phase9.spec.ts` runs `openglazier sweep-reminders` twice and Mailpit gets one reminder, none for an opted-out customer).
  - ✅ Gate green (Task 17: gate, `test:pdf`, `e2e:docker`, `e2e:real` with Mailpit, and the same instance without `SMTP_URL`).

## Phase 10: Reporting

- **Goal:** the owner sees margins, pipeline, cash flow and vendor performance, and can export any list.
- **Scope:** Q16, S10, O8, P1, P2, P4, P5, P6, P7 (CSV export), P8 (report filters).
- **Plan:** [`plans/phase-10-reporting.md`](plans/phase-10-reporting.md) (5 h): six read-only reports on one Reports page (job profit estimated vs actual by job, type, customer and source; quotes win/loss, turnaround, forecast and seasonality; a 13-week cash-flow forecast; customers; suppliers with reworks; visit time and reschedules), report filters by period and status date, and CSV export of every report and list through one shared `toCsv` with a formula-injection guard. Migration `0011_reporting` (report views + `visits.reschedule_count`).
- **Exit criteria:**
  - ✅ A seeded dataset gives the known numbers in every view (the SYNTHETIC Q1 2025 dataset with hand-computed answers in the plan): `reporting/reports.test.ts` (each report equals `SYNTHETIC_REPORTS` in `America/Regina`) and `e2e-real/phase10.spec.ts` (`seed-report-fixture` run twice, the same answers through Caddy on an `America/Edmonton` instance, local-day period edges, the numbers on every tab, no sideways scroll at 390 px).
  - ✅ Every report and list exports to CSV: `reports-csv.test.tsx`, `list-exports.test.tsx` (every list page), `e2e/reports.spec.ts`; on the real stack the Jobs, Quotes, Months, Cash flow, Suppliers and Visits files match their tables, the Quotes file defuses SYN-Q4's formula, and the customers list file has its BOM and header (`e2e-real/phase10.spec.ts`).
  - ✅ Gate green (Task 14: gate, `test:pdf`, `e2e:docker` incl. dark mode on every Reports tab, `e2e:real`).

## Phase 11: Accountant export and stock

- **Goal:** the accountant gets everything for a period without re-keying, and hardware stock warns before it runs out. QuickBooks Online sync (I8) moved to Phase 12 by owner decision.
- **Scope:** I13, A8.
- **Plan:** [`plans/phase-11-accountant-export-and-stock.md`](plans/phase-11-accountant-export-and-stock.md) (3 h): a GST/HST summary by code with suggested return lines, invoices, credit notes, payments and refunds and receivables aging for any period, as five CSV files and a PDF built from the Phase 9 ledger views, with four computed ties (receivables roll-forward, documents, tax rows, aging); stock moved by PO receiving and "Use from stock" on the job, and a Low stock card. No migration.
- **Exit criteria:**
  - ✅ For a chosen period the export gives a GST summary (collected, by code), invoices, payments, credit notes and receivables aging as CSV and PDF; each total ties to the ledger, and a void or credit note in the period is reflected exactly once. The SYNTHETIC Q1 2027 ledger gives the hand-computed totals with all four ties against the real api and Postgres (`reporting/accountant.test.ts`: Q1, the period edge in company time, the void reflected once, CSV, PDF); on the real stack a deposit paid today is in today's export, which ties, and its CSV and PDF download through Caddy (`e2e-real/phase11.spec.ts`); the PDF renders through real Chromium (`shared/pdf/accountant-pdf.test.ts`). **Not run on the real stack:** the Q1 2027 dates themselves (the instance's clock is today).
  - ✅ Receiving a PO adds stock, "used on job" subtracts it, and the below-reorder card lists the item (`e2e-real/phase11.spec.ts`: a stock PO for 4 received in full adds 4 once, a replayed receive adds nothing, Use from stock 4 takes them off with a diary line; `procurement/stock.test.ts` for races and stale versions).
  - ✅ Gate green (Task 13: gate, `test:pdf`, `e2e:docker`, `e2e:real` on the branch head).

## Phase 12: Deferred (only on request)

D10, G8, I8 (QuickBooks Online), I9, I12, F4 (geofence), S9 (Google two-way), A3 (generic automation engine), A5 (inbound email), A10.

## Phase 13: Package as a single image + go-live on DO

- **Goal:** one `docker run` gives a working install on a clean host, with safe upgrades, rollbacks, backups and monitoring. Then go live on the DigitalOcean droplet.
- **Scope:** ADR-012, spec §2.2 and §8, A11 (VPS side), A12. In detail:
  - the amd64 Dockerfile for `ghcr.io/joeglenn/openglazier`;
  - the s6-overlay services (postgres, app, caddy);
  - first-boot init (initdb on `/data/pgdata`, generated secrets in `/data/config`);
  - the upgrade entrypoint (pre-migrate `pg_dump` to `/data/backups`, then `migrate deploy`);
  - rollback (previous tag, plus a restore of the pre-upgrade dump if the migration was a contract migration);
  - the restic pg-boss cron and its Settings;
  - the `/readyz` healthcheck;
  - an image-size budget;
  - VPS bootstrap and the GHCR publish in CI.
- **Plan:** [`plans/phase-13-image-and-go-live.md`](plans/phase-13-image-and-go-live.md) (9.5 h: 8.5 h built and proved on the dev box with Docker, plus a 1 h go-live session with the owner). It covers:
  - a Debian-based image measured at 846 MB;
  - socket-only Postgres;
  - a migration runner that dumps before it migrates and refuses rollbacks past a `_contract` migration;
  - restic backups that carry the encryption key;
  - restore onto a new host, and moving the preview instance's data in;
  - the owner checklist (about $48–65/month).

  No migration.

- **Exit criteria** (dev box: Task 14; the ⏳ ones need the owner, the droplet, Stripe or GitHub's own runs, and are checked in the go-live session, Task 15):
  - ✅ On the dev box, one `docker run` of the image on an empty volume → the setup wizard → `/readyz` 200 (`image-test/boot.test.ts`; `OG_IMAGE=<tag> pnpm e2e:real` runs the setup wizard and every real-stack spec against the image). ⏳ The same `docker run … ghcr.io/joeglenn/openglazier:latest` on a clean server, from the published package.
  - ✅ Recreating the container on the same volume keeps the data, both secrets byte for byte, and the login with password and TOTP, with no second `initdb` and no new setup token (`image-test/boot.test.ts`).
  - ✅ The upgrade and rollback tests (expand and contract, spec §8.3) pass on real images (`image-test/upgrade.test.ts`, `image-test/host.test.ts` through `og-host.sh`).
  - ✅ The image is ≤ 900 MB uncompressed: **846 MB** (`infra/image/size.sh`). ⏳ Recorded in the release notes: `release.yml` does it on the first tag.
  - ⏳ On the VPS: the setup wizard runs, the domain is set, `/readyz` returns 200 over HTTPS on the domain, and `curl -I http://<domain>` from a public host returns 308 over **both IPv4 and IPv6** (the container runs with `--network host`; spec §6 item 3). On the dev box the same rules pass with Caddy's internal issuer and a public-range test network (`image-test/https.test.ts`), and `smoke.sh` without a domain.
  - ⏳ The offsite restic backup succeeds and a restore drill passes. On the dev box both pass against a local restic repository (`image-test/host.test.ts` drill, `image-test/restore.test.ts`); B2 is untried.
  - ⏳ Uptime Kuma on its off-box machine alerts when the droplet is stopped.
  - ✅ Trivy (HIGH and CRITICAL with a fix, an empty `.trivyignore`: Caddy and restic are rebuilt with Go 1.27.5) and `pnpm audit --prod --audit-level high` are clean on the dev box. ⏳ The nightly ZAP baseline is configured (`nightly.yml`) but has not run yet: it runs only on GitHub's schedule.
  - ⏳ The owner's existing customers and price lists import through a dry-run report first, then commit. The dry run → commit path is proven with SYNTHETIC files (`crm/import.test.ts`; price sheets since Phase 2, and the SYNTHETIC PDF sheet through the image's CLI in `image-test/boot.test.ts`); the owner's real export is `TODO(real-data)`.
  - ⏳ E2E flow 1 passes on the VPS with Stripe in test mode (no Stripe keys yet).
  - ✅ Design save p95 is under 300 ms on the dev box: **36.6 ms** over 50 saves against the image (`e2e-real/phase13-perf.spec.ts`). ⏳ On the droplet.
  - ✅ Gate green (Task 14: gate, `test:pdf`, `e2e:docker` three times in a row, `test:image`, and `e2e:real` on the compose stack and against the image).

## Phase 14: Web configurator and custom report builder (after go-live)

- **Scope:** A7 (a route of `apps/web` reusing the module schemas, price-range or enquiry mode), P7 (whitelisted builder), each only if still wanted then.
- **Exit criteria:** an embed on a test page creates a lead with its design. A filter-value injection attempt is parameterised. Gate green.
