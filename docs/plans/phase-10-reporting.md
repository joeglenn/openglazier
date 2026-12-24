# Phase 10: Reporting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** the owner opens **Reports** and sees, for any period, job profit (estimated vs actual, split into glass, hardware, labour and other) by job, job type, customer and source; quote win/loss, turnaround, conversion, a revenue forecast and month-by-month seasonality; a 13-week cash-flow forecast; customer lifetime value and payment behaviour; supplier performance with reworks; and booked vs logged visit time with reschedule counts. Every report and every list page exports to CSV that is safe to open in a spreadsheet.

**Architecture:** The `reporting` context (CRUD style, spec §2.3) grows from the Phase 6 dashboard into six read-only reports.

- **SQL does the joins, TypeScript does the money.** One migration, `0011_reporting`, adds five views (the helper `v_job_facts` and the report views `v_report_jobs`, `v_report_quotes`, `v_report_pos`, `v_report_visits`) and one column (`visits.reschedule_count`). Cash flow, customers and the money rows of seasonality need **no new view**: they read the Phase 9 ledger views (`v_billing_documents`, `v_billing_payments`) and `v_invoice_balance`. Every view returns raw cents, minutes and instants. Labour cost, margins, win rates, medians and week buckets are pure functions in `packages/pricing/src/reports.ts` (half-up through `Money.mulFrac`, 90% coverage).
- **Time zone:** a period `[from, to]` of company-local dates becomes the instant range `[zonedToUtc(from, '00:00', tz), zonedToUtc(addDays(to, 1), '00:00', tz))`, passed to SQL as parameters. SQL compares instants only, never `AT TIME ZONE` (the Phase 7/9 rule). Month and day labels come from `zonedParts` in Node. `date` columns (`issued_on`, `received_on`, `refunded_on`, `due_on`, `expected_at`) are already company-local and are compared as dates.
- **CSV in one place.** `toCsv(columns, rows)` in `packages/contracts/src/csv.ts` (RFC 4180, UTF-8 BOM, `\r\n` line ends, a formula-injection guard). The web builds every CSV from the rows it already shows, with one `ExportCsvButton`, so no CSV routes are added. Phase 11 (accountant export) and Phase 13 (dry-run import report) import the same function on the server.
- **Known numbers:** one SYNTHETIC dataset in Q1 2025 (`apps/api/src/modules/reporting/fixture.ts`, written by fixed ids and local wall times) with every expected answer written down in `packages/contracts/src/reporting-fixture.ts` (`SYNTHETIC_REPORTS`). The api tests assert the reports equal it, the MSW mock serves it, and the real-stack spec loads the dataset through a guarded CLI command and checks the pages against it.

**Tech Stack:** TypeScript strict, zod 4, Fastify 5, Prisma 6 + Postgres 16 (views read with `$queryRaw`), React 19 + Mantine 9 + TanStack Router/Query, MSW, Vitest + fast-check, Playwright. **No new dependencies** (no chart library, no CSV library: tables only, and `csv-parse` stays the import reader).

**Spec:** [`../spec.md`](../spec.md) §1.2 Q16; §1.4 S10; §1.7 O7 (rework reporting), O8; §1.9 P1, P2, P4, P5, P6, P7 (CSV of every report and list), P8 (report filters); §2.1 (dependency rules), §2.3 (`reporting`: report views, CSV export); §2.5 (money, half-up); §3 ("Reports are plain SQL views"; no report-definition tables); §7 (90% on pricing). Roadmap: [Phase 10](../roadmap.md#phase-10-reporting).

**Base:** `origin/main` at `d19bfea` or later (Phase 9 merged, history rewritten on 2026-12-23: never use an older SHA). Names below were checked against that tree, Deviations of Phases 8 and 9 included. Used as-is:

- **Views:** `v_job_progress` (`0010` version: `invoiced_at`, `paid_at`, `invoice_overdue_since` from issued invoices), read by `jobProgress(db, jobIds?)` from `sales/index.ts`; `v_invoice_balance` (`invoice_id, job_id, customer_id, kind, issued_at, overdue_at, total_cents, paid_cents, credited_cents`; the sums are `numeric`, cast in the repo); the ledger views `v_billing_documents` (`id, number, kind, issued_on, due_on, job_number, customer_name, credited_number, subtotal_cents, tax_cents, total_cents`; issued only), `v_billing_payments` (`id, kind, on, invoice_number, customer_name, method, amount_cents, surcharge_cents, provider_ref`; refunds negative) and `v_billing_tax_lines` (not used here; Phase 11's GST summary).
- **Helpers:** `jobStatus()` + `JOB_AUTO_STATUSES` (`packages/contracts/src/sales.ts`); `zonedParts`, `zonedToUtc`, `addDays` (`packages/contracts/src/zoned.ts`); `companyZone(db)` (`scheduling/index.ts`); `companyToday(db, now)` / `todayIn` (`shared/today.ts`); `readQuotingSettings(db)` (`sales/index.ts`, `labourRatePerHour` SYNTHETIC $85.00); `marginBp(cost, sell)` (`packages/pricing`, half-up via `mulFrac`); `Money` (`mulFrac`, `toJSON`, `fromJSON`); `compareVendors` and its `Costing.lines` (`kind ∈ glass | process | hardware | labour`, labour `qty` = minutes; `cost` = Σ lines + extras); `MoneySchema`, `BpSchema` (`catalog.ts`), `LeadSourceSchema`, `CustomerTypeSchema` (`crm.ts`), `QuoteStatusSchema` (`sales.ts`), `REWORK_FAULTS` (`procurement.ts`), `InvoiceSnapshotSchema`, `QuoteSnapshotSchema`, `OptionTotalsSchema`; `ORDERED_STATUSES` (`procurement/domain/purchase-order.ts`: `SENT`, `ACKNOWLEDGED`, `PARTIAL`, `RECEIVED`); job costing's rule "no actual margin until something is received or logged" and its labour cost `rate.mulFrac(minutes, 60)` (`procurement/application/reworks.ts`); `labourMinutes(db, jobId)` (closed logs, each floored to a whole minute; `scheduling/index.ts`); `createDashboardService` + `reportingRoutes` (`modules/reporting/`); `buildDbTestApp`, `completeSetup`, `startTestDb`, `ownerClient`, `seedSampleCatalog`, `seedJob`, `acceptQuote`, `SHOWER_BODY`, `DESIGN_BODY` (test support); `runCli` (`cli.ts`); `downloadCsv` and the RFC 4180 `field` in `apps/web/src/features/design/cut-list-csv.ts`; `formatMoney`, `formatPct` (`apps/web/src/features/catalog/format.ts`); `apiFetch` (`apps/web/src/api/client.ts`); `SECTIONS` (`apps/web/src/routes/coming-soon.tsx`, still holds `reports: phase 10`).
- **Not on main, so this phase adds it:** a reschedule counter (a visit move writes only a "Visit moved" diary line), a frozen glass/hardware/labour split of a quote line's cost, and the quoted labour minutes (a line stores only `cost_cents` per unit and `design_summary.panels`). A job has no type column and no source column: type is derived from its items' design modules / item categories, source from its earliest lead.

## Global Constraints

- Single user (spec §0.2): no per-user reports, no report builder (P7's builder is Phase 14), no report-definition tables (spec §3).
- **Money:** `Money` (integer cents, `bigint`, CAD), half-up on the magnitude through `mulFrac`/`mulBp` only. No floats: views return cents as `bigint` (cast `::bigint` in the view), percentages are basis points (`BpSchema`, an integer string) computed by `ratioBp`/`marginBp`. Add `apps/api/src/modules/reporting/**/*.ts` to the money lint glob in `eslint.config.js` (Task 4).
- **Sell vs cost vs tax:** job profit is **pre-tax**: revenue = Σ `subtotal_cents` of the job's issued invoices **and credit notes** (credit notes are negative); cost = received PO lines at `COALESCE(actual_unit_cost_cents, unit_cost_cents)` + labour. GST is never revenue. **Cash** reports (cash flow, received per month, customer paid/balance) are tax-inclusive, because that is what the customer pays. **Refunds** change cash and balances, never revenue (a refund without a credit note reopens the balance, as in Phase 9). **Card surcharges** are an exempt financial service (CRA GI-200, Phase 9): never revenue or customer "paid"; shown only as their own cash column per month.
- **Labour costing:** minutes = closed time logs, each floored to a whole minute (the `labourMinutes` rule), summed per job or visit; cost = `labourCost(minutes, rate)` = `rate.mulFrac(minutes, 60)` once per job (half-up), at today's `labourRatePerHour` (the costing panel's existing shortcut: one rate). Group and total rows sum the job amounts, never re-round.
- **Time zone:** see Architecture. **Never hard-code a UTC offset** in code or tests (tzdata 2026c moved Alberta to permanent UTC−6). The fixture writes local wall times through `zonedToUtc(date, time, companyZone)`, so its numbers are the same in `America/Regina` (api tests) and `America/Edmonton` (the real stack's default). Days between dates are whole local calendar days (`daysBetween`).
- **CSV:** only through `toCsv` (Task 1). Every string cell whose first character is `=`, `+`, `-`, `@`, tab, CR or a full-width `＝＋－＠` is prefixed with `'` and quoted (OWASP CSV injection). Money cells are plain decimals (`-1234.50`), never prefixed; numbers must be finite. The web never builds CSV text by hand.
- **Read-only:** report routes are `GET`, authenticated by the existing hook (no `PUBLIC_ROUTES` change), never write, and validate every query with zod (`400` problem+json). A period is at most 1,096 days.
- Contract first: Task 2 writes `docs/contracts/reporting.md` **v1.1** + zod before any route; `contract.test.ts` hits every new route; the MSW mock refuses what the api refuses.
- Migration: **`0011_reporting`** (one migration, lane 0, Task 3). Phase 11 takes `0012_*`.
- Every SYNTHETIC value is labelled `SYNTHETIC` with a `TODO(real-data)` where the owner's numbers will replace it.
- Public repo: fixture names are `SYNTHETIC …`, addresses `example.com`, IPs from TEST-NET (`192.0.2.x`). No person, host, supplier or manufacturer name.
- Gate after every task: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck` (and `pnpm -w build` before reporting). At most 8 test workers. Run `pnpm --filter @openglazier/api exec prisma generate` after every rebase before lint. Never `pkill -f` a broad pattern on the dev box.
- Integrator-owned files touched (smallest edit, call out in the report): `apps/api/prisma/schema.prisma` (one line on `Visit`), `apps/api/src/app.ts` (reporting deps), `apps/api/src/cli.ts` + `config.ts` (`seed-report-fixture`, `OG_ALLOW_SYNTHETIC`), `apps/api/src/contract.test.ts` (one `describe` per lane, before `covers every route`), `eslint.config.js` (money glob), `infra/compose/e2e-real.yml` (`OG_ALLOW_SYNTHETIC: '1'` on the Playwright service only), `packages/contracts/src/index.ts`, `apps/web/src/router.tsx`, `apps/web/src/Shell.tsx` (nav), `apps/web/src/routes/coming-soon.tsx` (drop `reports`), `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts`, `docs/roadmap.md`, `docs/spec.md`.

## Review Focus

1. **Time-zone bucketing.** Expected (fixture): quote SYN-Q4 sent at local **2025-01-31 23:30** counts in **January** (UTC says February) and its enquiry → sent is 11 days; SYN-Q1 accepted at local **2025-01-10 23:30** has `acceptedOn 2025-01-10`, sent → accepted 2 days, and `GET /reports/jobs?from=2025-01-01&to=2025-01-10` lists SYN-J1; PO SYN-PO3 received at local **2025-01-27 23:30** is on time for `expected_at 2025-01-27` with a lead time of 4 days. A query that bucketed in UTC moves each of these. Test in Tasks 4, 7, 8, 10.
2. **Credit notes, refunds and surcharges.** Expected: SYN-J2's revenue is $850.00 − $50.00 (SYN-CN1) = **$800.00**; SYN-J3's $200.00 refund leaves its revenue at $1,500.00 but reopens a **$200.00 overdue** balance in cash flow and on the customer; the $25.20 surcharge on SYN-J1's deposit appears only as January's `surcharges`, never in revenue or "paid". Test in Tasks 7, 8, 9.
3. **Cost vs sell vs tax.** Expected: SYN-J1 quoted sell $2,000.00 / cost $1,100.00 (glass 630.00, hardware 300.00, labour 170.00, 120 min); actual glass $650.00 + $0.00 (the free supplier-fault replacement: `actual_unit_cost_cents = 0` is **zero, not null**), hardware $300.00 (no actual cost → unit cost), labour 375 min = **$531.25**; actual margin **25.94%** (2593.75 bp half-up). Neither GST nor the deposit's $1,050.00 tax-inclusive total enters it. Test in Tasks 4 and 7.
4. **Labour rounding.** Expected: SYN-V1's 09:05:00–11:50:59 log counts **165 min** (floored per log, `labourMinutes`'s rule); SYN-J2's 70 minutes at $85.00/h = 70 × 8500 ÷ 60 = 9916.67 ¢ → **$99.17** (half-up), once per job; group rows add $531.25 + $99.17 = $630.42, never re-round. Test in Tasks 5 and 7.
5. **Half-up percentages.** Expected: the SYN-Foothills customer group's actual margin is ($2,800.00 − $1,960.42) / $2,800.00 = 2998.5 bp → **2999**; on-time payment 2 of 3 → **6667** bp; supplier on-time 1 of 3 → **3333** bp; no rate when the denominator is 0 (`null`, shown "—"). Test in Task 5.
6. **Incomplete jobs.** Expected: SYN-J3 (nothing received, no time logged) has `actual.marginBp = null` (costing's rule), and every group's actual margin is taken only over its jobs that have one (`marginJobs`), so an open job never shows a 100% margin. Test in Task 7.
7. **Formula injection.** Expected: SYN-Q4's lost reason `=HYPERLINK("https://example.com","Price")` exports as `"'=HYPERLINK(""https://example.com"",""Price"")"`; `-5` typed as text exports as `"'-5"`, while the money `{ cents: '-500' }` exports as `-5.00`; `NaN` throws. Test in Task 1 and on the real stack in Task 14.
8. **Exclusions.** Expected: draft and cancelled POs, draft invoices, unsent quotes and cancelled or not-yet-done visits never count (SYN-V3, cancelled, is in no total). Test in Tasks 4, 7, 10.
9. **The fixture cannot drift on the real stack.** Expected: the expiry cron cannot expire SYN-Q6 (its `expires_at` is null), the reminder sweep sends nothing to the fixture's customers (`reminders_opt_out`), and loading it twice adds nothing (`seed-report-fixture` answers "already loaded"). Without `OG_ALLOW_SYNTHETIC=1` the command refuses and writes nothing. Test in Task 4.
10. **Bad queries.** Expected: `from` after `to`, a span over 1,096 days, a malformed date, an unknown `dateBy` or `weeks` outside 1–26 are `400` problem+json naming the field, in the api and the MSW mock alike. Test in Tasks 6 and 11.

---

## Decisions this plan makes (one line each)

- Six reports, one route each, all `GET /reports/<name>`: `jobs`, `quotes`, `cash-flow`, `customers`, `suppliers`, `visits`. No CSV routes: the browser exports the rows it shows (Task 11).
- **Revenue is accrual:** invoiced pre-tax net of credit notes, by invoice issue date. Cash basis appears as the monthly "received" column and the cash-flow forecast (owner question 1).
- **Job type** = the job items' design `module_id` or item-category name when they all agree, `mixed` when they differ, `none` without items. **Source** = the job's earliest lead's `source`, else `none` (no new job columns).
- **P8 report filters** = a period plus a status date: `dateBy ∈ accepted | installed | invoiced | paid` picks which `v_job_progress` milestone must fall in the period. Breakdowns are fixed (by job type, customer, source); there are no ad-hoc filters (the Phase 14 builder, if ever).
- **Quoted split** is frozen when a design line is priced: `line_items.design_summary` (existing jsonb, no migration) gains `costByKind { glass, hardware, labour }` (cents strings, per unit; glass includes processing) and `labourMinutes` (per unit). `other` = line cost − the three (so manual lines are all `other`). Lines priced before this phase show their whole cost as `other` (there is no production data before go-live).
- **Win rate** = won ÷ (won + lost + expired) of quotes **sent** in the period; cancelled quotes are left out; open ones count as open (owner question 4). A quote's **value** is its accepted option's subtotal, else the first option (by `sort`) of its latest sent revision.
- **Turnaround:** enquiry (earliest lead, else job creation) → the job's **first** sent quote, and sent → accepted, in local calendar days; the summary shows the **lower median** (an integer, no averages).
- **Revenue forecast** (P4), as of the period's end: backlog (accepted sell not yet invoiced, non-credit invoices only, never below 0, closed jobs excluded) + open pipeline (SENT/VIEWED, not expired) × the period's win rate. No per-type weighting (too few quotes per type to be meaningful).
- **Seasonality** = one row per month of the period: quotes sent and their value, quotes won and their value (by acceptance month), invoiced (pre-tax), received (payments − refunds, without surcharge) and surcharges.
- **Cash flow** (P5): inflows only, tax-inclusive, as of `asOf` (default the company's today): balances of issued invoices as of `asOf` on their due date (overdue → one "Overdue" bucket), plus accepted work not yet invoiced (accepted total − issued non-credit totals) on the earliest open install work order's `scheduled_for` + the customer's terms (else "Unscheduled"), in 13 Monday-start weeks, then "Later". Outflows are not modelled (owner question 5).
- **Customers** (P2) are lifetime, not period: jobs, invoiced jobs (≥ 2 → repeat, 1 → one-off, 0 → prospect), lifetime value (pre-tax revenue), invoiced and paid (tax-inclusive, refunds subtracted, no surcharge), balance and overdue balance now, and for invoices whose balance is ≤ 0 now: paid on time (last payment date ≤ `due_on`) and the lower median of days from issue to last payment.
- **Suppliers** (O8, P6) by PO sent date: POs, received, open, open past `expected_at`, on time (local received date ≤ `expected_at`), lower-median lead days (sent → received), ordered, received cost, cost variance (Σ received qty × (actual − unit) where an actual is set), and rework counts by fault on their lines. Order history is the PO list (filter by supplier, CSV).
- **Visits** (S10): DONE visits that start in the period: booked person-minutes = (ends − starts) × max(1, crew count), logged minutes, variance, reschedules. Job time vs quoted time sits in the jobs report (P1).
- **Reschedule count:** `visits.reschedule_count` (0011) goes up by one whenever an update changes `starts_at` (the same condition as the S7 change notice). Moves before 0011 are not back-filled (no production data yet).
- Tables only; no charts (no chart dependency, owner question 10). One Reports page with six tabs; period and tab live in the URL search params, so a report is a bookmark.
- **Lists that export** (P7): Customers, Leads, Jobs, Quotes, Invoices, Aging, Purchase orders, Designs, Diary search, Price books and their lines. A list exports exactly the rows it shows with its filters (the customers list shows at most 50: the Customers report exports all of them). Sub-panels on the job page do not export.
- The fixture is loaded on the real stack by `openglazier seed-report-fixture`, which refuses unless `OG_ALLOW_SYNTHETIC=1` (set only in `infra/compose/e2e-real.yml`), so an owner can never seed it by accident.

## The SYNTHETIC dataset (hand-computed; the exit criterion)

Every instant is a **company-local** wall time converted with `zonedToUtc`. Tax code `GST` (5%, seeded by `0003`). Labour rate: the SYNTHETIC default $85.00/h. Ids are fixed (`REPORT_FIXTURE_IDS` in `packages/contracts/src/reporting-fixture.ts`); numbers carry a `SYN-` prefix so they never collide with the numbering sequences. Period for every check: **2025-01-01 … 2025-03-31**; cash flow `asOf` **2025-03-31** (a Monday); the api tests run with the clock at local 2025-03-31 12:00 in `America/Regina`.

**Customers** (all `reminders_opt_out = true`): C1 `SYNTHETIC Foothills Builders` (builder, terms 30), C2 `SYNTHETIC Jo Example` (residential, terms 0), C3 `SYNTHETIC Bow Dental` (commercial, terms 15). **Item categories:** `SYNTHETIC Shower`, `SYNTHETIC Mirror`, `SYNTHETIC Entrance`, `SYNTHETIC Railing`. **Suppliers:** S1 `SYNTHETIC Glass Co` (glass, lead 5 d), S2 `SYNTHETIC Hardware Supply` (hardware, lead 4 d). **Crew:** `SYNTHETIC Crew A`, `SYNTHETIC Crew B`.

| Job    | Customer | Item (category) | Lead / created           | Quotes                                                                                                                                                                         |
| ------ | -------- | --------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SYN-J1 | C1       | Shower          | phone, 2025-01-06 12:00  | SYN-Q1 sent 01-08 12:00, **accepted 01-10 23:30**, option A: 1 × $2,000.00 (cost 1,100.00 = glass 630.00 + hardware 300.00 + labour 170.00, 120 min)                           |
| SYN-J2 | C1       | Mirror          | web_form, 02-03 12:00    | SYN-Q2 sent 02-04 12:00, accepted 02-12 12:00, option A: 2 × $400.00 (per unit glass 187.50, hardware 20.00, labour 42.50, 30 min) + manual "Delivery" 1 × $50.00 (cost 20.00) |
| SYN-J3 | C2       | Entrance        | walk_in, 03-03 12:00     | SYN-Q3 sent 03-05 12:00, accepted 03-07 10:00, option A: 1 × $3,000.00 (glass 1,180.00, hardware 450.00, labour 170.00, 120 min)                                               |
| SYN-J4 | C3       | Railing         | email, 01-20 12:00       | SYN-Q4 sent **01-31 23:30**, LOST, lost reason `=HYPERLINK("https://example.com","Price")`, 1 × $5,000.00; SYN-Q5 sent 02-10 12:00, EXPIRED (expires 03-12), 1 × $4,500.00     |
| SYN-J5 | C2       | Shower          | no lead, job 03-24 12:00 | SYN-Q6 sent 03-25 12:00, VIEWED 03-26, `expires_at` **null**, 1 × $1,200.00                                                                                                    |

Option totals (frozen `quote_revisions.totals`, GST 5%): Q1 subtotal 2,000.00 / tax 100.00 / total 2,100.00 / cost 1,100.00; Q2 850.00 / 42.50 / 892.50 / 520.00; Q3 3,000.00 / 150.00 / 3,150.00 / 1,800.00; Q4 5,000.00; Q5 4,500.00; Q6 1,200.00 (costs of Q4–Q6 are irrelevant: 60% of the sell).

**Procurement** (lines `received_qty = qty` unless noted):

| PO      | Supplier | Job | Sent  | Expected | Received           | Line (kind, qty × unit, actual)                |
| ------- | -------- | --- | ----- | -------- | ------------------ | ---------------------------------------------- |
| SYN-PO1 | S1       | J1  | 01-13 | 01-20    | 01-22 12:00 (late) | glass, 1 × 630.00, actual 650.00               |
| SYN-PO2 | S2       | J1  | 01-13 | 01-17    | 01-16 12:00        | hardware, 2 × 150.00, actual null              |
| SYN-PO3 | S1       | J1  | 01-23 | 01-27    | **01-27 23:30**    | glass `REWORK: …`, 1 × 630.00, actual **0.00** |
| SYN-PO4 | S1       | J2  | 02-13 | 02-20    | 02-24 12:00 (late) | glass, 2 × 187.50, actual 190.00               |
| SYN-PO5 | S2       | J3  | 03-10 | 03-20    | — (status `SENT`)  | hardware, 3 × 150.00, received 0               |

Rework: one row on SYN-PO1's line, fault `supplier`, qty 1, replacement SYN-PO3.

**Scheduling:** SYN-WO1 (J1, install, COMPLETED 01-28 12:40) with SYN-V1 01-28 09:00–12:00, crew A + B, DONE, `reschedule_count` 1, logs A 09:05–12:35 (210 min), B 09:05:00–11:50:59 (165 min); SYN-WO2 (J2, install, COMPLETED 02-26 11:15) with SYN-V2 02-26 10:00–11:00, crew A, DONE, `reschedule_count` 2, log A 10:00–11:10 (70 min); SYN-WO3 (J3, install, ISSUED, `scheduled_for` **2025-04-10**) with SYN-V3 03-12 09:00–13:00, CANCELLED.

**Billing** (each issued with a schema-valid `InvoiceSnapshot` and per-code tax rows):

| Document | Job | Kind    | Issued      | Due   | Subtotal | Tax   | Total    | Money in / out                                                              |
| -------- | --- | ------- | ----------- | ----- | -------- | ----- | -------- | --------------------------------------------------------------------------- |
| SYN-INV1 | J1  | deposit | 01-10 23:45 | 02-09 | 1,000.00 | 50.00 | 1,050.00 | card (credit) 01-11: 1,050.00 + surcharge **25.20**                         |
| SYN-INV2 | J1  | final   | 01-29 12:00 | 02-28 | 1,000.00 | 50.00 | 1,050.00 | e-transfer 03-05: 1,050.00 (5 days late)                                    |
| SYN-INV3 | J2  | final   | 02-26 14:00 | 03-28 | 850.00   | 42.50 | 892.50   | cheque 03-10: 840.00                                                        |
| SYN-CN1  | J2  | credit  | 03-03 12:00 | —     | −50.00   | −2.50 | −52.50   | credits SYN-INV3 ("Delivery")                                               |
| SYN-INV4 | J3  | deposit | 03-07 11:00 | 03-07 | 1,500.00 | 75.00 | 1,575.00 | card (debit) 03-08: 1,575.00; **refund 03-20: 200.00** ("Hardware changed") |

SYN-INV2's lines: "Shower" 1 × 2,000.00 and "Less SYN-INV1 deposit" 1 × −1,000.00. SYN-INV3's lines: 2 × 400.00 and "Delivery" 1 × 50.00.

### Expected answers (`SYNTHETIC_REPORTS`)

Money in dollars; bp in brackets. These tables are the source the constant is written from; if a test disagrees, recheck the arithmetic here first and record any correction under the task's Deviations.

**Jobs** (`dateBy=accepted`; sorted by number):

| Job    | Type               | Source   | Status          | On         | Quoted sell | Quoted cost (g / h / l / o)                  | Q min | Est. margin | Invoiced | Actual cost (g / h / l / o)                | A min | Actual margin |
| ------ | ------------------ | -------- | --------------- | ---------- | ----------- | -------------------------------------------- | ----- | ----------- | -------- | ------------------------------------------ | ----- | ------------- |
| SYN-J1 | SYNTHETIC Shower   | phone    | PAID            | 2025-01-10 | 2,000.00    | 1,100.00 (630.00 / 300.00 / 170.00 / 0.00)   | 120   | [4500]      | 2,000.00 | 1,481.25 (650.00 / 300.00 / 531.25 / 0.00) | 375   | [2594]        |
| SYN-J2 | SYNTHETIC Mirror   | web_form | PAID            | 2025-02-12 | 850.00      | 520.00 (375.00 / 40.00 / 85.00 / 20.00)      | 60    | [3882]      | 800.00   | 479.17 (380.00 / 0.00 / 99.17 / 0.00)      | 70    | [4010]        |
| SYN-J3 | SYNTHETIC Entrance | walk_in  | INVOICE_OVERDUE | 2025-03-07 | 3,000.00    | 1,800.00 (1,180.00 / 450.00 / 170.00 / 0.00) | 120   | [4000]      | 1,500.00 | 0.00 (all parts 0.00)                      | 0     | null          |

Groups (`jobs, marginJobs, quotedSell, quotedCost, quotedMarginBp, invoiced, actualCost, actualMarginBp, quotedMinutes, actualMinutes`), sorted by label:

- **byType:** Entrance `1, 0, 3000.00, 1800.00, [4000], 1500.00, 0.00, null, 120, 0`; Mirror `1, 1, 850.00, 520.00, [3882], 800.00, 479.17, [4010], 60, 70`; Shower `1, 1, 2000.00, 1100.00, [4500], 2000.00, 1481.25, [2594], 120, 375`.
- **byCustomer:** Foothills Builders `2, 2, 2850.00, 1620.00, [4316], 2800.00, 1960.42, [2999], 180, 445`; Jo Example `1, 0, 3000.00, 1800.00, [4000], 1500.00, 0.00, null, 120, 0`.
- **bySource:** `phone` = J1's row; `walk_in` = J3's; `web_form` = J2's (labels "Phone", "Walk-in", "Web form").
- **totals:** `3, 2, 5850.00, 3420.00, [4154], 4300.00, 1960.42, [2999], 300, 445` (the margin is over J1 + J2: 2,800.00 invoiced, 1,960.42 cost).
- `dateBy=installed` and `dateBy=paid` give J1 and J2 only; `dateBy=invoiced` gives all three; `from=2025-01-01&to=2025-01-10` gives J1 only.

**Quotes** (sorted by sent date): Q1 ACCEPTED 01-08 → 01-10, 2,000.00, enquiry→sent 2, sent→accepted 2; Q4 LOST 01-31, 5,000.00, 11, —; Q2 ACCEPTED 02-04 → 02-12, 850.00, 1, 8; Q5 EXPIRED 02-10, 4,500.00, — (not the job's first quote), —; Q3 ACCEPTED 03-05 → 03-07, 3,000.00, 2, 2; Q6 VIEWED 03-25, 1,200.00, 1, —.

- **summary:** sent 6, won 3, lost 1, expired 1, cancelled 0, open 1; wonValue 5,850.00, lostValue 9,500.00 (lost + expired), openValue 1,200.00; win rate [6000]; median enquiry→sent **2** (of 1, 1, 2, 2, 11); median sent→accepted **2** (of 2, 2, 8).
- **byType:** Entrance sent 1 won 1 [10000] won 3,000.00; Mirror 1/1 [10000] 850.00; Railing sent 2, lost 1, expired 1 [0], lost 9,500.00; Shower sent 2, won 1, open 1 [10000], won 2,000.00, open 1,200.00.
- **bySource:** email sent 2 [0]; none sent 1, open 1, rate null; phone 1/1 [10000]; walk_in 1/1 [10000]; web_form 1/1 [10000].
- **months:** 2025-01: sent 2, value 7,000.00, won 1, won value 2,000.00, invoiced 2,000.00, received 1,050.00, surcharges 25.20. 2025-02: 2, 5,350.00, 1, 850.00, 850.00, 0.00, 0.00. 2025-03: 2, 4,200.00, 1, 3,000.00, 1,450.00 (1,500.00 − 50.00), 3,265.00 (1,050.00 + 1,575.00 + 840.00 − 200.00), 0.00.
- **forecast** (as of 2025-03-31): backlog 1,500.00 (J3: 3,000.00 − 1,500.00), open pipeline 1,200.00, win rate [6000], weighted 720.00, total **2,220.00**.

**Cash flow** (`asOf=2025-03-31`, 13 weeks): overdue **200.00** (SYN-INV4, due 03-07); week 2025-03-31: 0.00; week **2025-04-07: accepted 1,575.00** (J3: 3,150.00 − 1,575.00, due 04-10 + 0 days terms); weeks 2025-04-14 … 2025-06-23: 0.00; unscheduled 0.00; later 0.00; total **1,775.00**. Items: SYN-INV4 (invoice, expected 2025-03-07, 200.00, overdue) and SYN-J3 (accepted, expected 2025-04-10, 1,575.00).

**Customers** (fixture rows; the real stack may hold others):

| Customer                     | Type        | Jobs | Invoiced jobs | Kind     | First / last job        | Lifetime value | Invoiced | Paid     | Balance | Overdue | Paid invoices | On time   | Median days to pay |
| ---------------------------- | ----------- | ---- | ------------- | -------- | ----------------------- | -------------- | -------- | -------- | ------- | ------- | ------------- | --------- | ------------------ |
| SYNTHETIC Bow Dental         | commercial  | 1    | 0             | prospect | 2025-01-20 / 2025-01-20 | 0.00           | 0.00     | 0.00     | 0.00    | 0.00    | 0             | 0, null   | null               |
| SYNTHETIC Foothills Builders | builder     | 2    | 2             | repeat   | 2025-01-06 / 2025-02-03 | 2,800.00       | 2,940.00 | 2,940.00 | 0.00    | 0.00    | 3             | 2, [6667] | 12 (of 1, 12, 35)  |
| SYNTHETIC Jo Example         | residential | 2    | 1             | one-off  | 2025-03-03 / 2025-03-24 | 1,500.00       | 1,575.00 | 1,375.00 | 200.00  | 200.00  | 0             | 0, null   | null               |

**Suppliers** (period by PO sent date):

| Supplier                  | POs | Received | Open | Overdue open | On time    | Median lead days | Ordered  | Received cost | Variance | Reworks (supplier / me / site) |
| ------------------------- | --- | -------- | ---- | ------------ | ---------- | ---------------- | -------- | ------------- | -------- | ------------------------------ |
| SYNTHETIC Glass Co        | 3   | 3        | 0    | 0            | 1, [3333]  | 9 (of 4, 9, 11)  | 1,635.00 | 1,030.00      | −605.00  | 1 / 0 / 0                      |
| SYNTHETIC Hardware Supply | 2   | 1        | 1    | 1            | 1, [10000] | 3                | 750.00   | 300.00        | 0.00     | 0 / 0 / 0                      |

**Visits:** SYN-V1 J1 install 2025-01-28, crew 2, booked 360, logged 375, variance +15, reschedules 1; SYN-V2 J2 install 2025-02-26, crew 1, booked 60, logged 70, +10, 2. Totals: 2 visits, booked 420, logged 445, variance +25, reschedules 3, rescheduled visits 2. SYN-V3 is absent.

---

## File structure

| File                                                                                   | Responsibility                                                                              |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `packages/contracts/src/csv.ts` (+ test)                                               | `toCsv`, `csvCell`, `CsvColumn`: the one CSV writer (Phases 10, 11, 13)                     |
| `docs/contracts/reporting.md` (v1.1), `packages/contracts/src/reporting.ts`            | report queries and bodies                                                                   |
| `packages/contracts/src/reporting-fixture.ts`, `phase10.test.ts`                       | `REPORT_FIXTURE_IDS`, `SYNTHETIC_REPORTS` (the expected answers)                            |
| `apps/api/prisma/migrations/0011_reporting/migration.sql`                              | `visits.reschedule_count`, `v_job_facts`, four report views                                 |
| `packages/pricing/src/reports.ts` (+ test)                                             | `costSplit`, `labourCost`, `ratioBp`, `lowerMedian`, `daysBetween`, `weekStart`, `pnlGroup` |
| `apps/api/src/modules/reporting/period.ts`                                             | `periodOf(db, from, to)` → instant range + zone                                             |
| `apps/api/src/modules/reporting/fixture.ts` (+ test)                                   | `seedReportFixture(prisma)` (SYNTHETIC)                                                     |
| `apps/api/src/modules/reporting/{jobs,quotes,cash-flow,customers,suppliers,visits}.ts` | one report each: SQL read + pure maths + DTO                                                |
| `apps/api/src/modules/reporting/reports.test.ts`                                       | every report equals `SYNTHETIC_REPORTS`                                                     |
| `apps/web/src/features/reports/`                                                       | `api.ts`, `ExportCsvButton.tsx`, `ReportTable.tsx`, `ReportsPage.tsx`, tabs                 |
| `apps/web/src/mocks/reporting-handlers.ts`                                             | MSW: serves `SYNTHETIC_REPORTS`, refuses bad queries                                        |
| `apps/web/e2e/reports.spec.ts`, `apps/web/e2e-real/phase10.spec.ts`                    | mock and real e2e                                                                           |

## Parallel lanes

Lanes touch disjoint files except the registration points under Global Constraints (`routes.ts`, `contract.test.ts`, `app.ts`: each lane appends its own block). A task starts when the tasks in "Needs" are merged into the lane's branch (or cherry-picked). Dispatch **one child per lane**, chaining its tasks in order and pushing after each. **At most 4 heavy children on the dev box at once.**

| Lane                               | Tasks         | Files                                                                                                                                                                                                     | Needs                    | Agent-h |
| ---------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------- |
| 0: CSV, contracts, schema, fixture | 1 → 2 → 3 → 4 | `packages/contracts/src/{csv,reporting,reporting-fixture,index}.ts`, `docs/contracts/reporting.md`, `prisma/`, `reporting/{period,fixture}.ts`, `cli.ts`, `config.ts`, `eslint.config.js`, `docs/spec.md` | —                        | 1.2     |
| A: pure report maths               | 5             | `packages/pricing/src/reports.ts`, `packages/pricing/src/index.ts`                                                                                                                                        | —                        | 0.35    |
| B: api jobs + quotes               | 6 → 7 → 8     | `sales/application/quotes.ts` (one function), `scheduling/visits.ts` (one line), `reporting/{jobs,quotes}.ts`, `routes.ts`, `app.ts`                                                                      | 6: Task 3; 7: Tasks 4, 5 | 1.0     |
| C: api money + operations          | 9 → 10        | `reporting/{cash-flow,customers,suppliers,visits}.ts`, `routes.ts`, `app.ts`                                                                                                                              | 9: Tasks 4, 5            | 0.7     |
| D: web                             | 11 → 12 → 13  | `apps/web/src/features/reports/**`, `mocks/reporting-handlers.ts`, `features/design/cut-list-csv.ts`, the list pages of Task 13, nav, router                                                              | 11: Task 2               | 1.15    |
| —                                  | 14            | e2e (mock + real), exit check, roadmap, README                                                                                                                                                            | all                      | 0.5     |

**Wave 1:** Tasks 1 → 2 (lane 0), 5 (lane A). **Wave 2:** 3 → 4 (lane 0), 11 (lane D). **Wave 3:** 6, 9, 12. **Wave 4:** 7, 10, 13. **Wave 5:** 8. **Wave 6:** 14. Never more than 4 children (lane A ends in wave 1, lane 0 in wave 2). **Total ≈ 4.9 agent-h** (roadmap Phase 10: 5; was 3 before this plan). Critical path: 1 → 2 → 3 → 4 → 6 → 7 → 8 → 14 (about 2.7 h).

Cross-lane hand-offs: lane 0 pushes Task 1 early as its own commit `feat(contracts): toCsv with a formula-injection guard (Task 1)`, for lane D **and for the Phase 11 and Phase 13 plans**, which import it instead of writing their own; then Task 2 as `docs(contract): reporting v1.1 and SYNTHETIC_REPORTS (Task 2)` for lane D; then Task 4 as `test(reporting): SYNTHETIC report fixture and seed-report-fixture (Task 4)` for lanes B and C. Lane A pushes Task 5 as `feat(pricing): report maths (Task 5)`. Consumers poll `git fetch` for up to ~20 min, else build against the interfaces below.

**Shared CSV interface (Phases 11 and 13 build against this):**

```ts
// packages/contracts/src/csv.ts, exported from '@openglazier/contracts'
export type CsvMoney = { readonly cents: string | bigint }; // Money instances and MoneySchema JSON both fit
export type CsvValue = string | number | bigint | boolean | CsvMoney | null | undefined;
export interface CsvColumn<T> {
  readonly header: string;
  readonly value: (row: T) => CsvValue;
}
/** One RFC 4180 field: money as `-1234.50`, null as empty, formula-like text prefixed with `'`. */
export function csvCell(v: CsvValue): string;
/** UTF-8 BOM, a header row, one row per item, \r\n after every row. */
export function toCsv<T>(columns: readonly CsvColumn<T>[], rows: Iterable<T>): string;
```

---

## Lane 0: CSV, contracts, schema, fixture

### Task 1: `toCsv` (the shared CSV writer)

**Files:**

- Create: `packages/contracts/src/csv.ts`, `packages/contracts/src/csv.test.ts`
- Modify: `packages/contracts/src/index.ts` (`export * from './csv.js';`)

- [ ] **Step 1: Write the failing test.**

```ts
// packages/contracts/src/csv.test.ts
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { csvCell, toCsv, type CsvColumn } from './csv.js';

describe('csvCell', () => {
  it.each([
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    [
      '=HYPERLINK("https://example.com","Price")',
      '"\'=HYPERLINK(""https://example.com"",""Price"")"',
    ],
    ['+1 555 0100', '"\'+1 555 0100"'],
    ['-5', '"\'-5"'],
    ['@SUM(A1)', '"\'@SUM(A1)"'],
    ['\t=1', '"\'\t=1"'],
    ['\r=1', '"\'\r=1"'],
    ['＝1+1', '"\'＝1+1"'],
    ['2025-01-31', '2025-01-31'],
    ['', ''],
  ])('%j → %s', (input, out) => {
    expect(csvCell(input)).toBe(out);
  });

  it('writes money as a plain decimal, never prefixed', () => {
    expect(csvCell({ cents: '-500' })).toBe('-5.00');
    expect(csvCell({ cents: 123450n })).toBe('1234.50');
    expect(csvCell({ cents: '7' })).toBe('0.07');
    expect(csvCell({ cents: '-7' })).toBe('-0.07');
  });

  it('writes numbers, booleans and empties; refuses NaN and Infinity', () => {
    expect([
      csvCell(42),
      csvCell(-3),
      csvCell(10n),
      csvCell(true),
      csvCell(null),
      csvCell(undefined),
    ]).toEqual(['42', '-3', '10', 'true', '', '']);
    expect(() => csvCell(Number.NaN)).toThrow(RangeError);
    expect(() => csvCell(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('never lets a string cell start a formula (property)', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const cell = csvCell(s).replace(/^"/, '');
        expect(/^[=+\-@\t\r＝＋－＠]/.test(cell)).toBe(false);
      }),
    );
  });
});

describe('toCsv', () => {
  it('BOM, header, one line per row', () => {
    const cols: CsvColumn<{ n: string; v: { cents: string } }>[] = [
      { header: 'Name', value: (r) => r.n },
      { header: 'Amount', value: (r) => r.v },
    ];
    expect(toCsv(cols, [{ n: 'Q-1, A', v: { cents: '200000' } }])).toBe(
      '\uFEFFName,Amount\r\n"Q-1, A",2000.00\r\n',
    );
    expect(toCsv(cols, [])).toBe('\uFEFFName,Amount\r\n');
  });
});
```

- [ ] **Step 2: Run it and see it fail.** `pnpm --filter @openglazier/contracts exec vitest run src/csv.test.ts` → FAIL (`Cannot find module './csv.js'`).

- [ ] **Step 3: Implement.**

```ts
// packages/contracts/src/csv.ts
export type CsvMoney = { readonly cents: string | bigint };
export type CsvValue = string | number | bigint | boolean | CsvMoney | null | undefined;
export interface CsvColumn<T> {
  readonly header: string;
  readonly value: (row: T) => CsvValue;
}

// OWASP CSV injection: these first characters make a spreadsheet read a formula.
const FORMULA = /^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;
const QUOTE = /[",\r\n]/;

const decimal = (cents: bigint): string => {
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${String(abs / 100n)}.${String(abs % 100n).padStart(2, '0')}`;
};

export function csvCell(v: CsvValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return decimal(BigInt(v.cents));
  if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError(`CSV number ${String(v)}`);
  if (typeof v !== 'string') return String(v);
  const text = FORMULA.test(v) ? `'${v}` : v;
  return text !== v || QUOTE.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv<T>(columns: readonly CsvColumn<T>[], rows: Iterable<T>): string {
  const line = (cells: readonly string[]) => `${cells.join(',')}\r\n`;
  let out = `\uFEFF${line(columns.map((c) => csvCell(c.header)))}`;
  for (const r of rows) out += line(columns.map((c) => csvCell(c.value(r))));
  return out;
}
```

- [ ] **Step 4: Run it and see it pass.** Same command → PASS (17 tests).
- [ ] **Step 5: Gate, commit, push early.** `git commit -m "feat(contracts): toCsv with a formula-injection guard (Task 1)"`, `git push -u origin <lane branch>`.

### Task 2: Contracts (reporting v1.1), `SYNTHETIC_REPORTS`, spec rows

**Files:**

- Create: `packages/contracts/src/reporting-fixture.ts`, `packages/contracts/src/phase10.test.ts`
- Modify: `packages/contracts/src/reporting.ts`, `packages/contracts/src/index.ts` (`export * from './reporting-fixture.js';`), `docs/contracts/reporting.md`, `docs/spec.md` (rows Q16, S10, O8, P1, P2, P4, P5, P6, P7, P8 notes; §3 `visits(… reschedule_count)` and `line_items.design_summary` note; §3 "Reports are plain SQL views" names the five views and says money sums and rates are computed in `packages/pricing/src/reports.ts`)

**Interfaces** (append to `packages/contracts/src/reporting.ts`; reuse `MoneySchema`, `BpSchema`, `LeadSourceSchema`, `CustomerTypeSchema`, `QuoteStatusSchema`, `JobAutoStatusSchema`; `DateOnly = z.iso.date()` locally as the other files do):

```ts
const DateOnly = z.iso.date();
const Minutes = z.int();
const Rate = BpSchema.nullable();
const MAX_DAYS = 1096;
const span = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

export const ReportPeriodSchema = z
  .object({ from: DateOnly, to: DateOnly })
  .refine((p) => p.from <= p.to, { path: ['to'], message: 'The end is before the start' })
  .refine((p) => span(p.from, p.to) < MAX_DAYS, { path: ['to'], message: 'At most three years' });
export const JOB_DATE_BY = ['accepted', 'installed', 'invoiced', 'paid'] as const;
export const JobReportQuerySchema = z
  .object({ from: DateOnly, to: DateOnly, dateBy: z.enum(JOB_DATE_BY).default('accepted') })
  .refine((p) => p.from <= p.to, { path: ['to'], message: 'The end is before the start' })
  .refine((p) => span(p.from, p.to) < MAX_DAYS, { path: ['to'], message: 'At most three years' });
export const CashFlowQuerySchema = z.object({
  asOf: DateOnly.optional(), // default: the company's today
  weeks: z.coerce.number().pipe(z.int().min(1).max(26)).default(13),
});
export const SourceKeySchema = z.enum([...LeadSourceSchema.options, 'none']);

export const CostSplitSchema = z.object({
  glass: MoneySchema,
  hardware: MoneySchema,
  labour: MoneySchema,
  other: MoneySchema,
  total: MoneySchema,
});
export const JobPnlSchema = z.object({
  jobId: z.uuid(),
  number: z.string(),
  title: z.string(),
  customerId: z.uuid(),
  customerName: z.string(),
  jobType: z.string(),
  source: SourceKeySchema,
  status: JobAutoStatusSchema,
  on: DateOnly, // the local date of the dateBy milestone
  quoted: z.object({ sell: MoneySchema, cost: CostSplitSchema, minutes: Minutes, marginBp: Rate }),
  invoiced: MoneySchema, // pre-tax, net of credit notes
  actual: z.object({ cost: CostSplitSchema, minutes: Minutes, marginBp: Rate }),
});
export const PnlGroupSchema = z.object({
  key: z.string(),
  label: z.string(),
  jobs: z.int(),
  marginJobs: z.int(),
  quotedSell: MoneySchema,
  quotedCost: MoneySchema,
  quotedMarginBp: Rate,
  invoiced: MoneySchema,
  actualCost: MoneySchema,
  actualMarginBp: Rate,
  quotedMinutes: Minutes,
  actualMinutes: Minutes,
});
export const JobReportSchema = z.object({
  jobs: z.array(JobPnlSchema),
  byType: z.array(PnlGroupSchema),
  byCustomer: z.array(PnlGroupSchema),
  bySource: z.array(PnlGroupSchema),
  totals: PnlGroupSchema,
});

export const QuoteReportRowSchema = z.object({
  quoteId: z.uuid(),
  number: z.string(),
  jobId: z.uuid(),
  jobNumber: z.string(),
  customerName: z.string(),
  jobType: z.string(),
  source: SourceKeySchema,
  status: QuoteStatusSchema,
  sentOn: DateOnly,
  acceptedOn: DateOnly.nullable(),
  value: MoneySchema,
  lostReason: z.string().nullable(),
  enquiryToSentDays: z.int().nullable(),
  sentToAcceptedDays: z.int().nullable(),
});
export const QuoteOutcomeSchema = z.object({
  key: z.string(),
  label: z.string(),
  sent: z.int(),
  won: z.int(),
  lost: z.int(),
  expired: z.int(),
  cancelled: z.int(),
  open: z.int(),
  wonValue: MoneySchema,
  lostValue: MoneySchema,
  openValue: MoneySchema,
  winRateBp: Rate,
});
export const QuoteReportSchema = z.object({
  quotes: z.array(QuoteReportRowSchema),
  summary: QuoteOutcomeSchema.extend({
    medianEnquiryToSentDays: z.int().nullable(),
    medianSentToAcceptedDays: z.int().nullable(),
  }),
  byType: z.array(QuoteOutcomeSchema),
  bySource: z.array(QuoteOutcomeSchema),
  months: z.array(
    z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      quotesSent: z.int(),
      quotedValue: MoneySchema,
      won: z.int(),
      wonValue: MoneySchema,
      invoiced: MoneySchema,
      received: MoneySchema,
      surcharges: MoneySchema,
    }),
  ),
  forecast: z.object({
    asOf: DateOnly,
    backlog: MoneySchema,
    openPipeline: MoneySchema,
    winRateBp: Rate,
    weightedPipeline: MoneySchema,
    total: MoneySchema,
  }),
});

export const CashFlowSchema = z.object({
  asOf: DateOnly,
  overdue: MoneySchema,
  weeks: z.array(
    z.object({ start: DateOnly, invoices: MoneySchema, accepted: MoneySchema, total: MoneySchema }),
  ),
  later: MoneySchema,
  unscheduled: MoneySchema,
  total: MoneySchema,
  items: z.array(
    z.object({
      kind: z.enum(['invoice', 'accepted']),
      id: z.uuid(),
      label: z.string(),
      jobNumber: z.string(),
      customerName: z.string(),
      expectedOn: DateOnly.nullable(),
      amount: MoneySchema,
      overdue: z.boolean(),
    }),
  ),
});

export const CustomerReportSchema = z.object({
  customers: z.array(
    z.object({
      customerId: z.uuid(),
      name: z.string(),
      type: CustomerTypeSchema,
      jobs: z.int(),
      invoicedJobs: z.int(),
      kind: z.enum(['repeat', 'one-off', 'prospect']),
      firstJobOn: DateOnly.nullable(),
      lastJobOn: DateOnly.nullable(),
      lifetimeValue: MoneySchema,
      invoiced: MoneySchema,
      paid: MoneySchema,
      balance: MoneySchema,
      overdue: MoneySchema,
      paidInvoices: z.int(),
      paidOnTime: z.int(),
      onTimeBp: Rate,
      medianDaysToPay: z.int().nullable(),
    }),
  ),
  summary: z.object({ repeat: z.int(), oneOff: z.int(), prospects: z.int() }),
});

export const SupplierReportSchema = z.object({
  suppliers: z.array(
    z.object({
      supplierId: z.uuid(),
      name: z.string(),
      kind: z.enum(['glass', 'hardware', 'both']),
      leadDays: z.int(),
      pos: z.int(),
      received: z.int(),
      open: z.int(),
      overdueOpen: z.int(),
      onTime: z.int(),
      onTimeBp: Rate,
      medianLeadDays: z.int().nullable(),
      ordered: MoneySchema,
      receivedCost: MoneySchema,
      variance: MoneySchema,
      reworks: z.object({ supplier: z.int(), me: z.int(), site_condition: z.int() }),
    }),
  ),
});

export const VisitReportSchema = z.object({
  visits: z.array(
    z.object({
      visitId: z.uuid(),
      jobId: z.uuid(),
      jobNumber: z.string(),
      kind: z.enum(['measure', 'install', 'service']),
      startsOn: DateOnly,
      crew: z.int(),
      bookedMinutes: Minutes,
      loggedMinutes: Minutes,
      varianceMinutes: Minutes,
      reschedules: z.int(),
    }),
  ),
  totals: z.object({
    visits: z.int(),
    bookedMinutes: Minutes,
    loggedMinutes: Minutes,
    varianceMinutes: Minutes,
    reschedules: z.int(),
    rescheduledVisits: z.int(),
  }),
});
```

The refined schemas are not `.extend`ed (the zod 4 lesson from Phase 7). Export the `z.infer` types (`JobReport`, `QuoteReport`, `CashFlow`, `CustomerReport`, `SupplierReport`, `VisitReport`, `ReportPeriod`, `JobReportQuery`, `CashFlowQuery`).

**`reporting-fixture.ts`** exports `REPORT_FIXTURE_IDS` (fixed RFC 4122 v7-shaped uuids, e.g. `01940000-0000-7000-8000-0000000000a1` for C1; one constant per row the expected answers name: customers, jobs, quotes, invoices, suppliers, visits), `REPORT_FIXTURE_PERIOD = { from: '2025-01-01', to: '2025-03-31' }` and `SYNTHETIC_REPORTS: { jobs: JobReport; quotes: QuoteReport; cashFlow: CashFlow; customers: CustomerReport['customers']; suppliers: SupplierReport; visits: VisitReport }`, written from the tables in "The SYNTHETIC dataset" with `const m = (c: number) => ({ cents: String(c) })`. The 11 empty cash-flow weeks are built with `addDays('2025-04-14', 7 * i)`. A header comment says `SYNTHETIC: hand-computed in docs/plans/phase-10-reporting.md. TODO(real-data): none (test data).`

- [ ] **Step 1: Write the failing test.**

```ts
// packages/contracts/src/phase10.test.ts
import { describe, expect, it } from 'vitest';
import {
  CashFlowQuerySchema,
  CashFlowSchema,
  CustomerReportSchema,
  JobReportQuerySchema,
  JobReportSchema,
  QuoteReportSchema,
  SupplierReportSchema,
  SYNTHETIC_REPORTS,
  VisitReportSchema,
} from './index.js';

describe('reporting v1.1', () => {
  it('the expected answers parse as their own schemas', () => {
    expect(JobReportSchema.parse(SYNTHETIC_REPORTS.jobs)).toEqual(SYNTHETIC_REPORTS.jobs);
    expect(QuoteReportSchema.parse(SYNTHETIC_REPORTS.quotes)).toEqual(SYNTHETIC_REPORTS.quotes);
    expect(CashFlowSchema.parse(SYNTHETIC_REPORTS.cashFlow).weeks).toHaveLength(13);
    CustomerReportSchema.parse({
      customers: SYNTHETIC_REPORTS.customers,
      summary: { repeat: 1, oneOff: 1, prospects: 1 },
    });
    SupplierReportSchema.parse(SYNTHETIC_REPORTS.suppliers);
    VisitReportSchema.parse(SYNTHETIC_REPORTS.visits);
  });

  it('the hand-computed totals add up', () => {
    const { jobs, quotes, cashFlow } = SYNTHETIC_REPORTS;
    const sum = (xs: { cents: string }[]) => xs.reduce((s, x) => s + BigInt(x.cents), 0n);
    expect(sum(jobs.jobs.map((j) => j.invoiced))).toBe(BigInt(jobs.totals.invoiced.cents));
    expect(sum(quotes.months.map((m) => m.invoiced))).toBe(430000n); // = jobs' invoiced
    expect(sum(quotes.months.map((m) => m.received))).toBe(431500n);
    expect(BigInt(cashFlow.total.cents)).toBe(
      BigInt(cashFlow.overdue.cents) + sum(cashFlow.weeks.map((w) => w.total)),
    );
    for (const j of jobs.jobs) {
      const c = j.actual.cost;
      expect(sum([c.glass, c.hardware, c.labour, c.other])).toBe(BigInt(c.total.cents));
    }
  });

  it('refuses bad periods and options', () => {
    const bad = (q: object) =>
      JobReportQuerySchema.safeParse(q).error?.issues.map((i) => i.path.join('.'));
    expect(bad({ from: '2025-03-31', to: '2025-01-01' })).toEqual(['to']);
    expect(bad({ from: '2022-01-01', to: '2025-01-02' })).toEqual(['to']);
    expect(bad({ from: '2025-01-01', to: '2025-13-01' })).toEqual(['to']);
    expect(bad({ from: '2025-01-01', to: '2025-01-31', dateBy: 'sent' })).toEqual(['dateBy']);
    expect(CashFlowQuerySchema.safeParse({ weeks: '27' }).success).toBe(false);
    expect(CashFlowQuerySchema.parse({})).toEqual({ weeks: 13 });
  });
});
```

- [ ] **Step 2: Run it and see it fail.** `pnpm --filter @openglazier/contracts exec vitest run src/phase10.test.ts` → FAIL (missing exports).
- [ ] **Step 3: Write the contract doc** `docs/contracts/reporting.md` v1.1: the Model table gains one row per schema above (fields as in the zod), a Rules section (period → local dates of the company time zone; revenue pre-tax net of credit notes; cash tax-inclusive; refunds and surcharges as in Global Constraints; labour; job type and source; win rate; medians are lower medians; cash-flow buckets; "rates are `null` when the denominator is 0"), and the routes:

  | Route                    | Query                   | Response                                 |
  | ------------------------ | ----------------------- | ---------------------------------------- |
  | `GET /reports/jobs`      | `from`, `to`, `dateBy?` | `200 JobReport` · `400` (period, dateBy) |
  | `GET /reports/quotes`    | `from`, `to`            | `200 QuoteReport` · `400`                |
  | `GET /reports/cash-flow` | `asOf?`, `weeks?`       | `200 CashFlow` · `400`                   |
  | `GET /reports/customers` |                         | `200 CustomerReport`                     |
  | `GET /reports/suppliers` | `from`, `to`            | `200 SupplierReport` · `400`             |
  | `GET /reports/visits`    | `from`, `to`            | `200 VisitReport` · `400`                |

  Changelog: `v1.1 (Phase 10): the six reports; CSV export is client-side through toCsv (packages/contracts).`

- [ ] **Step 4: Write the zod and the fixture constant**, then run the test → PASS (3 tests). Update the spec rows (one note each, e.g. P5: "Inflows only, 13 weeks, as of a date (Phase 10 plan)"; P7: "CSV of every report and list page via `toCsv`"; S10: "`visits.reschedule_count` from 0011").
- [ ] **Step 5: Gate, commit, push.** `docs(contract): reporting v1.1 and SYNTHETIC_REPORTS (Task 2)`.

### Task 3: Migration `0011_reporting`

**Files:**

- Create: `apps/api/prisma/migrations/0011_reporting/migration.sql`, `apps/api/src/shared/db/reporting-views.test.ts`
- Modify: `apps/api/prisma/schema.prisma` (`Visit`: `rescheduleCount Int @default(0) @map("reschedule_count")`)

- [ ] **Step 1: Write the failing test.**

```ts
// apps/api/src/shared/db/reporting-views.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './test-db.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await db.stop();
});

describe('0011_reporting', () => {
  it('creates the report views', async () => {
    const rows = await db.prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.views WHERE table_name LIKE 'v_%' ORDER BY 1`;
    expect(rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining([
        'v_job_facts',
        'v_report_jobs',
        'v_report_pos',
        'v_report_quotes',
        'v_report_visits',
      ]),
    );
  });

  it('visits.reschedule_count defaults to 0 and refuses negatives', async () => {
    const cols = await db.prisma.$queryRaw<{ column_default: string }[]>`
      SELECT column_default FROM information_schema.columns
      WHERE table_name = 'visits' AND column_name = 'reschedule_count'`;
    expect(cols).toEqual([{ column_default: '0' }]);
    const check = await db.prisma.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint WHERE conname = 'visits_reschedule_count_check'`;
    expect(check).toHaveLength(1);
  });

  it('every report view answers on an empty database', async () => {
    for (const v of ['v_report_jobs', 'v_report_quotes', 'v_report_pos', 'v_report_visits']) {
      await expect(db.prisma.$queryRawUnsafe(`SELECT * FROM ${v}`)).resolves.toEqual([]);
    }
  });
});
```

- [ ] **Step 2: Run it and see it fail.** `pnpm --filter @openglazier/api exec vitest run src/shared/db/reporting-views.test.ts` → FAIL (views missing).
- [ ] **Step 3: Implement.** Base SQL from `prisma migrate diff` for the one column, then by hand:

```sql
-- 0011_reporting (Phase 10). Expand only: one column, five views.
ALTER TABLE "visits" ADD COLUMN "reschedule_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "visits" ADD CONSTRAINT "visits_reschedule_count_check" CHECK ("reschedule_count" >= 0);

-- Job type: the items' design module or item category when they all agree; 'mixed'; 'none'.
-- Source: the earliest lead's; enquiry: that lead's time, else the job's creation.
CREATE VIEW "v_job_facts" AS
SELECT j."id" AS "job_id",
  COALESCE((SELECT CASE WHEN count(DISTINCT t."k") = 1 THEN min(t."k") ELSE 'mixed' END
            FROM (SELECT COALESCE(d."module_id", ic."name", 'other') AS "k"
                  FROM "job_items" ji
                  LEFT JOIN "designs" d ON d."id" = ji."design_id"
                  LEFT JOIN "item_categories" ic ON ic."id" = ji."category_id"
                  WHERE ji."job_id" = j."id") t
            HAVING count(*) > 0), 'none') AS "job_type",
  COALESCE((SELECT l."source"::text FROM "leads" l WHERE l."job_id" = j."id"
            ORDER BY l."created_at", l."id" LIMIT 1), 'none') AS "source",
  COALESCE((SELECT min(l."created_at") FROM "leads" l WHERE l."job_id" = j."id"), j."created_at") AS "enquiry_at"
FROM "jobs" j;

-- Per job: the accepted option's frozen totals and cost split, billed amounts, received costs, labour.
-- Cents are bigint; labour minutes floor each closed log (labourMinutes' rule).
CREATE VIEW "v_report_jobs" AS
SELECT j."id" AS "job_id", j."number", j."title", j."customer_id", c."name" AS "customer_name",
  j."created_at", j."closed_at", f."job_type", f."source",
  acc."accepted_at",
  (acc."totals" -> (acc."option_id"::text) -> 'subtotal' ->> 'cents')::bigint AS "quoted_sell_cents",
  (acc."totals" -> (acc."option_id"::text) -> 'total' ->> 'cents')::bigint AS "quoted_total_cents",
  (acc."totals" -> (acc."option_id"::text) -> 'cost' ->> 'cents')::bigint AS "quoted_cost_cents",
  q."glass" AS "quoted_glass_cents", q."hardware" AS "quoted_hardware_cents",
  q."labour" AS "quoted_labour_cents", q."minutes" AS "quoted_minutes",
  inv."net" AS "invoiced_cents", inv."billed_subtotal" AS "billed_subtotal_cents",
  inv."billed_total" AS "billed_total_cents",
  po."glass" AS "actual_glass_cents", po."hardware" AS "actual_hardware_cents",
  po."other" AS "actual_other_cents", po."received_any",
  (SELECT COALESCE(sum(floor(extract(epoch FROM (tl."clock_out" - tl."clock_in")) / 60)), 0)::int
     FROM "time_logs" tl JOIN "visits" v ON v."id" = tl."visit_id"
     JOIN "work_orders" w ON w."id" = v."work_order_id"
     WHERE w."job_id" = j."id" AND tl."clock_out" IS NOT NULL) AS "labour_minutes"
FROM "jobs" j
JOIN "customers" c ON c."id" = j."customer_id"
JOIN "v_job_facts" f ON f."job_id" = j."id"
LEFT JOIN LATERAL (
  SELECT a."option_id", a."accepted_at", r."totals" FROM "acceptances" a
  JOIN "quote_revisions" r ON r."id" = a."quote_revision_id" JOIN "quotes" qq ON qq."id" = r."quote_id"
  WHERE qq."job_id" = j."id" AND qq."status" = 'ACCEPTED'
  ORDER BY a."accepted_at" DESC LIMIT 1) acc ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(sum(li."qty" * COALESCE((li."design_summary" -> 'costByKind' ->> 'glass')::bigint, 0)), 0)::bigint AS "glass",
    COALESCE(sum(li."qty" * COALESCE((li."design_summary" -> 'costByKind' ->> 'hardware')::bigint, 0)), 0)::bigint AS "hardware",
    COALESCE(sum(li."qty" * COALESCE((li."design_summary" -> 'costByKind' ->> 'labour')::bigint, 0)), 0)::bigint AS "labour",
    COALESCE(sum(li."qty" * COALESCE((li."design_summary" ->> 'labourMinutes')::int, 0)), 0)::int AS "minutes"
  FROM "line_items" li WHERE li."option_id" = acc."option_id") q ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(sum(i."subtotal_cents"), 0)::bigint AS "net",
    COALESCE(sum(i."subtotal_cents") FILTER (WHERE i."kind" <> 'credit'), 0)::bigint AS "billed_subtotal",
    COALESCE(sum(i."total_cents") FILTER (WHERE i."kind" <> 'credit'), 0)::bigint AS "billed_total"
  FROM "invoices" i WHERE i."job_id" = j."id" AND i."issued_at" IS NOT NULL) inv ON true
LEFT JOIN LATERAL (
  SELECT
    COALESCE(sum(pl."received_qty" * COALESCE(pl."actual_unit_cost_cents", pl."unit_cost_cents")) FILTER (WHERE pl."kind" = 'glass'), 0)::bigint AS "glass",
    COALESCE(sum(pl."received_qty" * COALESCE(pl."actual_unit_cost_cents", pl."unit_cost_cents")) FILTER (WHERE pl."kind" = 'hardware'), 0)::bigint AS "hardware",
    COALESCE(sum(pl."received_qty" * COALESCE(pl."actual_unit_cost_cents", pl."unit_cost_cents")) FILTER (WHERE pl."kind" = 'other'), 0)::bigint AS "other",
    COALESCE(bool_or(pl."received_qty" > 0), false) AS "received_any"
  FROM "po_lines" pl JOIN "purchase_orders" p ON p."id" = pl."po_id"
  WHERE p."job_id" = j."id" AND p."status" IN ('SENT', 'ACKNOWLEDGED', 'PARTIAL', 'RECEIVED')) po ON true;

-- Sent quotes. Value: the accepted option's subtotal, else the first option of the latest sent revision.
CREATE VIEW "v_report_quotes" AS
SELECT q."id" AS "quote_id", q."number", q."job_id", j."number" AS "job_number", c."name" AS "customer_name",
  q."status", q."sent_at", q."expires_at", q."lost_reason", f."job_type", f."source", f."enquiry_at",
  (SELECT max(a."accepted_at") FROM "acceptances" a JOIN "quote_revisions" r ON r."id" = a."quote_revision_id"
     WHERE r."quote_id" = q."id") AS "accepted_at",
  q."sent_at" = (SELECT min(q2."sent_at") FROM "quotes" q2 WHERE q2."job_id" = q."job_id") AS "first_for_job",
  COALESCE(
    (SELECT (r."totals" -> (a."option_id"::text) -> 'subtotal' ->> 'cents')::bigint
       FROM "acceptances" a JOIN "quote_revisions" r ON r."id" = a."quote_revision_id"
       WHERE r."quote_id" = q."id" ORDER BY a."accepted_at" DESC LIMIT 1),
    (SELECT (r."totals" -> (o."id"::text) -> 'subtotal' ->> 'cents')::bigint
       FROM "quote_revisions" r JOIN "quote_options" o ON o."revision_id" = r."id"
       WHERE r."quote_id" = q."id" AND r."sent_at" IS NOT NULL
       ORDER BY r."rev_no" DESC, o."sort", o."created_at" LIMIT 1),
    0) AS "value_cents"
FROM "quotes" q JOIN "jobs" j ON j."id" = q."job_id" JOIN "customers" c ON c."id" = j."customer_id"
JOIN "v_job_facts" f ON f."job_id" = q."job_id"
WHERE q."sent_at" IS NOT NULL;

-- Ordered POs (never draft or cancelled) with costs and the reworks raised on their lines.
CREATE VIEW "v_report_pos" AS
SELECT p."id" AS "po_id", p."number", p."supplier_id", s."name" AS "supplier_name", s."kind"::text AS "supplier_kind",
  s."lead_days", p."job_id", p."status", p."sent_at", p."expected_at", p."received_at",
  COALESCE(sum(l."qty" * l."unit_cost_cents"), 0)::bigint AS "ordered_cents",
  COALESCE(sum(l."received_qty" * COALESCE(l."actual_unit_cost_cents", l."unit_cost_cents")), 0)::bigint AS "received_cents",
  COALESCE(sum(l."received_qty" * (l."actual_unit_cost_cents" - l."unit_cost_cents"))
           FILTER (WHERE l."actual_unit_cost_cents" IS NOT NULL), 0)::bigint AS "variance_cents",
  (SELECT count(*) FROM "reworks" rw JOIN "po_lines" l2 ON l2."id" = rw."po_line_id"
     WHERE l2."po_id" = p."id" AND rw."fault" = 'supplier')::int AS "reworks_supplier",
  (SELECT count(*) FROM "reworks" rw JOIN "po_lines" l2 ON l2."id" = rw."po_line_id"
     WHERE l2."po_id" = p."id" AND rw."fault" = 'me')::int AS "reworks_me",
  (SELECT count(*) FROM "reworks" rw JOIN "po_lines" l2 ON l2."id" = rw."po_line_id"
     WHERE l2."po_id" = p."id" AND rw."fault" = 'site_condition')::int AS "reworks_site"
FROM "purchase_orders" p JOIN "suppliers" s ON s."id" = p."supplier_id"
LEFT JOIN "po_lines" l ON l."po_id" = p."id"
WHERE p."status" IN ('SENT', 'ACKNOWLEDGED', 'PARTIAL', 'RECEIVED') AND p."sent_at" IS NOT NULL
GROUP BY p."id", s."id";

-- Done visits: booked person-minutes vs logged minutes, and how often the start moved.
CREATE VIEW "v_report_visits" AS
SELECT v."id" AS "visit_id", w."job_id", j."number" AS "job_number", w."kind", v."starts_at",
  COALESCE(cardinality(v."crew_member_ids"), 0) AS "crew",
  (floor(extract(epoch FROM (v."ends_at" - v."starts_at")) / 60)
     * greatest(1, COALESCE(cardinality(v."crew_member_ids"), 0)))::int AS "booked_minutes",
  (SELECT COALESCE(sum(floor(extract(epoch FROM (tl."clock_out" - tl."clock_in")) / 60)), 0)::int
     FROM "time_logs" tl WHERE tl."visit_id" = v."id" AND tl."clock_out" IS NOT NULL) AS "logged_minutes",
  v."reschedule_count"
FROM "visits" v JOIN "work_orders" w ON w."id" = v."work_order_id" JOIN "jobs" j ON j."id" = w."job_id"
WHERE v."status" = 'DONE';
```

The PO status list repeats `ORDERED_STATUSES`; a comment above `v_report_pos` and one above `v_report_jobs`' PO lateral say so (`-- = ORDERED_STATUSES (procurement/domain/purchase-order.ts)`).

- [ ] **Step 4: Run it and see it pass** (3 tests), then `pnpm --filter @openglazier/api exec prisma generate`.
- [ ] **Step 5: Gate, commit, push.** `feat(db): 0011_reporting views and visits.reschedule_count (Task 3)`.

### Task 4: The SYNTHETIC fixture, `seed-report-fixture`, `periodOf`

**Files:**

- Create: `apps/api/src/modules/reporting/fixture.ts`, `apps/api/src/modules/reporting/fixture.test.ts`, `apps/api/src/modules/reporting/period.ts`
- Modify: `apps/api/src/cli.ts` (command + `USAGE` line), `apps/api/src/config.ts` (`OG_ALLOW_SYNTHETIC: z.enum(['0', '1']).default('0')` → `allowSynthetic: boolean`, passed to `runCli` through `CliIo`), `eslint.config.js` (money glob += `apps/api/src/modules/reporting/**/*.ts`), `infra/compose/e2e-real.yml` (`OG_ALLOW_SYNTHETIC: '1'` on the Playwright service)

**Interfaces:**

```ts
// apps/api/src/modules/reporting/period.ts
export interface Period {
  readonly from: string;
  readonly to: string;
  readonly start: Date;
  readonly end: Date;
  readonly tz: string;
}
/** Company-local [from, to] as the instant range [start, end); SQL compares instants only. */
export async function periodOf(db: Tx | PrismaClient, from: string, to: string): Promise<Period>;
// = { from, to, tz, start: zonedToUtc(from, '00:00', tz), end: zonedToUtc(addDays(to, 1), '00:00', tz) }, tz = await companyZone(db)

// apps/api/src/modules/reporting/fixture.ts
/** SYNTHETIC: the dataset of docs/plans/phase-10-reporting.md. Returns false when already loaded. */
export async function seedReportFixture(prisma: PrismaClient): Promise<boolean>;
```

Fixture rules: one `prisma.$transaction` (60 s timeout); every row id from `REPORT_FIXTURE_IDS`; every instant `zonedToUtc(date, time, await companyZone(tx))`; every jsonb through its schema's `.parse` (`QuoteSnapshotSchema`, `OptionTotalsSchema` per option, `PresentationSchema`, `InvoiceSnapshotSchema`, the lead payload schema) so the real stack's pages can open every fixture document; quote revisions are inserted unsent with their options and lines, then updated with `sent_at` (the `quote_revisions_immutable` trigger allows the first update); invoices are inserted as drafts, their lines and tax rows added, then one update sets `number`, `issued_on`, `issued_at`, `due_on`, `overdue_at` (`zonedToUtc(addDays(due_on, 1), '00:00', tz)`), `snapshot` (the `invoice_child_immutable` trigger refuses lines on an issued invoice); payments and refunds are inserted once (append-only). Design-like lines are `kind: 'item'` with `design_summary: { panels: [], costByKind: { glass, hardware, labour }, labourMinutes }` (cents strings, per unit) and no design. The tax code is the `GST` row seeded by `0003`. `true` on the first load; `false`, writing nothing, when the C1 customer id exists.

CLI: `openglazier seed-report-fixture` prints `SYNTHETIC report fixture loaded (Q1 2025).` or `SYNTHETIC report fixture already loaded.`, exit 0; without `OG_ALLOW_SYNTHETIC=1` it prints `Refused: set OG_ALLOW_SYNTHETIC=1 (test instances only).` and exits 1.

- [ ] **Step 1: Write the failing test.**

```ts
// apps/api/src/modules/reporting/fixture.test.ts
import { REPORT_FIXTURE_IDS as ID } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../../cli.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { jobProgress } from '../sales/index.js';
import { seedReportFixture } from './fixture.js';

let db: TestDb;
let t: DbTestApp;
// Local 2025-03-31 12:00 in Regina (UTC−6 all year): the fixture's "today".
const NOW = new Date('2025-03-31T18:00:00.000Z');
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  await completeSetup(t, { timezone: 'America/Regina' });
  expect(await seedReportFixture(db.prisma)).toBe(true);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('SYNTHETIC report fixture', () => {
  it('loads once', async () => {
    expect(await seedReportFixture(db.prisma)).toBe(false);
    expect(await db.prisma.job.count({ where: { number: { startsWith: 'SYN-' } } })).toBe(5);
  });

  it('gives the planned job statuses', async () => {
    const p = await jobProgress(db.prisma, [ID.j1, ID.j2, ID.j3]);
    // jobStatus over each row: J1 and J2 PAID, J3 INVOICE_OVERDUE (the refund reopened its deposit)
    expect(p.map((r) => r.status)).toEqual(['PAID', 'PAID', 'INVOICE_OVERDUE']);
  });

  it('puts the raw numbers in the views', async () => {
    const [j1] = await db.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT quoted_sell_cents, quoted_glass_cents, quoted_minutes, invoiced_cents, actual_glass_cents,
             actual_hardware_cents, received_any, labour_minutes, job_type, source
      FROM v_report_jobs WHERE job_id = ${ID.j1}::uuid`;
    expect(j1).toEqual({
      quoted_sell_cents: 200000n,
      quoted_glass_cents: 63000n,
      quoted_minutes: 120,
      invoiced_cents: 200000n,
      actual_glass_cents: 65000n,
      actual_hardware_cents: 30000n,
      received_any: true,
      labour_minutes: 375,
      job_type: 'SYNTHETIC Shower',
      source: 'phone',
    });
    const visits = await db.prisma.$queryRaw<
      { visit_id: string }[]
    >`SELECT visit_id FROM v_report_visits`;
    expect(visits.map((v) => v.visit_id).sort()).toEqual([ID.v1, ID.v2].sort()); // V3 is cancelled
  });

  it('the CLI refuses without OG_ALLOW_SYNTHETIC and is idempotent with it', async () => {
    const lines: string[] = [];
    const io = { prisma: db.prisma, clock: () => NOW, print: (s: string) => lines.push(s) };
    expect(await runCli(['seed-report-fixture'], { ...io, allowSynthetic: false } as never)).toBe(
      1,
    );
    expect(await runCli(['seed-report-fixture'], { ...io, allowSynthetic: true } as never)).toBe(0);
    expect(lines).toEqual([
      'Refused: set OG_ALLOW_SYNTHETIC=1 (test instances only).',
      'SYNTHETIC report fixture already loaded.',
    ]);
  });
});
```

(Adjust the `jobProgress` row shape to what it returns on main, mapping through `jobStatus`; replace the `as never` with the real `CliIo` fields the other CLI tests build.)

- [ ] **Step 2: Run it and see it fail.** `pnpm --filter @openglazier/api exec vitest run src/modules/reporting/fixture.test.ts` → FAIL (`./fixture.js` missing).
- [ ] **Step 3: Implement** `period.ts`, `fixture.ts`, the CLI command, the config field and the glob.
- [ ] **Step 4: Run it and see it pass** (4 tests).
- [ ] **Step 5: Gate, commit, push early.** `test(reporting): SYNTHETIC report fixture and seed-report-fixture (Task 4)`.

#### Deviations (lane 0, Tasks 1–4)

- Task 1: fast-check has no default export here; the test uses `import * as fc` (as `packages/core` does) and awaits `fc.assert`. `@openglazier/contracts` gains the devDependency `fast-check` (`catalog:`). `CsvMoney` is an `interface` (lint). 17 tests.
- Task 2: the period refinements use `error:` (zod 4 deprecates `message:`) and pass a malformed date (its span is `NaN`), so `to: '2025-13-01'` gives one issue on `to`, not two. Choices the tables left open: a type group's `key` = its label (the type name); source labels `Email`, `None`, `Phone`, `Walk-in`, `Web form`; the totals/summary row is `key: 'total', label: 'Total'`; the cash-flow `accepted` item has `id` = the job id and `label` = the accepted quote's number (`SYN-Q3`). Job titles are `SYNTHETIC …` lower-case descriptions.
- Task 4: `REPORT_FIXTURE_IDS` holds the rows the reports name; the fixture's other rows (categories, crew, leads, items, revisions, options, lines, acceptances, POs, lines, rework, WOs, logs, invoice lines, tax rows, payments, refund) take `reportFixtureId(n)` with n from 0x101 in write order, so every id is still fixed. `CliIo.allowSynthetic` is optional (absent = refused), so the other CLI tests are unchanged and the test needs no `as never`. The test has a fifth case: SYN-Q4 (local 01-31 23:30) falls inside `periodOf('2025-01-01', '2025-01-31')`. `config.test.ts` gains one case for `OG_ALLOW_SYNTHETIC`. Every raw view number was checked against the tables above before commit: they agree, so no expected value changed.

---

## Lane A: pure report maths

### Task 5: `packages/pricing/src/reports.ts`

**Files:**

- Create: `packages/pricing/src/reports.ts`, `packages/pricing/src/reports.test.ts`
- Modify: `packages/pricing/src/index.ts`

**Interfaces:**

```ts
import { Money } from '@openglazier/core/units';
import type { Costing } from './price-design.js';

/** A design line's frozen split, per unit: glass includes processing; the rest of `cost` is "other". */
export function costSplit(c: Pick<Costing, 'lines'>): {
  readonly glass: Money;
  readonly hardware: Money;
  readonly labour: Money;
  readonly labourMinutes: number;
};
/** minutes × rate ÷ 60, half-up (job costing's rule). */
export function labourCost(minutes: number, ratePerHour: Money): Money;
/** n ÷ d in basis points, half-up; null when d = 0. */
export function ratioBp(n: number, d: number): bigint | null;
/** The lower median of whole numbers; null for none. */
export function lowerMedian(xs: readonly number[]): number | null;
/** Whole calendar days from one YYYY-MM-DD to another (negative if earlier). */
export function daysBetween(from: string, to: string): number;
/** The Monday on or before a YYYY-MM-DD. */
export function weekStart(date: string): string;

export interface PnlInput {
  readonly quotedSell: Money;
  readonly quotedCost: Money;
  readonly invoiced: Money;
  readonly actualCost: Money;
  readonly hasActual: boolean;
  readonly quotedMinutes: number;
  readonly actualMinutes: number;
}
/** Sums a group; the actual margin is over the rows with `hasActual` only. */
export function pnlGroup(rows: readonly PnlInput[]): {
  readonly jobs: number;
  readonly marginJobs: number;
  readonly quotedSell: Money;
  readonly quotedCost: Money;
  readonly quotedMarginBp: bigint | null;
  readonly invoiced: Money;
  readonly actualCost: Money;
  readonly actualMarginBp: bigint | null;
  readonly quotedMinutes: number;
  readonly actualMinutes: number;
};
```

`quotedMarginBp`/`actualMarginBp` use `marginBp(cost, sell)` when sell > 0, else null.

- [ ] **Step 1: Write the failing test.**

```ts
// packages/pricing/src/reports.test.ts
import { Money } from '@openglazier/core/units';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  costSplit,
  daysBetween,
  labourCost,
  lowerMedian,
  pnlGroup,
  ratioBp,
  weekStart,
} from './reports.js';

const $ = (c: number) => Money.cents(c);
const rate = $(8500); // SYNTHETIC $85.00/h

describe('report maths', () => {
  it('labour: 375 min = $531.25, 70 min = $99.17 (9916.67 half-up), 0 = 0', () => {
    expect(
      [labourCost(375, rate), labourCost(70, rate), labourCost(0, rate)].map((m) => m.cents),
    ).toEqual([53125n, 9917n, 0n]);
  });

  it('splits a costing: processing counts as glass, labour qty is minutes', () => {
    const s = costSplit({
      lines: [
        { kind: 'glass', key: 'clear|3048', qty: 1, unit: 'sqft', cost: $(50000) },
        { kind: 'process', key: 'edge:flat-polish', qty: 1, unit: 'linft', cost: $(13000) },
        { kind: 'hardware', key: 'HINGE', qty: 2, unit: 'each', cost: $(30000) },
        { kind: 'labour', key: 'labour', qty: 120, unit: 'hour', cost: $(17000) },
      ],
    });
    expect([s.glass.cents, s.hardware.cents, s.labour.cents, s.labourMinutes]).toEqual([
      63000n,
      30000n,
      17000n,
      120,
    ]);
  });

  it('rates are half-up and null on an empty denominator', () => {
    expect([ratioBp(2, 3), ratioBp(1, 3), ratioBp(3, 5), ratioBp(0, 0)]).toEqual([
      6667n,
      3333n,
      6000n,
      null,
    ]);
  });

  it('lower median and calendar days', () => {
    expect([
      lowerMedian([11, 1, 2, 2, 1]),
      lowerMedian([2, 8, 2]),
      lowerMedian([35, 1, 12, 4]),
      lowerMedian([]),
    ]).toEqual([2, 2, 4, null]);
    expect([
      daysBetween('2025-01-29', '2025-03-05'),
      daysBetween('2025-01-20', '2025-01-31'),
    ]).toEqual([35, 11]);
    expect([weekStart('2025-03-31'), weekStart('2025-04-10'), weekStart('2025-04-06')]).toEqual([
      '2025-03-31',
      '2025-04-07',
      '2025-03-31',
    ]);
  });

  it('groups: the margin is over the rows that have one (2998.5 bp → 2999)', () => {
    const row = (sell: number, cost: number, inv: number, act: number, hasActual: boolean) => ({
      quotedSell: $(sell),
      quotedCost: $(cost),
      invoiced: $(inv),
      actualCost: $(act),
      hasActual,
      quotedMinutes: 0,
      actualMinutes: 0,
    });
    const g = pnlGroup([
      row(200000, 110000, 200000, 148125, true),
      row(85000, 52000, 80000, 47917, true),
      row(300000, 180000, 150000, 0, false),
    ]);
    expect([
      g.jobs,
      g.marginJobs,
      g.invoiced.cents,
      g.actualCost.cents,
      g.actualMarginBp,
      g.quotedMarginBp,
    ]).toEqual([3, 2, 430000n, 196042n, 2999n, 4154n]);
    expect(pnlGroup([row(0, 0, 0, 0, false)]).quotedMarginBp).toBeNull();
  });

  it('weekStart is a Monday within 6 days (property)', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2000-01-01'), max: new Date('2099-12-31'), noInvalidDate: true }),
        (d) => {
          const day = d.toISOString().slice(0, 10);
          const w = weekStart(day);
          expect(new Date(`${w}T00:00:00Z`).getUTCDay()).toBe(1);
          expect(daysBetween(w, day)).toBeGreaterThanOrEqual(0);
          expect(daysBetween(w, day)).toBeLessThan(7);
        },
      ),
    );
  });
});
```

- [ ] **Step 2: Run it and see it fail.** `pnpm --filter @openglazier/pricing exec vitest run src/reports.test.ts` → FAIL.
- [ ] **Step 3: Implement** (dates through `Date.UTC` on the parsed parts, never local time; `ratioBp` via `Money.cents(n).mulFrac(10_000n, BigInt(d)).cents` so it shares the one rounding rule).
- [ ] **Step 4: Run it and see it pass** (6 tests); `pnpm --filter @openglazier/pricing test -- --coverage` stays ≥ 90%.
- [ ] **Step 5: Gate, commit, push.** `feat(pricing): report maths (Task 5)`.

---

## Lane B: api jobs + quotes

### Task 6: Freeze the cost split; count reschedules; the routes file

**Files:**

- Modify: `apps/api/src/modules/sales/application/quotes.ts` (`designLine`: `designSummary` gains `...costSplitJson(costing)`), `apps/api/src/modules/scheduling/visits.ts` (`update`: `rescheduleCount: { increment: 1 }` in the `data` when `startsAt` changed), `apps/api/src/modules/reporting/routes.ts` (deps object grows: `reports: ReportServices`), `apps/api/src/app.ts`
- Test: `apps/api/src/modules/reporting/freeze.test.ts`

`costSplitJson(c)` = `{ costByKind: { glass, hardware, labour } as cents strings, labourMinutes }` from `costSplit` (Task 5), written beside the existing `panels`.

- [ ] **Step 1: Write the failing test.**

```ts
// apps/api/src/modules/reporting/freeze.test.ts
import type { Visit } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { acceptQuote, SHOWER_BODY, seedJob } from '../procurement/procurement.test-support.js';
import { ownerClient } from '../sales/sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t, { timezone: 'America/Regina' }));
  await seedSampleCatalog(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('frozen for reports', () => {
  it('a priced design line keeps its glass/hardware/labour split and minutes; the split never exceeds the cost', async () => {
    const { job, items } = await seedJob(api, db.prisma, [SHOWER_BODY]);
    await acceptQuote(
      api,
      db.prisma,
      job.id,
      items.map((i) => i.id),
    );
    const [r] = await db.prisma.$queryRaw<Record<string, bigint | number | string>[]>`
      SELECT quoted_cost_cents, quoted_glass_cents, quoted_hardware_cents, quoted_labour_cents, quoted_minutes, job_type
      FROM v_report_jobs WHERE job_id = ${job.id}::uuid`;
    expect(r?.job_type).toBe('shower');
    const design = await api.get<{ result: { labour: { minutes: number }[] } }>(
      `/api/designs/${String(items[0]?.designId)}`,
    );
    expect(r?.quoted_minutes).toBe(design.result.labour.reduce((s, l) => s + l.minutes, 0));
    expect(BigInt(r?.quoted_glass_cents ?? 0)).toBeGreaterThan(0n);
    const parts =
      BigInt(r?.quoted_glass_cents ?? 0) +
      BigInt(r?.quoted_hardware_cents ?? 0) +
      BigInt(r?.quoted_labour_cents ?? 0);
    expect(parts).toBeGreaterThan(0n);
    expect(parts <= BigInt(r?.quoted_cost_cents ?? 0)).toBe(true);
  });

  it('a job with two kinds of items is mixed', async () => {
    const { job } = await seedJob(api, db.prisma, [SHOWER_BODY, null]);
    const [r] = await db.prisma.$queryRaw<
      { job_type: string }[]
    >`SELECT job_type FROM v_job_facts WHERE job_id = ${job.id}::uuid`;
    expect(r?.job_type).toBe('mixed');
  });

  it('moving a visit start counts one reschedule; editing notes or the end counts none', async () => {
    // Book a visit through the existing scheduling test helper (as visits.test.ts does), then:
    // PUT the same times with new notes → 0; PUT a later end → 0; PUT a new start → 1; again → 2.
    // expect((await db.prisma.visit.findUniqueOrThrow({ where: { id } })).rescheduleCount).toBe(2);
  });
});
```

(Fill the third test with the booking helper `visits.test.ts` uses on main; it must assert `0, 0, 1, 2`.)

- [ ] **Step 2: Run it and see it fail** (no `costByKind`, `rescheduleCount` stays 0).
- [ ] **Step 3: Implement** the two one-place changes. In `routes.ts` add the reports routes as each later task lands; this task only widens the deps type and registers nothing new.
- [ ] **Step 4: Run it and see it pass** (3 tests); the existing quote and visit tests still pass unchanged.
- [ ] **Step 5: Gate, commit, push.** `feat(sales,scheduling): freeze the quoted cost split, count reschedules (Task 6)`.

### Task 7: `GET /reports/jobs` (P1, Q16 quoted vs actual, P8 status dates)

**Files:**

- Create: `apps/api/src/modules/reporting/jobs.ts`, `apps/api/src/modules/reporting/reports.test.ts` (shared by Tasks 7–10: one `describe` per report)
- Modify: `apps/api/src/modules/reporting/routes.ts`, `apps/api/src/app.ts`, `apps/api/src/contract.test.ts`

**Interface:**

```ts
export function createJobReport(deps: { prisma: PrismaClient; clock: () => Date }): {
  get(q: JobReportQuery): Promise<JobReport>;
};
```

Steps of `get`: `periodOf`; read `v_report_jobs` joined to `v_job_progress` for the `dateBy` milestone (`accepted_at`, `installed_at`, `invoiced_at`, `paid_at`) with `milestone >= start AND milestone < end`; per row: `on = zonedParts(milestone, tz).date`, `status = jobStatus(progress)`, quoted `other = quoted_cost − glass − hardware − labour`, actual labour `labourCost(labour_minutes, rate)`, actual `other = actual_other_cents`, `total` = Σ, `quoted.marginBp = marginBp(cost, sell)`, `actual.marginBp` only when `received_any || labour_minutes > 0` (costing's rule) and invoiced > 0; groups through `pnlGroup` keyed by `job_type`, `customer_id` (label: customer name), `source` (labels `Phone`, `Walk-in`, `Email`, `Web form`, `None recorded`), sorted by label; jobs sorted by number. Jobs with no accepted quote have no `accepted_at` and so only appear under the other `dateBy`s, with quoted values 0.

- [ ] **Step 1: Write the failing test.**

```ts
// apps/api/src/modules/reporting/reports.test.ts
import {
  REPORT_FIXTURE_PERIOD as P,
  SYNTHETIC_REPORTS as X,
  type JobReport,
} from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { ownerClient } from '../sales/sales.test-support.js';
import { seedReportFixture } from './fixture.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
const NOW = new Date('2025-03-31T18:00:00.000Z'); // local 12:00 in Regina
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  api = ownerClient(t, await completeSetup(t, { timezone: 'America/Regina' }));
  await seedReportFixture(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const period = `from=${P.from}&to=${P.to}`;

describe('GET /reports/jobs', () => {
  it('gives the known numbers (exit criterion)', async () => {
    expect(await api.get<JobReport>(`/api/reports/jobs?${period}`)).toEqual(X.jobs);
  });

  it('status dates: installed and paid give J1 and J2, invoiced all three', async () => {
    const numbers = async (dateBy: string) =>
      (await api.get<JobReport>(`/api/reports/jobs?${period}&dateBy=${dateBy}`)).jobs.map(
        (j) => j.number,
      );
    expect(await numbers('installed')).toEqual(['SYN-J1', 'SYN-J2']);
    expect(await numbers('paid')).toEqual(['SYN-J1', 'SYN-J2']);
    expect(await numbers('invoiced')).toEqual(['SYN-J1', 'SYN-J2', 'SYN-J3']);
  });

  it('an acceptance at 23:30 local belongs to that local day (Review Focus 1)', async () => {
    const r = await api.get<JobReport>('/api/reports/jobs?from=2025-01-01&to=2025-01-10');
    expect(r.jobs.map((j) => [j.number, j.on])).toEqual([['SYN-J1', '2025-01-10']]);
  });

  it('400 on a reversed period', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/reports/jobs?from=2025-03-31&to=2025-01-01',
      ...api.auth,
    });
    expect([
      res.statusCode,
      res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path),
    ]).toEqual([400, ['to']]);
  });
});
```

(Use `ownerClient`'s real auth/inject helpers as `dashboard.test.ts` does; `api.auth` stands for them.)

- [ ] **Step 2: Run it and see it fail** (`404` route).
- [ ] **Step 3: Implement** `jobs.ts`, register `r.get('/api/reports/jobs', { schema: { querystring: JobReportQuerySchema } }, …)`, wire it in `app.ts` beside the dashboard, and add to `contract.test.ts` a `describe('reporting contract v1.1 (jobs, quotes)')` that loads the fixture, parses `GET /api/reports/jobs` with `JobReportSchema` and checks one `400`.
- [ ] **Step 4: Run it and see it pass** (4 tests + contract).
- [ ] **Step 5: Gate, commit, push.** `feat(reporting): job profit report (Task 7)`.

### Task 8: `GET /reports/quotes` (Q16 win/loss and turnaround, P4 pipeline and seasonality)

**Files:**

- Create: `apps/api/src/modules/reporting/quotes.ts`
- Modify: `routes.ts`, `app.ts`, `reports.test.ts` (+ `describe`), `contract.test.ts` (same `describe` as Task 7)

Rules (Decisions): rows = `v_report_quotes` with `sent_at` in the period, sorted by `sent_at`, `number`; status buckets `ACCEPTED` → won, `LOST` → lost, `EXPIRED` → expired, `CANCELLED` → cancelled, `SENT`/`VIEWED` → open; `sentOn`/`acceptedOn` via `zonedParts`; `enquiryToSentDays` only when `first_for_job`; `winRateBp = ratioBp(won, won + lost + expired)`; medians by `lowerMedian`. **Months:** one entry per month from `from` to `to` (inclusive, even when empty); quotes sent and won from the rows' local dates (won = any acceptance in the month, read from `v_report_quotes.accepted_at` in the period); invoiced = Σ `v_billing_documents.subtotal_cents` by `issued_on` month; received and surcharges = Σ `v_billing_payments.amount_cents` / `surcharge_cents` by `on` month (refund rows are already negative). **Forecast** as of `to`: backlog = Σ over `v_report_jobs` with `accepted_at < end` and `closed_at` null of max(0, `quoted_sell_cents − billed_subtotal_cents`); open pipeline = Σ `value_cents` of rows with status `SENT`/`VIEWED`, `sent_at < end` and `expires_at` null or `≥ end`; weighted = open × `winRateBp` (`mulBp`; 0 when the rate is null).

- [ ] **Step 1: Write the failing test** (append to `reports.test.ts`).

```ts
describe('GET /reports/quotes', () => {
  it('gives the known numbers (exit criterion)', async () => {
    expect(await api.get(`/api/reports/quotes?${period}`)).toEqual(X.quotes);
  });

  it('a quote sent at 23:30 local on Jan 31 is January’s, 11 days after its enquiry (Review Focus 1)', async () => {
    const r = await api.get<QuoteReport>(`/api/reports/quotes?${period}`);
    expect(r.quotes.find((q) => q.number === 'SYN-Q4')).toMatchObject({
      sentOn: '2025-01-31',
      enquiryToSentDays: 11,
    });
    expect(r.months[0]).toMatchObject({ month: '2025-01', quotesSent: 2 });
  });

  it('a one-month period has one month and the same win-rate rules', async () => {
    const r = await api.get<QuoteReport>('/api/reports/quotes?from=2025-02-01&to=2025-02-28');
    expect(r.months.map((m) => m.month)).toEqual(['2025-02']);
    expect([r.summary.sent, r.summary.won, r.summary.expired, r.summary.winRateBp]).toEqual([
      2,
      1,
      1,
      '5000',
    ]);
  });
});
```

- [ ] **Step 2: Run it and see it fail.**
- [ ] **Step 3: Implement**, register `GET /api/reports/quotes` (`ReportPeriodSchema`), contract check.
- [ ] **Step 4: Run it and see it pass** (3 tests).
- [ ] **Step 5: Gate, commit, push.** `feat(reporting): quotes, pipeline and seasonality (Task 8)`.

---

## Lane C: api money + operations

### Task 9: `GET /reports/cash-flow` (P5) and `GET /reports/customers` (P2)

**Files:**

- Create: `apps/api/src/modules/reporting/cash-flow.ts`, `apps/api/src/modules/reporting/customers.ts`
- Modify: `routes.ts`, `app.ts`, `reports.test.ts` (+ 2 `describe`s), `contract.test.ts` (`describe('reporting contract v1.1 (cash flow, customers, suppliers, visits)')`)

**No new view:** both read `v_billing_documents`, `v_billing_payments` and `v_invoice_balance` (Phase 9), plus `v_report_jobs`, `work_orders` and `customers`.

Cash flow: `asOf` default `companyToday`; for each issued non-credit document with `issued_on ≤ asOf`: balance = total − Σ its payments with `on ≤ asOf` (refunds negative, surcharges excluded) − Σ its credit notes' |total| with `issued_on ≤ asOf` (credit notes map to it by `credited_number`); balance > 0 → an `invoice` item on `due_on` (`overdue` when `due_on < asOf`). Accepted work: `v_report_jobs` rows with `accepted_at` before the end of `asOf` and `closed_at` null; remainder = `quoted_total_cents` − Σ the job's issued non-credit totals with `issued_on ≤ asOf` (`v_billing_documents` by `job_number`); remainder > 0 → an `accepted` item on max(asOf, earliest `scheduled_for` of its install work orders not `CANCELLED`/`COMPLETED`, + the customer's `terms_days`), or no date (unscheduled). Weeks: `weekStart(asOf)` + 7 × i for `weeks`; items after the last week → `later`. Items sorted by `expectedOn` (nulls last), then label.

Customers: every customer (lifetime); jobs and first/last job from `jobs.created_at` (local dates); invoiced jobs = jobs with an issued non-credit invoice; lifetime value = Σ `v_report_jobs.invoiced_cents`; invoiced = Σ issued totals (credit notes negative); paid = Σ `v_invoice_balance.paid_cents` (cast from numeric); balance = invoiced − paid; overdue = Σ balances of invoices with `overdue_at ≤ now` and balance > 0; paid invoices = non-credit invoices with balance ≤ 0 now, each with its last payment's `received_on`: on time when ≤ `due_on`, days = `daysBetween(issued_on, last)`. `summary` counts kinds over all customers. Sorted by name.

- [ ] **Step 1: Write the failing test.**

```ts
describe('GET /reports/cash-flow', () => {
  it('gives the known numbers as of 2025-03-31 (exit criterion)', async () => {
    expect(await api.get('/api/reports/cash-flow?asOf=2025-03-31')).toEqual(X.cashFlow);
  });
  it('asOf defaults to the company today and weeks to 13', async () => {
    expect(await api.get('/api/reports/cash-flow')).toEqual(X.cashFlow);
  });
  it('as of 2025-03-19 the refund has not happened: no overdue, J3 still owes its final 1,575.00', async () => {
    const r = await api.get<CashFlow>('/api/reports/cash-flow?asOf=2025-03-19&weeks=4');
    expect([r.overdue.cents, r.weeks.length, r.total.cents]).toEqual(['0', 4, '157500']);
  });
});

describe('GET /reports/customers', () => {
  it('gives the known rows (exit criterion)', async () => {
    const r = await api.get<CustomerReport>('/api/reports/customers');
    expect(r.customers.filter((c) => c.name.startsWith('SYNTHETIC '))).toEqual(X.customers);
  });
});
```

- [ ] **Step 2: Run it and see it fail.**
- [ ] **Step 3: Implement**, register both routes (`CashFlowQuerySchema`; customers takes no query), contract checks.
- [ ] **Step 4: Run it and see it pass** (4 tests).
- [ ] **Step 5: Gate, commit, push.** `feat(reporting): cash-flow forecast and customer report (Task 9)`.

### Task 10: `GET /reports/suppliers` (O8, P6) and `GET /reports/visits` (S10)

**Files:**

- Create: `apps/api/src/modules/reporting/suppliers.ts`, `apps/api/src/modules/reporting/visits.ts`
- Modify: `routes.ts`, `app.ts`, `reports.test.ts`, `contract.test.ts`

Suppliers: `v_report_pos` with `sent_at` in the period, grouped by supplier (every supplier with at least one PO in the period), received = `status = 'RECEIVED'`, open = the rest, overdue open = open with `expected_at < companyToday`, on time = received with `zonedParts(received_at).date ≤ expected_at` (no `expected_at` → not counted either way), lead days = `daysBetween(sent local date, received local date)`. Visits: `v_report_visits` with `starts_at` in the period, `startsOn` local, variance = logged − booked, sorted by `starts_at`, job number.

- [ ] **Step 1: Write the failing test.**

```ts
describe('GET /reports/suppliers', () => {
  it('gives the known rows; the 23:30 receipt is on time (exit criterion, Review Focus 1)', async () => {
    const r = await api.get<SupplierReport>(`/api/reports/suppliers?${period}`);
    expect(r).toEqual(X.suppliers);
  });
});

describe('GET /reports/visits', () => {
  it('gives the known numbers; the cancelled visit is absent (exit criterion)', async () => {
    expect(await api.get(`/api/reports/visits?${period}`)).toEqual(X.visits);
  });
});
```

- [ ] **Step 2: Run it and see it fail.**
- [ ] **Step 3: Implement**, register both routes, contract checks (including `covers every route`).
- [ ] **Step 4: Run it and see it pass** (2 tests).
- [ ] **Step 5: Gate, commit, push.** `feat(reporting): supplier and visit reports (Task 10)`.

#### Deviations (lanes B and C, Tasks 6–10)

- Every report equals `SYNTHETIC_REPORTS` as written: no expected value changed.
- Task 6: the split is taken from `designLine`'s one `compareVendors` costing, which already merges the glass supplier's book with the hardware books, so `costByKind.hardware` is the hardware books' price. The reschedule test lives in `scheduling/visits.test.ts` (it has the booking helpers; one test, counts `0, 0, 1, 2`), so `freeze.test.ts` has the other two. `routes.ts` gained its `reports` deps in Task 7, when the first report needed it. `reporting/fixture.ts` now imports `daysBetween` from `@openglazier/pricing` instead of its own copy.
- Task 7: the source label for `none` is `None` (as `SYNTHETIC_REPORTS` and the Task 2 deviation say), not `None recorded`. A job's row counts toward `marginJobs` exactly when its own `actual.marginBp` is set (something received or logged, and invoiced > 0). `createJobReport` and `createQuoteReport` take `{ prisma }` only (they need no clock). Report rows share `reporting/rows.ts` (`$`, `bp`, `localDate`, `ymd`, `groupBy`, `SOURCE_LABELS`).
- Task 8: a sent quote whose status went back to `DRAFT` (being revised) counts as open. The months' `won` reads quotes with status `ACCEPTED` whose acceptance falls in the period. The open pipeline is every sent or viewed quote sent before the period's end, not only those sent in the period.
- Task 9: an accepted item's quote number comes from the latest acceptance on an `ACCEPTED` quote (the same order as `v_report_jobs`); its remainder subtracts the job's issued non-credit invoices read from `invoices` by job id rather than `v_billing_documents` by job number. A customer's paid invoices count only invoices with at least one payment (one cleared by credit notes alone has no payment date to judge); one with no due date is never on time.
- Task 10: on-time rate's denominator is the received POs that have an expected date.

---

## Lane D: web

### Task 11: Data layer, MSW mock, `ExportCsvButton`, one CSV writer

**Files:**

- Create: `apps/web/src/features/reports/api.ts`, `apps/web/src/features/reports/ExportCsvButton.tsx`, `apps/web/src/features/reports/ReportTable.tsx`, `apps/web/src/features/reports/reports-csv.test.tsx`, `apps/web/src/mocks/reporting-handlers.ts`, `apps/web/src/mocks/reporting-handlers.test.ts`
- Modify: `apps/web/src/features/design/cut-list-csv.ts` (rows through `toCsv`; its local `field` goes; `downloadCsv` stays and is reused), `apps/web/src/features/design/cut-list-csv.test.ts` (expected text gains the BOM), `apps/web/src/mocks/browser.ts`, `apps/web/src/test/server.ts`

**Interfaces:**

```ts
// features/reports/api.ts: queryOptions per report, keys ['reports', name, query]
export const jobReportQuery = (q: JobReportQuery) => queryOptions({ queryKey: ['reports', 'jobs', q], queryFn: () => apiFetch(`/reports/jobs?${qs(q)}`, { schema: JobReportSchema }) });
// … quoteReportQuery, cashFlowQuery, customerReportQuery, supplierReportQuery, visitReportQuery

// features/reports/ReportTable.tsx: one column list drives both the table and the CSV
export interface ReportColumn<T> extends CsvColumn<T> { readonly numeric?: boolean }
export function ReportTable<T>(props: { columns: readonly ReportColumn<T>[]; rows: readonly T[]; caption: string }): JSX.Element;
// cells: money-like values → formatMoney, null/undefined → '—', others String(v); numeric columns right-aligned

// features/reports/ExportCsvButton.tsx
export function ExportCsvButton<T>(props: { filename: string; columns: readonly CsvColumn<T>[]; rows: readonly T[] }): JSX.Element;
// onClick: downloadCsv(toCsv(columns, rows), filename); label "Export CSV"; disabled when rows is empty
export const pct = (bp: string | null): string | null => …; // '2594' → '25.94' for CSV and table (no float)
```

The MSW handler parses each query with the same zod schema (`400` problem+json naming the path, like the other mocks), answers `SYNTHETIC_REPORTS.*` when the period is `REPORT_FIXTURE_PERIOD` (cash flow: `asOf=2025-03-31` or absent), and an empty but valid report otherwise (zero sums, `months` empty, 13 zero weeks from `weekStart(asOf)`). Header comment: `Mock-only: answers the SYNTHETIC fixture for its period and empty reports for any other.`

- [ ] **Step 1: Write the failing tests:** `reporting-handlers.test.ts` (jobs for the fixture period equals `SYNTHETIC_REPORTS.jobs`; a reversed period is `400 to`; another period has `jobs: []`), `reports-csv.test.tsx` (clicking Export CSV with a row whose text is `=1+2` hands `downloadCsv` (mocked) a string containing `"'=1+2"` and starting with `\uFEFF`; the button is disabled with no rows), and the changed `cut-list-csv.test.ts` expectation.
- [ ] **Step 2: Run them and see them fail.** `pnpm --filter @openglazier/web exec vitest run src/mocks/reporting-handlers.test.ts src/features/reports src/features/design/cut-list-csv.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass.**
- [ ] **Step 5: Gate, commit, push.** `feat(web): report queries, MSW mock, CSV export button (Task 11)`.

### Task 12: The Reports page

**Files:**

- Create: `apps/web/src/features/reports/ReportsPage.tsx`, `apps/web/src/features/reports/tabs.tsx` (six tab bodies and their column lists), `apps/web/src/features/reports/reports.test.tsx`, `apps/web/e2e/reports.spec.ts`
- Modify: `apps/web/src/router.tsx` (`/reports` with `validateSearch`: `tab ∈ jobs | quotes | cash-flow | customers | suppliers | visits` (default `jobs`), `from`, `to` (default: the first day of the month 11 months back → today), `dateBy`, `asOf`), `apps/web/src/Shell.tsx` (a `Reports` nav link after Invoices), `apps/web/src/routes/coming-soon.tsx` (drop `reports`)

Layout: title "Reports"; a filter row (From and To `type="date"` inputs, presets "This month", "Last quarter", "Year to date", "Last 12 months"; on the Jobs tab a "Dates by" select: Accepted / Installed / Invoiced / Paid; on Cash flow an "As of" date instead of the period; on Customers no period: the row says "Lifetime"); Mantine `Tabs` (lazy page, like the other feature pages). Each tab shows its summary table(s) with an Export CSV button each (`jobs-<from>-<to>.csv`, `jobs-by-type-…`, `quotes-…`, `quote-months-…`, `cash-flow-<asOf>.csv`, `customers.csv`, `suppliers-…`, `visits-…`). Jobs: the job table (number, customer, type, source, status, on, quoted sell, quoted cost, est. margin %, invoiced, glass, hardware, labour, other, actual cost, actual margin %, quoted min, actual min), then By type / By customer / By source / Totals. Quotes: summary strip (sent, won, lost, expired, open, win rate, medians), the quote rows, by type, by source, months, forecast (backlog + weighted pipeline = total). Cash flow: Overdue, the weeks, Later, Unscheduled, Total, then the items. Customers, Suppliers, Visits: their tables. A rate of `null` shows "—". Job numbers link to `/jobs/$id`. No charts. Every table has a `caption` (accessible name) so specs can find it.

- [ ] **Step 1: Write the failing tests.** `reports.test.tsx` (mock server): visiting `/reports?from=2025-01-01&to=2025-03-31` shows SYN-J1's actual margin `25.94%` and the totals' invoiced `$4,300.00`; switching to Quotes shows the forecast total `$2,220.00`; Cash flow with `asOf=2025-03-31` shows Overdue `$200.00` and the week of 2025-04-07 `$1,575.00`; a reversed period shows the api's message under To. `e2e/reports.spec.ts` (mock, desktop + phone): same numbers per tab, then Export CSV on Quotes → the download's text has the header row and the cell `"'=HYPERLINK(""https://example.com"",""Price"")"`; screenshots `reports-jobs`, `reports-cash-flow` (MOCK).
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** The phone layout scrolls tables horizontally inside their own `Table.ScrollContainer` (the page itself never scrolls sideways at 390 px).
- [ ] **Step 4: Run them and see them pass:** `pnpm --filter @openglazier/web exec vitest run src/features/reports` and `pnpm --filter web e2e:docker e2e/reports.spec.ts`.
- [ ] **Step 5: Gate, commit, push.** `feat(web): reports page (Task 12)`.

### Task 13: CSV export on every list page

**Files:**

- Modify: `features/crm/CustomersPage.tsx`, `features/crm/LeadsPage.tsx`, `features/jobs/JobsPage.tsx`, `features/quotes/QuotesPage.tsx`, `features/billing/InvoicesPage.tsx` (invoices and the aging strip), `features/procurement/PurchaseOrdersPage.tsx`, `features/design/DesignsPage.tsx`, `features/jobs/DiarySearchPage.tsx`, `features/catalog/PriceBooksPage.tsx` and `features/catalog/RowsTable.tsx` (book lines)
- Test: `apps/web/src/features/reports/list-exports.test.tsx`

Each page gets one `ExportCsvButton` beside its filters, with a column list mirroring the visible columns but raw values (money as `{ cents }`, dates ISO, statuses as their codes), over exactly the rows the page shows after its filters. File names: `customers.csv`, `leads.csv`, `jobs.csv`, `quotes.csv`, `invoices.csv`, `aging-<asOf>.csv`, `purchase-orders.csv`, `designs.csv`, `diary-search.csv`, `price-books.csv`, `price-book-<supplier>-v<version>.csv`. The customers list notes "Shows up to 50; the Customers report exports all." under its button (the api caps the list at 50).

- [ ] **Step 1: Write the failing test** (one `it` per page, mock server): render the page, click Export CSV, assert `downloadCsv` (mocked) got the expected header row and as many data rows as table rows.
- [ ] **Step 2: Run it and see it fail.**
- [ ] **Step 3: Implement.** No page gains a new query: each reuses the data it already loaded.
- [ ] **Step 4: Run it and see it pass.**
- [ ] **Step 5: Gate, commit, push.** `feat(web): CSV export on every list (Task 13)`.

#### Deviations (lane D, Tasks 11–13)

- Task 11: `ReportTable` takes an optional `filename` and renders its own Export CSV button, and a column may carry `cell` (what the table shows) beside `value` (what the CSV gets), so links and `25.94%` show on screen while the CSV keeps raw values. Rate columns (`pctColumn`) hand the CSV `{ cents: bp }`, which `toCsv` prints as a plain decimal (`25.94`, `-0.05`), because a negative percentage as text would get the formula `'` prefix. `ExportCsvButton` takes an optional `name` (accessible name `Export CSV: <name>`) to tell several buttons on one page apart. The MSW mock answers the fixture for every `dateBy` (marked `shortcut:`), the customers report always (it has no period), and `assert-no-msw.mjs` also fails the build on `SYN-J1`, so the SYNTHETIC fixture can never reach `dist/`. The test files are `reporting-handlers.test.ts` (4) and `reports-csv.test.tsx` (3).
- Task 12: the filter row sits inside each tab (above its tables), so the tab's own query error shows under the field it names; the default period is computed from the company's today (`companyQuery` time zone), not stored in the URL; `tab` is optional in the search so a plain `/reports` link needs none. Period presets live in `features/reports/period.ts` (+ test, 2). Table cells do not wrap (the table scrolls inside its container instead). `app.test.tsx` loses the "reports is coming in phase 10" case (no section reaches the placeholder now). `e2e/shower-extras.spec.ts` expects the BOM on the cut-list CSV. `reports.test.tsx` (4), `e2e/reports.spec.ts` (2 × desktop + phone) with MOCK screenshots of all six tabs.
- Task 13: the book lines live in `PriceBooksPage.tsx` (its "Prices" table), so `RowsTable.tsx` is unchanged. `price-books.csv` exports every book (supplier, version, status, effective from, prices) and the aging export is the strip's five bucket totals. `list-exports.test.tsx` (9).

---

## Task 14: End-to-end on the real stack and the phase exit check

**Files:**

- Create: `apps/web/e2e-real/phase10.spec.ts`
- Modify: `docs/roadmap.md` (Phase 10 exit ticks), `README.md` (Reports ✅, test counts), this plan (Deviations)

- [ ] **Step 1: Write the real-stack spec.** After the earlier specs (the owner is signed in): run `node ../api/dist/cli.js seed-report-fixture` from the Playwright container (as `phase9.spec.ts` runs `sweep-reminders`), twice (the second prints "already loaded"); open `/reports?from=2025-01-01&to=2025-03-31` through Caddy and check per tab the same numbers as Task 12's mock spec (SYN-J1 `25.94%`, totals `$4,300.00`; forecast `$2,220.00`; January received `$1,050.00` and surcharges `$25.20`; cash flow as of 2025-03-31: Overdue `$200.00`, week of 2025-04-07 `$1,575.00`; the three SYNTHETIC customers' rows; the two supplier rows; visits booked 420 / logged 445); download the Quotes CSV and assert the injection cell; download the Customers list CSV from `/customers` and assert its BOM and header. The instance's time zone is the setup default (`America/Edmonton`): the numbers must match the api tests' `America/Regina` ones, which proves the fixture and reports are zone-correct (Review Focus 1). Fetch each report also with `page.request` and compare it with `SYNTHETIC_REPORTS` (customers filtered to `SYNTHETIC `).
- [ ] **Step 2: Run the whole exit check:** the gate, `pnpm --filter @openglazier/api test:pdf` (unchanged, must stay green), `pnpm --filter web e2e:docker`, `pnpm e2e:real` (both passes).
- [ ] **Step 3: Fix what the e2e finds** in the task that owns the code; record it under a Deviations heading in this plan.
- [ ] **Step 4: Tick the roadmap's Phase 10 exit criteria** with the test names, update the README (Reports ✅, CSV export ✅, test counts), run `ponytail:ponytail-audit` on `modules/reporting`, `packages/pricing/src/reports.ts` and `features/reports`, and fix its Must/Should findings.
- [ ] **Step 5: Commit, push.** `test(e2e): phase 10 on the real stack (Task 14)`.

#### Deviations (Task 14)

- The api and the mock agreed: on the real stack every report equals `SYNTHETIC_REPORTS` as written (`America/Edmonton` instance), so no expected value and no mock answer changed. The period edges were also queried directly: `jobs?from=2025-01-01&to=2025-01-10` is SYN-J1 only, SYN-Q4 is in January's quotes and not February's.
- `phase10.spec.ts` runs in its own Playwright project `reports`, after `phone`, so the fixture (an overdue SYN-INV4, opted-out customers) never shows in the earlier specs' dashboards and aging. The 390 px check sets the viewport in that project instead of adding a phone project.
- The CSV check is generic: for Jobs, Quotes, Months, Cash flow, Suppliers and Visits, the downloaded file has the table's header and row count, and every numeric cell equals the screen's once `$`, `,`, `%` are dropped, `—` is empty and the screen's minus sign `−` is `-`.
- Fixed (Task 12): the Type and Kind columns showed lowercase codes (`commercial`, `prospect`, `install`) because `title()` only lowercased the tail; it now capitalises the first letter. Jobs and Quotes rows said `None recorded` for a job without a lead while the By source rows (from the api) said `None`; both say `None` now.
- Dark mode on the Reports page (lane D had not checked it): `e2e/color-scheme.spec.ts` runs its AA contrast and light-box audit on all six tabs, dark and light, desktop and phone. It passed with no change.
- Audit (Step 4): the forecast's backlog and pipeline read today's billing and quote statuses cut at the period's end, so a past period's forecast moves once its jobs are invoiced or its quotes settle. Exact for a period ending today (the page's default); marked `shortcut:` in `reporting/quotes.ts` rather than adding as-of subqueries.

## Phase exit

- A seeded dataset gives the known numbers in every view: `reporting/reports.test.ts` (each report `toEqual(SYNTHETIC_REPORTS.*)` on Testcontainers Postgres in `America/Regina`), `e2e-real/phase10.spec.ts` (the same answers through Caddy on an `America/Edmonton` instance), `phase10.test.ts` (the hand totals add up).
- Every report and list exports to CSV: `reports-csv.test.tsx`, `list-exports.test.tsx`, `e2e/reports.spec.ts`, and the injection cell on the real stack.
- Gate green (gate, `test:pdf`, `e2e:docker`, `e2e:real`).

## Open questions for the owner (none block the build)

Each has the safe default the plan builds; changing one later touches one report.

1. **Profit basis.** Job profit counts what was invoiced (before GST, minus credit notes), not what was collected. Default: invoiced. Collected cash shows in the monthly "received" column and the cash-flow forecast.
2. **Card surcharges.** Left out of job revenue and customer "paid", shown as their own monthly cash column. Default: left out.
3. **Labour cost.** Logged minutes at today's single labour rate ([$85.00/h]). Default: one rate for everyone (the job-costing panel's existing rule).
4. **Expired quotes.** Counted as lost in the win rate. Default: yes.
5. **Cash going out.** The forecast shows money coming in only. Should it also subtract open purchase orders by their expected date (plus supplier terms)? Default: no.
6. **Week start.** Weeks start on Monday. Default: Monday.
7. **Job type.** Taken from the designer (shower, flat glass, entrance, railing) or the item category; a job with several kinds is "Mixed". Default: as described.
8. **Lead source.** Jobs created without a lead show "None recorded". Should a job get its own source field? Default: no new field.
9. **CSV for Excel.** Files carry a byte-order mark so accents open correctly, and any text starting with `=`, `+`, `-` or `@` gets a leading apostrophe so it cannot run as a formula. That includes phone numbers such as `+1 555 0100`. Default: as described.
10. **Charts.** Reports are tables only. Default: tables; add charts if wanted after a month of use.
11. **Customer list export.** The customers page shows (and exports) up to 50 matches; the Customers report exports everyone. Default: as described.
