# Phase 6: Job Statuses, Tasks, Dashboard, Procurement and the Entrance Designer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** from an accepted quote to glass on order and received, with the job's status derived automatically, a task list, a one-page dashboard, and a third designer for frameless entrances, storefronts and glass partitions with interactive 3D.

**Architecture:** Two halves that share nothing but contracts.

- **Workflow and procurement.** A new full-layer `procurement` context (`apps/api/src/modules/procurement/{domain,application,infrastructure,interface}`) owns purchase orders, lines, receipts and reworks. `sales` gains custom statuses, tasks and work orders. A new CRUD `reporting` context serves the dashboard. The job's automatic status is never stored: a SQL view `v_job_progress` returns one timestamp per milestone, and a pure `jobStatus(progress)` in `packages/contracts` picks the first matching one, so the api and the MSW mock derive the same status. PO and WO PDFs are new templates in `packages/documents`, printed by the existing `PdfRenderer`; their drawings come from the existing `svg.draw`/`dxf.write` CpuPool tasks plus one new `svg.views` task. PO email is a `mailto:` link, as quotes are in Phase 5.
- **Entrance designer.** An `entrance` design module in `packages/core/src/design-modules/entrance/`, built like flat-glass: pure stages, integers only, `toTicks` for every computed length, pinned template hashes, and SKUs and ratings from SYNTHETIC rules (no catalogue lookup). Patch fittings are ordinary geometry (a corner `notch` + a `hole`), so drawings, DXF, 3D and `toPricingInput` need no new path. The web page follows `ShowerDesignerPage`.

**Tech Stack:** TypeScript strict, zod 4, Fastify 5, Prisma 6 + Postgres 16 (one view), Piscina, `puppeteer-core` (existing pool), React 19 + Mantine + TanStack Router/Query, MSW, three.js (existing viewer), Vitest + fast-check, Playwright. **No new dependencies.**

**Spec:** [`../spec.md`](../spec.md) §1.1 rows D7, D17 (entrance 3D); §1.3 rows J2, J3, J4 (WO/PO), J5, J6, J7; §1.7 rows O1–O7; §1.9 row P8 (cards); §2.3 (`sales`, `procurement`, `reporting`); §2.4 (state machines for PO, task; optimistic `version`); §2.6 (design engine); §3 (sales, procurement tables; `v_job_progress`); §5; §6 item 9 (audit). Roadmap: [Phase 6](../roadmap.md#phase-6-job-statuses-tasks-dashboard-procurement-entrance-designer). ADRs 001, 004, 005, 011, 012.

**Base:** `origin/main` at `0f925aa` or later. Check before starting a lane:

- On main: `transition()` and `IllegalTransitionError` (`shared/domain/state-machine.ts`), `QUOTE_FLOW`, `next(tx, 'JOB' | 'QUOTE' | 'PO' | 'INVOICE')` (the `PO-` row is seeded since `0001_account`), `audit(tx, …)`, `addEntry(tx, …)` (`modules/diary/index.ts`), `companyBranding` (`modules/sales/application/links.ts`), `PdfRenderer` + the Chromium pool, `quoteHtml`/`layout`/`esc` (`packages/documents`), `toPricingInput`/`mergeBooks`/`priceDesign` (`packages/pricing`), `writeDxf`, `drawPanelSvg`, `drawPlanSvg`, `drawElevationSvg`, `buildScene`, `setDoorSwing` (`packages/render`), CpuPool tasks `design.solve`, `svg.draw`, `dxf.write`, `dxf.import`, `buildDbTestApp` + `completeSetup` + `createRecordingJobQueue` (`apps/api/src/test-app.ts`), `instance_settings.dashboard jsonb` (exists, unused).
- **Not on main yet** (Phase 5 leftovers): 05b Tasks 11–12 (flat-glass web pages, `mocks/flat-glass-handlers.ts`) and 05a Task 18 (`e2e-real/phase5.spec.ts` turned on). Lane D and Task 20 rebase onto them when they merge; nothing here depends on their code.

## Global Constraints

- Single user (spec §0.2): no assignees, roles or approvals. Every task, WO and PO is the owner's.
- Lengths are integer ticks of 1/8128" (`TICKS_PER_INCH = 8128`, `TICKS_PER_MM = 320`). A computed length enters a design result only through `toTicks(v, 'down' | 'up' | 'nearest')`: glass rounds `down`, clearances `up`. Cut sizes print with `formatCut` (down).
- `resultHash` must be equal in every JS engine. Entrance solve code uses only `+ − × ÷` and `Math.sqrt`/`Math.floor`/`Math.min`/`Math.max` (no `Math.sin/cos/tan/atan/atan2/hypot/pow/exp/log`). Results hold integers only, except scene `transform` entries (inches; rotations are exact 0/±1).
- Money is `Money` (integer cents, CAD), half-up on the magnitude; JSON `{ "cents": "<string>" }`. No `number` arithmetic on money (lint rule).
- Every editable aggregate carries `version`; a stale write is `409 CONFLICT`. Every PO write (header, line, self-check, send, acknowledge, receive, cancel) sends the PO's `version`; every WO write the WO's.
- A **sent PO is locked**: lines, supplier and job never change (`409 PO_LOCKED`); only `expectedAt`, acknowledgement, received quantities and actual costs move after sending.
- A PO **cannot be sent** unless its self-check is complete **and** no line's design has an approximate measure, an error diagnostic or a changed `resultHash`. The server checks the designs itself; the checkbox is not trusted (exit criterion).
- Design diagnostics, never exceptions, for user input (§5). Everything else throws the typed `AppError`s from `shared/errors.ts`.
- Audit (G4, money and documents only): `po.send`, `po.cancel`, `po.receive`, `wo.issue`, `wo.complete`. Everything else that the owner should see later is a diary entry.
- Contract first: Task 1 writes every new contract doc + zod before any route. `contract.test.ts` hits every route; MSW mocks refuse what the api refuses.
- Migration: **`0007_jobs_procurement`** (one migration, written in Task 2). Phase 7 takes `0008_*`.
- Every SYNTHETIC value is labelled `SYNTHETIC` with a `TODO(real-data)`. Hardware numbers below come from public manufacturer documents (cited in [Entrance hardware research](#entrance-hardware-research-cited)); none is owner-confirmed.
- The repo is public: docs, fixtures and tests name no person, host or address; use `example.com`.
- Gate after every task: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck` (and `pnpm -w build` before reporting). 90% coverage on `packages/core` and `packages/pricing`.
- Integrator-owned files touched (smallest edit, call out in the report): `apps/api/prisma/schema.prisma` (contiguous blocks), `apps/api/src/app.ts` (route registration), `apps/api/src/contract.test.ts` (one `describe` per area, before `covers every route`), `apps/api/src/shared/audit.ts` (5 actions), `apps/api/src/modules/account/numbering.ts` (`'WO'`), `apps/web/src/router.tsx`, `apps/web/src/Shell.tsx` (nav), `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts` (handler lists), `docs/roadmap.md`.

## Review Focus

1. **The self-check is ticked, then a line is edited.** Expected: any line or header change on a draft clears `self_check`, so send answers `422 PO_SELF_CHECK_INCOMPLETE` until the owner ticks it again. Test in Task 9.
2. **A PO line comes from a design measured "approximate", or the design was edited after the line was added.** Expected: send answers `422 PO_APPROXIMATE_MEASURE` (listing the lines) or `422 PO_LINE_STALE`; nothing is sent, audited or written to the diary. "Refresh line" re-pins the current panel. Test in Task 10.
3. **Receiving is replayed or races** (double-click, two tabs). Expected: `receive` takes absolute received quantities, so a replay is a no-op; `received_qty > qty` is `422 OVER_RECEIVED` and a DB `CHECK`; the last line received flips the job to `AWAITING_INSTALL` exactly once (one diary entry). Test in Task 10.
4. **A job whose only PO is cancelled, or whose rework PO is still a draft.** Expected: drafts and cancelled POs are invisible to `v_job_progress`, so the status falls back (`MEASURED`/`ACCEPTED`) or stays `AWAITING_INSTALL`. Test in Task 2.
5. **A task cycle** (A depends on B, B on A) or completing a task whose dependency is open. Expected: `422 TASK_CYCLE` / `409 TASK_BLOCKED`; nothing changes. Test in Task 6.
6. **A heavy pivot door:** a 3/4" × 42" × 95 9/16" door weighs 123.3 kg. Expected: `DOOR_TOO_HEAVY` against the **lower** of the patch-fitting and floor-spring ratings (88 kg), not the floor spring's 300 kg. Test in Task 18.
7. **A door wider than the opening, a 0" sidelite remainder, or an opening of 96" + 1 tick split into 2 sidelites.** Expected: `OPENING_TOO_NARROW` with no negative panel; `PANEL_TOO_SMALL`; and 241 808 ticks each (never oversize, 1 tick left). Test in Task 16.

---

## Entrance hardware research (cited)

What the module models, and where its SYNTHETIC defaults come from. Every value is a rule param the owner can edit; `TODO(real-data)`: the owner's hardware line (likely manufacturer or dormakaba) and fabricator templates replace them.

- **Patch fittings need glass prep: a corner notch plus a hole.** manufacturer's adjustable top door patch fitting: "Notch and drill glass door … One 3/4" (19 mm) Diameter Hole and Corner Notch", pivot 2 5/8" (67 mm) from the glass edge, for 3/8" or 1/2" tempered, **max door 42" wide × 102" high, 194 lb (88 kg)**, "If the door exceeds any of these limitations, full door rails should be used", not for laminated glass. Source: [manufacturer PH20C installation](manufacturer-data). dormakaba Universal patch fittings need "a quick and easy cut-out with additional holes" ([DORMA patch fittings brochure](https://www.dashdoor.com/wp-content/uploads/2012/09/PatchFittings_1-10_Lo.pdf)); PT10 bottom / PT20 top patches are 51 × 164 mm, pivot point 55 or 65 mm, **max door 110 kg and 1100 mm wide** ([dormakaba PT10/PT20 data, Access Hardware](https://www.accesshardware.com.au/productattachment/file/download/id/MC43NzE0MDUwMCAxNzI5MTQwNjg0/)). The opening angle is limited by glass thickness and pivot point (147° at 1/2" and 65 mm, 141° at 3/4"), so a door stop is required ([MUNDUS PT10/20/22 instructions](https://my.dormakaba.com/medias/942001-MUNDUS-PT10-20-22-1017.pdf)). manufacturer publishes the dormakaba PT10/20/22/30/34 and PT40 "glass fabrication detail templates" and a patch-lock template ([manufacturer technical reference](manufacturer-data)).
  - Modelled as: each patch = a corner `notch` (SYNTHETIC 1 1/2" × 1", r 3/16") + one 3/4" `hole` (manufacturer) at SYNTHETIC (3 1/2", 2") from the corner. They price as `notch:patch` and `hole:upto-1in` through the existing `toPricingInput` keys. The real notch shapes come from the owner's templates.
- **Floor springs carry far more than the patches.** dormakaba BTS 80: "door weights up to 300 kg and max. 1,400 mm door width", EN 3–6 ([dormakaba BTS 80 V](https://www.dormakaba.com/tw-en/offering/products/door-hardware/door-closers/bts-80-v--dk_139102)); BTS 84 up to 100 kg ([HSW EASY Safe technical data](https://my.dormakaba.com/medias/TB-054440-HSW-low-GB-2101.pdf)). **The door's rating is the lower of its patches and its floor spring or pivot** (Review Focus 6).
- **Gaps.** Floor clearance with a floor closer spindle = collar height + 3/16" (5 mm), e.g. 1/8" collar → 5/16" ([manufacturer floor-closer spindle](manufacturer-data)). dormakaba's glass-door frame system: 3.5 ± 0.5 mm door-to-frame each side, 7 ± 1 mm to the finished floor ([UNIQUIN door frame instructions](https://www.dorma-glas.com/fileadmin/user_upload/produkte/glastrennwaende/uniquin/montage_bedienung/059545_210412_UNIQUIN-Zargensystem_moun-instr_EN.pdf)). manufacturer's standard glass-to-wall gap is 1/8" (3 mm) ([manufacturer shower door catalogue formulas](manufacturer-data)). SYNTHETIC defaults: wall 1/8", glass joint 1/8", door edge 1/8", floor 5/16", door head 1/8".
- **Sliding partition doors (top-hung).** dormakaba MUTO, wall-mounted single panel: glass width A = clear width + 60 mm, track B = 2 × A, glass height GH = clear height − 49 mm, 8–13.5 mm glass, max 1300 mm wide (2000 mm on other variants), 60–80 kg by model ([dormakaba sliding door fittings](https://www.dorma-glas.com/fileadmin/user_upload/produkte/schiebetuerbeschlaege/generell/TB_054436_SlidingDoorFittings_2024_EN_2404.pdf)). SYNTHETIC defaults: 30 mm overlap each side (9600 ticks), height − 49 mm (15 680 ticks), max 1300 mm, 80 kg.
- **Fixed lites, transoms, partitions.** U-channel for 3/8"–1/2" tempered in 1", 1 1/2" and 2" heights, sidelite rails, and patch hardware for "frameless storefront appearance" ([manufacturer architectural hardware for glass entrances, Sweets](manufacturer-data)). Structural glass fins are a manufacturer "structural glass fittings" line in the same source. SYNTHETIC: fixed lite and fin height = opening − 1/4", transom top − 1/8", clamp counts from the existing shower clamp rule (2 / 3 / 4 by edge length).
- **Out of scope here:** framed storefront (D10, deferred), full door rails, laminated glass, revolving and automatic doors, wind-load or fin structural sizing (a fin's depth is the owner's input; no engineering check), full-width transoms over sidelites (see open questions), out-of-square openings (one width and one height measure).

## Decisions this plan makes (one line each)

- `jobStatus(progress)` lives in `packages/contracts` (pure, no imports), so the api and the MSW mock share it; the view returns timestamps only.
- "Measured" comes from a completed **measure work order**, "install done" from a completed **install work order**; Phase 7 visits complete WOs or `OR` into the same view columns. Invoice columns are `NULL` until Phase 9 (`CREATE OR REPLACE VIEW` there); their statuses have pure fixtures now.
- `ORDERED` = a PO sent and not every sent PO acknowledged; `AWAITING_DELIVERY` = every sent PO acknowledged with lines outstanding. Receiving anything sets `acknowledged_at` if it was missing.
- A work order is the installation report (O4): glass list, hardware picking list with tick boxes, plan and elevation per design. No separate picking-list document.
- J7 variations are the existing "revise after acceptance" (`QUOTE_FLOW.ACCEPTED.revise`); the web labels that revision "Variation". Ad-hoc jobs are jobs with POs and WOs but no accepted quote (already allowed).
- PO email is `mailto:` to `suppliers.email_orders` plus "Download PDF" and "Download DXF". `shortcut: mailto PO, attach automatically when MailTransport lands (Phase 9, A5)`.
- Overdue alerts (O5) are the dashboard card and a list filter; no reminder job. `expected_at` and task `due_on` are `date`s, compared with today in the company timezone.
- Rework reporting (O7) is `GET /reworks` with counts by fault; supplier performance is Phase 10 (O8).
- Stock (A8) is untouched: receiving a PO adds stock in Phase 11.
- Entrance hardware SKUs and ratings are SYNTHETIC rule params (like flat-glass's mirror clips), not catalogue lookups, so the browser and server solve identically. `shortcut: rule-param ratings, read them from hardware_items.weight_rating_g when designs snapshot the catalogue`.
- Patch fittings show in 3D as a new `SceneFitting` role `'patch'` (one map entry in `render/scene3d/build.ts`); no other SPI change.

---

## File structure

| File                                                                                    | Responsibility                                                                            |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `docs/contracts/sales.md` (v1.1), `procurement.md` (v1), `reporting.md` (v1)            | job status, custom statuses, tasks, work orders; POs, lines, reworks, costing; dashboard  |
| `docs/contracts/design.md` (v1.3)                                                       | `moduleId` gains `"entrance"`                                                             |
| `packages/contracts/src/{sales,procurement,reporting,design}.ts`, `phase6.test.ts`      | zod mirrors; `JOB_AUTO_STATUSES`, `jobStatus()`                                           |
| `apps/api/prisma/migrations/0007_jobs_procurement/migration.sql`                        | tables, CHECKs, `WO-` numbering row, `v_job_progress`                                     |
| `packages/pricing/src/po-lines.ts`                                                      | `poLinesFromDesign()`                                                                     |
| `packages/documents/src/{purchase-order,work-order}.ts`                                 | PO and WO (installation report) HTML                                                      |
| `apps/api/src/modules/sales/application/{statuses,tasks,work-orders}.ts`                | custom statuses + job status, tasks, work orders                                          |
| `apps/api/src/modules/sales/domain/{task,work-order}.ts`                                | `TASK_FLOW`, `assertNoCycle`; `WO_FLOW`                                                   |
| `apps/api/src/modules/procurement/domain/purchase-order.ts`                             | `PO_FLOW`, errors, `selfCheckComplete`, `isOverdue`                                       |
| `apps/api/src/modules/procurement/{application,infrastructure,interface}/…`, `index.ts` | PO service, repo, routes; `overduePurchaseOrders()` for reporting                         |
| `apps/api/src/modules/reporting/{routes,service}.ts`                                    | `GET /dashboard`, dashboard settings                                                      |
| `apps/api/src/shared/cpu/tasks.ts`                                                      | `svg.views` task                                                                          |
| `packages/core/src/design-modules/entrance/`                                            | `schema`, `rules`, `layout`, `panels`, `fittings`, `scene`, `templates`, `module`, golden |
| `packages/render/src/scene3d/build.ts`                                                  | the `patch` fitting box                                                                   |
| `packages/pricing/src/sample-book.ts`                                                   | SAMPLE lines for the entrance SKUs and processes                                          |
| `apps/web/src/features/{jobs,procurement,dashboard,design}/…`                           | job workflow, PO pages, dashboard, entrance designer                                      |
| `apps/web/src/mocks/{work-db,workflow-handlers,procurement-handlers}.ts`                | MSW state and handlers                                                                    |
| `apps/web/e2e/{procurement,entrance}.spec.ts`, `apps/web/e2e-real/phase6.spec.ts`       | mock and real e2e                                                                         |

## Parallel lanes

Lanes touch disjoint files except the registration points listed under Global Constraints. A task starts when the tasks in "Needs" are merged into the lane's branch (or cherry-picked). **At most 4 heavy children on the dev box at once.**

| Lane                   | Tasks            | Files                                                                                                     | Needs                                             | Agent-h |
| ---------------------- | ---------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------- |
| 0: contracts + schema  | 1 → 2            | `docs/contracts/*`, `packages/contracts`, `prisma/`, `audit.ts`, `numbering.ts`                           | —                                                 | 0.7     |
| A: pure packages       | 3, 4             | `packages/pricing/src/po-lines.ts`, `packages/documents/src/{purchase-order,work-order}.ts`               | 3: —; 4: Task 1                                   | 0.6     |
| B: api sales/reporting | 5 → 6 → 7 → 8    | `modules/sales/**`, `modules/reporting/**`, `shared/cpu/tasks.ts`                                         | 5: Task 2; 7: Task 4; 8: Task 10's `index.ts`     | 1.4     |
| C: api procurement     | 9 → 10 → 11      | `modules/procurement/**`                                                                                  | 9: Tasks 2, 3; 10: Task 4                         | 1.5     |
| D: web workflow        | 12 → 13 → 14, 15 | `apps/web/src/{features/{jobs,procurement,dashboard},mocks}`                                              | 12: Task 1; e2e:real parts wait for the api tasks | 1.5     |
| E: entrance core       | 16 → 17 → 18, 19 | `packages/core/src/design-modules/{entrance/,registry.ts,rules.ts,index.ts}`, `render/scene3d`, `pricing` | —                                                 | 2.2     |
| F: entrance web        | 20               | `apps/web/src/features/design/Entrance*`, `mocks/design-handlers.ts`, parity tests                        | Tasks 1 (moduleId), 19                            | 0.6     |
| —                      | 21               | e2e (mock + real), exit check, roadmap                                                                    | all                                               | 0.5     |

**Wave 1:** Tasks 1, 3, 16. **Wave 2:** 2, 4, 12, 17. **Wave 3:** 5, 9, 13, 18. **Wave 4:** 6, 10, 14, 19. **Wave 5:** 7, 11, 15, 20. **Wave 6:** 8, then 21. **Total ≈ 9 agent-h** (roadmap Phase 6: 9). Critical path: 1 → 2 → 9 → 10 → 8 → 21 (about 3.3 h).

---

## Lane 0: contracts and schema

### Task 1: Contracts (sales v1.1, procurement v1, reporting v1, design v1.3) and `jobStatus`

**Files:**

- Create: `docs/contracts/{procurement,reporting}.md`, `packages/contracts/src/{procurement,reporting}.ts`, `packages/contracts/src/phase6.test.ts`
- Modify: `docs/contracts/{sales,design}.md`, `packages/contracts/src/{sales,design,index}.ts`

**Interfaces:**

- Consumes: `MoneySchema`, `withRow`, `Name`, `Id`, `Version` (catalog/sales), `QuoteSummarySchema`.
- Produces (each `…Schema` has its `z.infer` type without the suffix):
  - sales.ts:
    - `JOB_AUTO_STATUSES = ['CLOSED','INVOICE_OVERDUE','PAID','INVOICED','AWAITING_INVOICE','AWAITING_INSTALL','AWAITING_DELIVERY','ORDERED','MEASURED','ACCEPTED','QUOTED','NEW'] as const` (most advanced first), `JobAutoStatusSchema`.
    - `JobProgressSchema { createdAt, closedAt, quoteSentAt, acceptedAt, measuredAt, orderedAt, allAcknowledgedAt, materialsReadyAt, installedAt, invoicedAt, paidAt, invoiceOverdueSince }` (ISO strings, all but `createdAt` nullable).
    - `export function jobStatus(p: JobProgress): { status: JobAutoStatus; since: string }` — the first non-null of `closedAt → CLOSED`, `invoiceOverdueSince → INVOICE_OVERDUE`, `paidAt → PAID`, `invoicedAt → INVOICED`, `installedAt → AWAITING_INVOICE`, `materialsReadyAt → AWAITING_INSTALL`, `allAcknowledgedAt → AWAITING_DELIVERY`, `orderedAt → ORDERED`, `measuredAt → MEASURED`, `acceptedAt → ACCEPTED`, `quoteSentAt → QUOTED`, else `NEW` since `createdAt`. `since` is that timestamp (P8 status-date cards).
    - `CustomStatusInputSchema { name: Name (≤ 40), color: /^#[0-9a-f]{6}$/, sort: int ≥ 0 = 0 }`, `CustomStatusSchema = withRow(…)`.
    - `JobStatusViewSchema { auto: JobAutoStatus, since, custom: { id, name, color } | null }`. `JobSchema` gains `status: JobStatusView` and `customStatusId: uuid | null`; `JobInputSchema` gains `customStatusId: uuid | null = null`.
    - `TASK_STATUSES = ['OPEN','DONE']`, `TaskInputSchema { title: 1…200, notes: ≤ 5000 = '', dueOn: 'YYYY-MM-DD' | null = null, jobItemId: uuid | null = null, dependsOn: uuid[] ≤ 20 = [] }`, `TaskSchema = withRow(TaskInput) & { jobId, status, completedAt, blocked: boolean }`.
    - `WO_KINDS = ['measure','install','service']`, `WO_STATUSES = ['DRAFT','ISSUED','COMPLETED','CANCELLED']`, `WorkOrderInputSchema { kind, jobItemIds: uuid[] (empty = every item), scheduledFor: date | null = null, notes ≤ 10000 = '' }`, `WorkOrderSchema = withRow(…) & { jobId, number ('WO-000001'), status, issuedAt, completedAt }`.
    - `JobDetailSchema` gains `tasks: Task[]`, `workOrders: WorkOrder[]`, `purchaseOrders: PurchaseOrderSummary[]` (from procurement.ts), `progress: JobProgress`.
  - procurement.ts:
    - `PO_STATUSES = ['DRAFT','SENT','ACKNOWLEDGED','PARTIAL','RECEIVED','CANCELLED']`, `PO_LINE_KINDS = ['glass','hardware','other']`, `REWORK_FAULTS = ['supplier','me','site_condition']`.
    - `SelfCheckSchema { drawingsConfirmed: boolean, noApproximateMeasures: boolean, quantitiesChecked: boolean }` (SYNTHETIC wording; spec O2).
    - `PoLineInputSchema { kind, description 1…500, qty int 1…10000, unitCost: Money, jobItemId: uuid | null = null }`, `PoLineSchema = withRow(…) & { receivedQty, actualUnitCost: Money | null, sku: string | null, panel: { panelId, widthTicks, heightTicks, glassKey } | null, design: { designId, resultHash } | null, stale: boolean }`.
    - `PurchaseOrderCreateSchema { supplierId, from: 'job' | 'empty' = 'job', kinds: PoLineKind[] = ['glass','hardware'] }` (job route) and `{ supplierId }` (ad-hoc route); `PurchaseOrderUpdateSchema { version, expectedAt: date | null, notes ≤ 10000 }`; `PurchaseOrderSchema { id, version, number, jobId | null, jobNumber | null, supplierId, supplierName, supplierEmail | null, status, selfCheck: SelfCheck | null, expectedAt, sentAt, acknowledgedAt, receivedAt, notes, overdue: boolean, lines: PoLine[], total: Money }`; `PurchaseOrderSummarySchema` (without `lines`).
    - `PoSendResultSchema { po: PurchaseOrder, mailto: string | null }`, `PoReceiveSchema { version, lines: { lineId, receivedQty: int ≥ 0, actualUnitCost?: Money }[] 1…500 }`, `ReworkInputSchema { fault, reason 1…2000, qty: int ≥ 1 }`, `ReworkSchema { id, poLineId, fault, reason, replacementPoId, createdAt }`, `ReworkListSchema { reworks: Rework[], byFault: Record<ReworkFault, number> }`.
    - `JobCostingSchema { quoted: { sell: Money, cost: Money } | null, ordered: Money, actual: Money, actualMarginBp: Bp | null }`.
  - reporting.ts: `DASHBOARD_CARDS = ['quotes-follow-up','install-ready','awaiting-delivery','overdue-pos','ready-to-invoice','overdue-invoices','tasks-due']`, `DashboardSettingsSchema { order: CardId[] (a permutation; missing ids appended), hidden: CardId[] }`, `DashboardSchema { cards: { id, title, count, items: { kind: 'job'|'quote'|'po'|'task', id, label, sub, since: string | null, href }[] (≤ 20), groups?: { label, count }[] }[] }` (`groups` only on `overdue-pos`, by supplier).
  - design.ts: `DesignModuleIdSchema` gains `'entrance'`.

Route tables (each `.md` follows `sales.md`: model table, route table with every status and code, changelog line):

- sales.md v1.1 adds: `GET/POST /custom-statuses`, `PUT/DELETE /custom-statuses/:id` (delete clears it from jobs); `GET /jobs?status=<auto>`; `GET /jobs/:id/tasks`, `POST /jobs/:id/tasks`, `PUT /tasks/:id`, `POST /tasks/:id/{complete,reopen}` (`{ version }`), `DELETE /tasks/:id?version=` (`409 TASK_HAS_DEPENDENTS`), `GET /tasks?due=today|overdue`; `POST /jobs/:id/work-orders`, `GET/PUT /work-orders/:id`, `POST /work-orders/:id/{issue,complete,cancel}` (`{ version }`), `GET /work-orders/:id/pdf`. Codes: `409 CONFLICT`, `409 ILLEGAL_TRANSITION`, `409 TASK_BLOCKED`, `409 WO_LOCKED`, `422 TASK_CYCLE`, `400` on `dependsOn.<i>` (unknown or another job's task).
- procurement.md v1: `GET /purchase-orders?status=&supplierId=&jobId=&overdue=true`, `POST /jobs/:id/purchase-orders`, `POST /purchase-orders`, `GET/PUT /purchase-orders/:id`, `POST /purchase-orders/:id/lines`, `PUT/DELETE /po-lines/:id` (`version` = the PO's), `POST /po-lines/:id/refresh` (re-pin from the current design), `PUT /purchase-orders/:id/self-check`, `POST /purchase-orders/:id/{send,acknowledge,receive,cancel}`, `GET /purchase-orders/:id/pdf`, `GET /purchase-orders/:id/dxf`, `POST /po-lines/:id/rework`, `GET /reworks?fault=`, `GET /jobs/:id/costing`. Codes: `409 CONFLICT`, `409 PO_LOCKED`, `409 ILLEGAL_TRANSITION`, `422 PO_EMPTY`, `422 PO_SELF_CHECK_INCOMPLETE`, `422 PO_APPROXIMATE_MEASURE` (`errors[]` paths `lines.<i>`), `422 PO_LINE_STALE`, `422 DESIGN_HAS_ERRORS`, `422 OVER_RECEIVED`, `503 EXTERNAL_SERVICE_ERROR` (Chromium down).
- reporting.md v1: `GET /dashboard`, `GET/PUT /settings/dashboard`.
- design.md v1.3: `"entrance"` in the `moduleId` row.

- [ ] **Step 1: Write the failing tests**

```ts
// packages/contracts/src/phase6.test.ts
const T0 = '2026-12-01T00:00:00.000Z';
const at = (k: keyof JobProgress) => ({
  ...EMPTY_PROGRESS,
  createdAt: T0,
  [k]: '2026-12-05T00:00:00.000Z',
});
it.each([
  ['closedAt', 'CLOSED'],
  ['invoiceOverdueSince', 'INVOICE_OVERDUE'],
  ['paidAt', 'PAID'],
  ['invoicedAt', 'INVOICED'],
  ['installedAt', 'AWAITING_INVOICE'],
  ['materialsReadyAt', 'AWAITING_INSTALL'],
  ['allAcknowledgedAt', 'AWAITING_DELIVERY'],
  ['orderedAt', 'ORDERED'],
  ['measuredAt', 'MEASURED'],
  ['acceptedAt', 'ACCEPTED'],
  ['quoteSentAt', 'QUOTED'],
] as const)(
  'fixture: only %s set → %s since that date (roadmap exit: every automatic status)',
  (k, s) => {
    expect(jobStatus(at(k))).toEqual({ status: s, since: '2026-12-05T00:00:00.000Z' });
  },
);
it('nothing set → NEW since createdAt', () => {
  expect(jobStatus({ ...EMPTY_PROGRESS, createdAt: T0 })).toEqual({ status: 'NEW', since: T0 });
});
it('the most advanced flag wins: accepted + ordered + materials ready → AWAITING_INSTALL', () => {
  /* … */
});
it('JOB_AUTO_STATUSES lists each status of jobStatus exactly once', () => {
  /* 12 entries, unique */
});
it('a PO receive needs at least one line and a non-negative integer quantity', () => {
  expect(PoReceiveSchema.safeParse({ version: 0, lines: [] }).success).toBe(false);
  expect(
    PoReceiveSchema.safeParse({ version: 0, lines: [{ lineId: UUID, receivedQty: 1.5 }] }).success,
  ).toBe(false);
});
it('DashboardSettings rejects an unknown card id', () => {
  /* … */
});
it('design moduleId accepts "entrance"', () => {
  expect(DesignModuleIdSchema.parse('entrance')).toBe('entrance');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/contracts/src/phase6.test.ts`
Expected: FAIL (`jobStatus` is not exported).

- [ ] **Step 3: Write the contract docs and the zod files** with exactly the names above. `EMPTY_PROGRESS` (every field null) lives in `packages/contracts/src/fixtures.test-support.ts`.

- [ ] **Step 4: Run the tests to verify they pass** (same command), then the gate. Expected: PASS; the existing contract tests still pass (the new `JobSchema` fields break `apps/api` and `apps/web` typechecks until Tasks 5 and 12: land Task 1 with `status`/`customStatusId` **optional** in `JobSchema` and make them required in Task 5).

- [ ] **Step 5: Commit**

```bash
git add docs/contracts packages/contracts && git commit -m "docs(contract): sales v1.1 (job status, custom statuses, tasks, work orders), procurement v1, reporting v1, design v1.3; jobStatus"
```

**Deviations (as built):**

- Until Task 5, every new `Job`/`JobDetail` field (`status`, `customStatusId`, `tasks`, `workOrders`, `purchaseOrders`, `progress`) is `.optional()` (marked `TODO(Task 5)`), so the api and web keep compiling, and `JobInputSchema` does not have `customStatusId` yet (it would ride the `data: { ...j }` spread in `createJob`/`update` unchecked). Task 5 makes the fields required and adds `customStatusId: Id.nullable().default(null)` with an existence check (`400` on `customStatusId`).
- `moduleId` `"entrance"` lands before core registers the module (Task 19), so `POST /designs` with it answers `400` on `moduleId` (a `registered()` guard in `design/application/save-design.ts`, mirrored in `mocks/design-handlers.ts`, both marked `shortcut:`); `DesignsPage` gains the `entrance: 'Entrance'` label. Task 19/20 delete the guards once `DESIGN_MODULES.entrance` exists.
- Extra write bodies the routes need: `PoLineWriteSchema` (`PoLineInput & { version }`, the PO's version) and `SelfCheckWriteSchema` (`SelfCheck & { version }`). The ad-hoc `POST /purchase-orders` body `{ supplierId }` has no schema of its own (use `PurchaseOrderCreateSchema.pick`).
- `Rework` also returns `qty`. `DashboardSettings.order` drops duplicates as well as appending missing cards.
- procurement.md fixes choices the plan left open: `SENT` may go straight to `PARTIAL`/`RECEIVED`; `DRAFT`/`SENT`/`ACKNOWLEDGED` can be cancelled; a rework on a never-sent PO is `409 ILLEGAL_TRANSITION`; a receive `lineId` of another PO is `400`; `GET /purchase-orders/:id/dxf` is an `application/dxf` attachment. Lane C may correct these in the doc along with its routes.

### Task 2: Migration `0007_jobs_procurement` and `v_job_progress`

**Files:**

- Create: `apps/api/prisma/migrations/0007_jobs_procurement/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (blocks `// ── sales workflow (0007_jobs_procurement)` and `// ── procurement (0007_jobs_procurement)`; one back-relation line each on `Job`, `JobItem`, `Supplier`, `Design`), `apps/api/src/shared/audit.ts` (`'po.send' | 'po.cancel' | 'po.receive' | 'wo.issue' | 'wo.complete'`), `apps/api/src/modules/account/numbering.ts` (`NumberKind` += `'WO'`)
- Test: `apps/api/src/shared/db/schema.test.ts` (extend), `apps/api/src/shared/db/job-progress.test.ts`

**Interfaces:**

- Produces (std columns `id uuid v7, created_at, updated_at, version int, created_by`):
  - `custom_statuses(name uniq, color, sort)`; `jobs.custom_status_id uuid NULL REFERENCES custom_statuses ON DELETE SET NULL`.
  - `tasks(job_id, job_item_id?, title, notes, due_on date?, status text CHECK in ('OPEN','DONE') default 'OPEN', depends_on uuid[] default '{}', completed_at?)`, index `(status, due_on)`.
  - `work_orders(job_id, number uniq, kind text CHECK in the 3, status text CHECK in the 4 default 'DRAFT', job_item_ids uuid[] default '{}', scheduled_for date?, notes, issued_at?, completed_at?)`; `numbering_sequences` row `('WO', 'WO-')`.
  - `purchase_orders(job_id?, supplier_id, number uniq, status text CHECK in the 6 default 'DRAFT', self_check jsonb?, expected_at date?, sent_at?, acknowledged_at?, received_at?, notes)`, index `(status, expected_at)`.
  - `po_lines(po_id ON DELETE CASCADE, job_item_id?, kind text CHECK, description, qty int CHECK > 0, unit_cost_cents bigint, actual_unit_cost_cents bigint?, received_qty int default 0, CHECK (received_qty BETWEEN 0 AND qty), sku?, panel jsonb? /* the pinned Panel */, design_id?, design_result_hash?, sort)`.
  - `reworks(po_line_id, fault rework_fault, reason, qty int CHECK > 0, replacement_po_id?)` with `CREATE TYPE rework_fault AS ENUM ('supplier','me','site_condition')`.
  - `v_job_progress` (read with `$queryRaw`; Prisma does not model it):

```sql
CREATE VIEW v_job_progress AS
SELECT j.id AS job_id, j.created_at, j.closed_at,
  (SELECT min(q.sent_at) FROM quotes q WHERE q.job_id = j.id) AS quote_sent_at,
  (SELECT max(a.accepted_at) FROM acceptances a
     JOIN quote_revisions r ON r.id = a.quote_revision_id JOIN quotes q ON q.id = r.quote_id
     WHERE q.job_id = j.id AND q.status = 'ACCEPTED') AS accepted_at,
  (SELECT max(w.completed_at) FROM work_orders w
     WHERE w.job_id = j.id AND w.kind = 'measure' AND w.status = 'COMPLETED') AS measured_at,
  (SELECT min(p.sent_at) FROM purchase_orders p
     WHERE p.job_id = j.id AND p.status NOT IN ('DRAFT','CANCELLED')) AS ordered_at,
  (SELECT CASE WHEN count(*) > 0 AND count(*) = count(p.acknowledged_at) THEN max(p.acknowledged_at) END
     FROM purchase_orders p WHERE p.job_id = j.id AND p.status NOT IN ('DRAFT','CANCELLED')) AS all_acknowledged_at,
  (SELECT CASE WHEN count(*) > 0 AND bool_and(p.status = 'RECEIVED') THEN max(p.received_at) END
     FROM purchase_orders p WHERE p.job_id = j.id AND p.status NOT IN ('DRAFT','CANCELLED')) AS materials_ready_at,
  (SELECT max(w.completed_at) FROM work_orders w
     WHERE w.job_id = j.id AND w.kind = 'install' AND w.status = 'COMPLETED') AS installed_at,
  -- shortcut: no invoices until Phase 9, which replaces these three columns.
  NULL::timestamptz AS invoiced_at, NULL::timestamptz AS paid_at, NULL::timestamptz AS invoice_overdue_since
FROM jobs j;
```

- `apps/api/src/modules/sales/infrastructure/progress.repo.ts`: `export async function jobProgress(db: Tx | PrismaClient, jobIds?: readonly string[]): Promise<Map<string, JobProgress>>` (ISO strings).

- [ ] **Step 1: Write the failing tests**

```ts
// shared/db/job-progress.test.ts (Testcontainers; seed helpers insert rows directly)
it('a new job is NEW; a sent quote → QUOTED; an accepted one → ACCEPTED', async () => {
  /* jobStatus((await jobProgress(db.prisma, [job])).get(job)!) at each step */
});
it('a completed measure WO → MEASURED; a sent PO → ORDERED; acknowledged → AWAITING_DELIVERY; received → AWAITING_INSTALL; a completed install WO → AWAITING_INVOICE; closed → CLOSED', async () => {
  /* one fixture per status reachable in SQL today (roadmap exit) */
});
it('a draft or cancelled PO is invisible: the only PO cancelled → back to MEASURED (Review Focus 4)', async () => {
  /* … */
});
it('two sent POs, one received → still AWAITING_DELIVERY/ORDERED; both → AWAITING_INSTALL since the later received_at', async () => {
  /* … */
});
// shared/db/schema.test.ts (additions)
it('received_qty above qty violates the CHECK', async () => {
  /* … */
});
it('next(tx, "WO") gives WO-000001', async () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @openglazier/api exec vitest run src/shared/db`
Expected: FAIL (no `tasks` table, no view).

- [ ] **Step 3: Implement.** Base SQL from `prisma migrate diff --from-schema-datamodel <main's schema> --to-schema-datamodel prisma/schema.prisma --script`; append the CHECKs, the `WO` row and the view by hand (as `0005_crm_sales` did).

- [ ] **Step 4: Run the tests to verify they pass** (same command), then the gate. Expected: PASS; the contract and route-table tests are unchanged (no routes yet).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): 0007_jobs_procurement: custom statuses, tasks, work orders, purchase orders, reworks, v_job_progress"
```

**Deviations (as built):**

- `prisma format` realigned the columns of `Job`, `JobItem`, `Supplier` and `Design` when the back-relations were added (whitespace only).
- `Job` gets five lines (`customStatusId`, `customStatus`, `tasks`, `workOrders`, `purchaseOrders`) and `JobItem` two (`tasks`, `poLines`), not one each.
- Extra: a `reworks(fault)` index for `GET /reworks?fault=`, `po_lines_kind_check` and `reworks_qty_check`. `reworks.replacement_po_id` is `ON DELETE SET NULL`, `po_lines.po_id` `CASCADE`, every other new FK `RESTRICT`.
- `tasks.depends_on` and `work_orders.job_item_ids` are nullable `uuid[]` with a `'{}'` default (Prisma scalar lists cannot be `NOT NULL`).
- `job-progress.test.ts` has two extra cases: no ids → every job, and a rework PO still in draft leaves the job `AWAITING_INSTALL`. The accepted-quote case also checks that an acceptance on a quote that is no longer `ACCEPTED` does not count.

---

## Lane A: pure packages

### Task 3: `poLinesFromDesign` (pricing)

**Files:**

- Create: `packages/pricing/src/po-lines.ts`; Modify: `packages/pricing/src/index.ts`
- Test: `packages/pricing/src/po-lines.test.ts`

**Interfaces:**

- Consumes: `toPricingInput`, `priceDesign`, `PriceBook`, `Money`, `formatCut` (core/units), `DesignResult`, `Panel`.
- Produces:

```ts
export interface PoLineDraft {
  readonly kind: 'glass' | 'hardware';
  readonly description: string; // glass: `${panelId} ${glass type} ${thickness} ${formatCut(w)} × ${formatCut(h)}` (+ ", 2 holes, 1 notch"); hardware: the SKU (+ ` × ${formatCut(lengthTicks)}`)
  readonly qty: number;
  readonly unitCost: Money; // 0 when the book lacks the key
  readonly sku: string | null;
  readonly panel: Panel | null; // pinned for the PO DXF and drawings
  readonly missingPrice: boolean;
}
export function poLinesFromDesign(
  r: DesignResult,
  book: PriceBook,
  opts: {
    readonly kinds: readonly ('glass' | 'hardware')[];
    readonly itemQty: number;
    readonly units: UnitSystem;
  },
): readonly PoLineDraft[];
```

A glass line's unit cost is `priceDesign({ glass: [piece], hardware: [], labourMinutes: 0, extras: [] }, book, ZERO_OPTS).cost` for that panel's piece from `toPricingInput(r, book)` (glass + its processes, at the book's minimum billable area). Hardware lines are summed per SKU (and per `lengthTicks` for cut-to-length items), `qty × itemQty`; a lin-ft item's unit cost is the book price × ⌈length / 1 ft⌉.

- [ ] **Step 1: Write the failing tests**

```ts
it('shower door-panel template + SAMPLE_BOOK → 2 glass lines and the hardware summed per SKU', () => {
  const lines = poLinesFromDesign(solve('door-panel'), SAMPLE_BOOK, {
    kinds: ['glass', 'hardware'],
    itemQty: 1,
    units: 'imperial',
  });
  expect(lines.filter((l) => l.kind === 'glass').map((l) => l.description)).toEqual([
    expect.stringContaining('24" × 71 1/2"'),
    expect.stringContaining('35 1/4" × 72"'),
  ]);
  expect(lines.find((l) => l.sku === 'GENERIC-HINGE')?.qty).toBe(2);
});
it('Σ unitCost × qty over glass and hardware equals priceDesign(...).cost minus labour', () => {
  /* the same book, the same design */
});
it('itemQty 3 triples every qty, not the unit cost', () => {
  /* … */
});
it('a key the book lacks → unitCost 0 and missingPrice true', () => {
  /* … */
});
it('kinds ["hardware"] → no glass lines', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail** — `pnpm exec vitest run packages/pricing/src/po-lines.test.ts` → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run the tests to verify they pass** (same command); `packages/pricing` coverage stays ≥ 90%.
- [ ] **Step 5: Commit** — `git add packages/pricing && git commit -m "feat(pricing): PO lines from a solved design, priced from one supplier's book"`

### Task 4: PO and work-order HTML (documents)

**Files:**

- Create: `packages/documents/src/{purchase-order,work-order}.ts`; Modify: `packages/documents/src/index.ts`, `packages/documents/src/fixtures.test-support.ts` (SYNTHETIC PO and WO)
- Test: `packages/documents/src/{purchase-order,work-order}.test.ts`

**Interfaces:**

- Consumes: `layout`, `esc`, `Branding` (existing), `PurchaseOrder`, `WorkOrder` (contracts), `Money.fromJSON(...).format()`, `formatCut`.
- Produces:

```ts
export function purchaseOrderHtml(
  po: PurchaseOrder,
  b: Branding,
  o: {
    readonly site: string | null;
    readonly drawings: ReadonlyMap<string, string>; /* lineId → panel SVG */
  },
): string; // supplier block, PO number, job number and site, expected date, lines table (qty, description, unit cost, amount), total, self-check ticks with the date, one drawing per glass line, "Glass diagrams: see the attached DXF"
export function workOrderHtml(
  wo: WorkOrder,
  b: Branding,
  o: {
    readonly job: {
      number: string;
      title: string;
      customer: string;
      site: string | null;
      access: string;
    };
    readonly glass: readonly { item: string; panelId: string; size: string; glass: string }[];
    readonly picking: readonly { sku: string; qty: number; length: string | null }[];
    readonly views: readonly { item: string; plan: string; elevation: string }[];
  },
): string; // the installation report (O4): header, notes, glass list, hardware picking list with ☐ boxes, plan + elevation per design
```

SVG strings come from our own render functions (labels already escaped by `render`'s `esc`) and are embedded as-is; **every other** interpolated string goes through `esc`.

- [ ] **Step 1: Write the failing tests**

```ts
it('PO: supplier and site with & and < print literally; the total once; no script or external URL', () => {
  const html = purchaseOrderHtml(SYNTHETIC_PO, BRANDING, {
    site: '12 Main St & 3rd <rear>',
    drawings: new Map(),
  });
  expect(html).toContain('12 Main St &amp; 3rd &lt;rear&gt;');
  expect(html.match(/\$1,234\.56/g)).toHaveLength(1);
  expect(html).not.toMatch(/<script|src="http/i);
});
it('PO: one drawing per glass line and the self-check ticks with their date', () => {
  /* … */
});
it('WO: the picking list has one ☐ row per SKU and the glass list prints cut sizes rounded down', () => {
  /* 195_580 ticks → 24 1/16" */
});
```

- [ ] **Step 2: Run the tests to verify they fail** — `pnpm exec vitest run packages/documents` → FAIL.
- [ ] **Step 3: Implement** as template literals over `layout`.
- [ ] **Step 4: Run the tests to verify they pass** (same command).
- [ ] **Step 5: Commit** — `git add packages/documents && git commit -m "feat(documents): purchase order and work order (installation report + picking list) HTML"`

### Deviations (Tasks 3–4, as built)

- Task 3: the door-panel test copies the shower template's solved panels and hardware into the test (pinned in core's `shower/module.test.ts`): dependency-cruiser forbids `pricing` → `core/design-modules`.
- Task 3: a glass line whose book lacks some key keeps the cost of the keys it has (`missingPrice: true`), so Σ `unitCost × qty` always equals `priceDesign(...).cost` minus labour. Fabrication prints as `, 2 holes, 1 notch, 1 clip` (cutouts as `cutout`); the default shower door-panel has none.
- Task 3: hardware lines keep the design's first-seen SKU order; `qty` is the count of pieces (× `itemQty`), and a lin-ft piece's `unitCost` is its whole feet × the book price.
- Task 4: `workOrderHtml` takes `units: UnitSystem`, glass rows as `{ item, panelId, widthTicks, heightTicks, glass }` and picking rows as `{ sku, qty, lengthTicks: number | null }`, so the template prints every size with `formatCut` (down) in one place instead of the caller passing strings.
- Task 4: `layout.ts` gains `longDate(iso, timeZone)` (the quote's date, now shared) and `calendarDate(ymd)` for `expectedAt`/`scheduledFor`, which are zone-less dates printed as written. Figures' SVGs fill the page width, at most 4.5" tall.
- Task 4: the PO prints "Not sent" until `sentAt`, and "Checked before sending, <sentAt>" under the three self-check boxes (the self-check has no date of its own).
- Task 4: a DRAFT PO prints the quote's "DRAFT — not sent" watermark and a CANCELLED one "CANCELLED", so a downloaded draft is never taken for an order.

---

## Lane B: api sales and reporting

### Task 5: Custom statuses and the job's derived status

**Files:**

- Create: `modules/sales/application/statuses.ts`
- Modify: `modules/sales/application/jobs.ts` (`jobDto` takes the progress; `list({ q, customerId, status })`), `modules/sales/interface/routes.ts`, `modules/sales/index.ts`, `packages/contracts/src/sales.ts` (make `status`/`customStatusId` required), `contract.test.ts`
- Test: `modules/sales/statuses.test.ts`

**Interfaces:**

- Consumes: `jobProgress` (Task 2), `jobStatus` (Task 1), the catalog `resource()` CRUD pattern.
- Produces: `createStatusService(prisma)` with `list()`, `create(input)`, `update(id, version, input)`, `remove(id)`; the job list and detail carry `status: { auto, since, custom }`; `GET /jobs?status=AWAITING_INSTALL` filters after deriving (`shortcut: filters in memory, move to SQL when jobs pass a few thousand`); `PUT /jobs/:id` accepts `customStatusId` (unknown → `400 customStatusId`).

- [ ] **Step 1: Write the failing tests**

```ts
it('a new job shows status NEW since its creation, no custom status', async () => {
  expect((await get(`/api/jobs/${job}`)).status).toEqual({
    auto: 'NEW',
    since: expect.any(String),
    custom: null,
  });
});
it('a custom status overrides the display only: auto stays QUOTED', async () => {
  /* create "Waiting on builder" #aa5500, PUT job customStatusId, send a quote → { auto: 'QUOTED', custom: { name: 'Waiting on builder' } } */
});
it('deleting a custom status clears it from its jobs (204)', async () => {
  /* … */
});
it('GET /jobs?status=QUOTED lists only the quoted job', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/sales/statuses.test.ts` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the custom-status routes and the job `status` field.
- [ ] **Step 4: Run** the same command + `src/contract.test.ts src/shared/http/route-table.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add apps/api packages/contracts && git commit -m "feat(sales): custom statuses and the job status derived from v_job_progress"`

### Task 6: Tasks with dependencies and due dates (J6)

**Files:**

- Create: `modules/sales/domain/task.ts`, `modules/sales/application/tasks.ts`
- Modify: `modules/sales/interface/routes.ts`, `modules/sales/index.ts` (export `dueTasks`), `contract.test.ts`
- Test: `modules/sales/domain/task.test.ts`, `modules/sales/tasks.test.ts`

**Interfaces:**

- Produces:
  - `TASK_FLOW: Transitions<TaskStatus, 'complete' | 'reopen'>` = `{ OPEN: { complete: 'DONE' }, DONE: { reopen: 'OPEN' } }`.
  - `export function assertNoCycle(id: string, dependsOn: readonly string[], edges: ReadonlyMap<string, readonly string[]>): void` (DFS; throws `DomainError('TASK_CYCLE')`, which includes depending on itself).
  - `createTaskService(prisma, clock)`: `list(jobId)`, `create(jobId, input)`, `update(id, version, input)`, `complete(id, version)` (`409 TASK_BLOCKED` while any dependency is `OPEN`), `reopen`, `remove(id, version)` (`409 TASK_HAS_DEPENDENTS`), `due(kind: 'today' | 'overdue', today: string)`. `blocked` in the DTO = some dependency is `OPEN`. Dependencies must be tasks of the same job (`400 dependsOn.<i>`).
  - `export function dueTasks(prisma, today: string): Promise<Task[]>` (open, `due_on ≤ today`, oldest first) for the dashboard.

- [ ] **Step 1: Write the failing tests**

```ts
it('assertNoCycle: A→B→C plus C→A throws TASK_CYCLE; a self-dependency throws', () => {
  /* … */
});
it('completing a task whose dependency is open is 409 TASK_BLOCKED; after the dependency is done it completes (Review Focus 5)', async () => {
  /* … */
});
it('PUT that makes a cycle is 422 TASK_CYCLE and changes nothing', async () => {
  /* … */
});
it('a dependency from another job is 400 at dependsOn.0', async () => {
  /* … */
});
it('GET /tasks?due=overdue lists open tasks due before today, not done ones', async () => {
  /* clock fixed at 2026-12-10 */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/sales/domain/task.test.ts src/modules/sales/tasks.test.ts` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the task routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(sales): job tasks with dependencies, cycle check and due lists"`

### Task 7: Work orders and the installation-report PDF (J4 WO, J7, O4)

**Files:**

- Create: `modules/sales/domain/work-order.ts`, `modules/sales/application/work-orders.ts`
- Modify: `shared/cpu/tasks.ts` (`svg.views`), `modules/sales/interface/routes.ts`, `modules/sales/index.ts` (export `companyBranding`), `app.ts` (pass `cpu`, `designs` to the WO service), `contract.test.ts`
- Test: `modules/sales/work-orders.test.ts`, `shared/cpu/tasks.test.ts` (extend)

**Interfaces:**

- Consumes: `next(tx, 'WO')`, `transition`, `addEntry`, `audit`, `workOrderHtml` (Task 4), `companyBranding`, `PdfRenderer`, `DesignService.get`, `CpuPool`.
- Produces:
  - `WO_FLOW = { DRAFT: { issue: 'ISSUED', cancel: 'CANCELLED' }, ISSUED: { complete: 'COMPLETED', cancel: 'CANCELLED' }, COMPLETED: {}, CANCELLED: {} }`. Edits are allowed in `DRAFT` and `ISSUED` (`409 WO_LOCKED` after).
  - `svg.views: { in: { result: DesignResult; units: UnitSystem }; out: { plan: string; elevation: string } }` (`drawPlanSvg`, `drawElevationSvg`).
  - `createWorkOrderService({ prisma, designs, cpu, storage, pdf, clock })`: `create(jobId, input)`, `get`, `update(id, version, input)`, `issue/complete/cancel(id, version, actor)` (diary `Work order WO-000001 issued` / `completed` / `cancelled`; audit `wo.issue`, `wo.complete`), `pdf(id)` (items with designs → glass list from `result.panels`, picking list from `result.hardware` summed × item qty, one `svg.views` per design).

- [ ] **Step 1: Write the failing tests**

```ts
it('create → WO-000001 DRAFT for every item; issue → ISSUED, diary + audit; complete → COMPLETED', async () => {
  /* … */
});
it('completing a measure WO makes the job MEASURED; an install WO → AWAITING_INVOICE', async () => {
  /* via GET /jobs/:id status */
});
it('complete from DRAFT is 409 ILLEGAL_TRANSITION; an edit after completion is 409 WO_LOCKED', async () => {
  /* … */
});
it('PDF (fake renderer) lists the glass cut sizes and a picking row per SKU', async () => {
  /* shower door-panel design item → '24" × 71 1/2"', 'GENERIC-HINGE' qty 2 */
});
it('svg.views returns a plan and an elevation SVG', async () => {
  /* tasks.test.ts */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/sales/work-orders.test.ts src/shared/cpu` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the WO routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(sales): work orders (measure, install, service) with the installation report and picking list PDF"`

### Task 8: Dashboard (J5, P8) — reporting context

**Files:**

- Create: `apps/api/src/modules/reporting/{routes,service}.ts`, `modules/reporting/dashboard.test.ts`
- Modify: `app.ts`, `contract.test.ts`

**Interfaces:**

- Consumes: `jobProgress` + `jobStatus`, `QuoteService.list({ flag: 'follow-up-due' })`, `dueTasks` (sales index), `overduePurchaseOrders` (procurement index, Task 10), company timezone.
- Produces: `createDashboardService({ prisma, quotes, clock })` with `get(): Dashboard` and `settings()/updateSettings(s)` on `instance_settings.dashboard` (read as `{ order: DASHBOARD_CARDS, hidden: [] , ...stored }`; unknown ids dropped). Cards:

| Card                | Items                                                    | `since`               |
| ------------------- | -------------------------------------------------------- | --------------------- |
| `quotes-follow-up`  | quotes flagged `follow-up-due`                           | `sentAt`              |
| `install-ready`     | open jobs `AWAITING_INSTALL`                             | `materialsReadyAt`    |
| `awaiting-delivery` | open jobs `ORDERED` or `AWAITING_DELIVERY`               | `orderedAt`           |
| `overdue-pos`       | overdue POs, `groups` by supplier                        | `expectedAt`          |
| `ready-to-invoice`  | open jobs `AWAITING_INVOICE`                             | `installedAt`         |
| `overdue-invoices`  | open jobs `INVOICE_OVERDUE` (always empty until Phase 9) | `invoiceOverdueSince` |
| `tasks-due`         | open tasks due today or earlier                          | `dueOn`               |

Items are oldest `since` first, 20 per card, with `count` the full number. Hidden cards are omitted; the rest follow `order`.

- [ ] **Step 1: Write the failing tests**

```ts
it('a job whose POs are all received is on install-ready with since = the last receipt (exit: materials ready)', async () => {
  /* seed through the procurement routes */
});
it('overdue POs are grouped by supplier with counts', async () => {
  /* 2 for "Prairie Glass (SYNTHETIC)", 1 for another */
});
it('hide + reorder persists; an unknown card id is 400', async () => {
  /* PUT /settings/dashboard */
});
it('an expected date of today is not overdue in America/Edmonton at 23:30 local', async () => {
  /* clock 2026-12-11T06:30Z, expectedAt 2026-12-10 → overdue; 2026-12-11 → not */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/reporting` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the reporting routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(reporting): one-page dashboard of status-date cards with hide and reorder"`

### Deviations (Tasks 5–8, branch `p6-laneB-sales-reporting`)

- The branch carries lane D's `feat(web): phase 6 data layer and MSW mocks` and lane C's three procurement commits (cherry-picked unchanged), so the required `Job`/`JobDetail` fields have a mock that returns them and Task 8 has `overduePurchaseOrders`. `phase6-handlers.test.ts` drops three `status?.` now that `status` is required.
- Task 5: `JobInput.customStatusId` defaults to `null`, so a `PUT /jobs/:id` without it clears the custom status (a full replace, like `siteId`). `createJob` still accepts input without it (lead conversion). A taken custom-status name is `400` on `name`, as sales.md says, not the shared `409` of `dbConflicts`.
- Task 6: `TASK_BLOCKED`, `TASK_HAS_DEPENDENTS` and `WO_LOCKED` are a sales-local `SalesConflictError` (a `DomainError` with status 409, as `IllegalTransitionError` is) instead of widening the shared `ConflictError` codes. `GET /tasks` requires `?due=`. `companyToday` lives in sales; procurement has the same helper, fold them into one later.
- Task 7: only a `DRAFT` work order can be edited (sales.md and the web mock), not `DRAFT` and `ISSUED` as the task text said. `cancel` writes a diary entry but no audit row (Global Constraints lists `wo.issue` and `wo.complete` only). The picking list groups by SKU and cut length. The WO service takes the app's `units()` instead of reading the company row itself.
- Task 7: `svg.views` is tested by calling the task directly (`shared/cpu/tasks.test.ts`); `shared/pdf/work-order-pdf.test.ts` prints a SYNTHETIC installation report through real Chromium (`test:pdf`).
- Task 8: the plan's timezone case had its dates the wrong way round: at 23:30 local on Dec 10, an expected date of Dec 10 is **not** overdue and Dec 9 is (a UTC "today" would call Dec 10 overdue). The test sets the company timezone to `America/Regina`, because tzdata 2026e puts Alberta on permanent UTC−6, so `America/Edmonton` in December 2026 depends on the runtime's tzdata.
- Task 8: `JobDetail.purchaseOrders` comes from `pos.list({ jobId })`, passed to the job service in `app.ts` (sales must not import procurement, which imports sales); `app.ts` hoists `const pos` for it. Card items tie on `since` by label (so by number); `groups` keep first-seen order; saving dashboard settings is not audited (layout only). `quotes-follow-up` reads `since` from `quotes.sent_at`, since `QuoteSummary` has no `sentAt`.

---

## Lane C: api procurement

### Task 9: PO drafts, lines and the self-check (O1, O2)

**Files:**

- Create: `modules/procurement/domain/purchase-order.ts`, `modules/procurement/infrastructure/po.repo.ts`, `modules/procurement/application/purchase-orders.ts`, `modules/procurement/interface/routes.ts`, `modules/procurement/index.ts`
- Modify: `app.ts`, `contract.test.ts`
- Test: `modules/procurement/domain/purchase-order.test.ts`, `modules/procurement/drafts.test.ts`

**Interfaces:**

- Consumes: `next(tx, 'PO')`, `poLinesFromDesign` (Task 3), `CatalogService.activeBooks()` (the supplier's book: `supplierId` match), `DesignService.get`, accepted-quote lines (`quote.repo` through `sales/index.ts`: export `acceptedItemLines(prisma, jobId): Promise<{ jobItemId, qty }[] | null>`), company units.
- Produces:
  - `PO_FLOW: Transitions<PoStatus, 'send' | 'acknowledge' | 'receive-part' | 'receive-all' | 'cancel'>`: `DRAFT { send: SENT, cancel }`, `SENT { acknowledge: ACKNOWLEDGED, 'receive-part': PARTIAL, 'receive-all': RECEIVED, cancel }`, `ACKNOWLEDGED { acknowledge: ACKNOWLEDGED, 'receive-part', 'receive-all', cancel }`, `PARTIAL { 'receive-part': PARTIAL, 'receive-all': RECEIVED }`, `RECEIVED {}`, `CANCELLED {}`.
  - `poLocked()` (`ConflictError` `PO_LOCKED`), `selfCheckIncomplete()`, `poEmpty()`, `approximateMeasure(lineIdxs)`, `lineStale()`, `overReceived()` factories; `selfCheckComplete(c: SelfCheck | null): boolean`; `isOverdue(po, today: string): boolean` (status `SENT`/`ACKNOWLEDGED`/`PARTIAL` and `expected_at < today`).
  - `createPurchaseOrderService({ prisma, designs, activeBooks, units, clock })`: `createFromJob(jobId, { supplierId, from, kinds }, actor)` — lines from the accepted option's item lines, or every job item when no quote is accepted (J7 ad-hoc); each item with a design → `poLinesFromDesign(result, book, { kinds, itemQty, units })`, pinning `designId`, `resultHash` and the glass `panel`; items without a design → one `other` line at cost 0. `createEmpty(supplierId)`, `get`, `list(filter)`, `update(id, body)`, `addLine`, `updateLine`, `removeLine`, `refreshLine(lineId, version)` (re-solve not needed: re-read the design, re-pin panel + hash, re-price), `setSelfCheck(id, version, check)`. Every write: version guard (`UPDATE … WHERE id AND version`), then `DRAFT` only (`poLocked`), and **any write other than `setSelfCheck` sets `self_check = NULL`**.

- [ ] **Step 1: Write the failing tests**

```ts
it('from an accepted shower quote: 2 glass lines with pinned panels + hardware lines, PO-000001 DRAFT, total = Σ qty × unit cost', async () => {
  /* … */
});
it('no accepted quote: every job item becomes lines (ad-hoc job)', async () => {
  /* … */
});
it('a hardware-only supplier with kinds ["hardware"] gets no glass lines', async () => {
  /* … */
});
it('editing a line after the self-check clears it (Review Focus 1)', async () => {
  await put(`/api/purchase-orders/${po.id}/self-check`, {
    version: 0,
    drawingsConfirmed: true,
    noApproximateMeasures: true,
    quantitiesChecked: true,
  });
  await put(`/api/po-lines/${line.id}`, { version: 1, qty: 2 /* … */ });
  expect((await get(`/api/purchase-orders/${po.id}`)).selfCheck).toBeNull();
});
it('a stale PO version is 409 CONFLICT and the line is not added', async () => {
  /* … */
});
it('PO_FLOW: receive from DRAFT and send from RECEIVED are illegal', () => {
  /* domain test */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/procurement` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the draft routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS. depcheck stays green (procurement imports sales, design and catalog only through their `index.ts`).
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(procurement): purchase orders from approved jobs, lines with pinned panels, self-check cleared by any edit"`

### Task 10: Send, acknowledge, receive, cancel, overdue, PDF and DXF (O2, O3, O5)

**Files:**

- Modify: `modules/procurement/{application/purchase-orders.ts,interface/routes.ts,index.ts}`, `app.ts` (pass `cpu`, `storage`, `pdf`), `contract.test.ts`
- Test: `modules/procurement/send.test.ts`, `modules/procurement/receive.test.ts`

**Interfaces:**

- Consumes: `transition(PO_FLOW, …)`, `addEntry`, `audit`, `purchaseOrderHtml` (Task 4), `companyBranding`, `PdfRenderer`, CpuPool `svg.draw` and `dxf.write`.
- Produces:
  - `send(id, version, actor)`: one transaction with the row locked (`FOR UPDATE`): version guard; `PO_EMPTY`; `selfCheckComplete` else `PO_SELF_CHECK_INCOMPLETE`; for every line with a design: the design's current `resultHash` ≠ pinned → `PO_LINE_STALE`; any `error` diagnostic → `DESIGN_HAS_ERRORS`; any `MEASURE_APPROXIMATE` → `PO_APPROXIMATE_MEASURE` with `errors[]` at `lines.<i>`; then `SENT`, `sent_at`, diary `PO PO-000001 sent to <supplier>`, audit `po.send` (`{ total }`). Returns `{ po, mailto }`: `mailto:<email_orders>?subject=PO-000001&body=…` (or `null` when the supplier has no order email).
  - `acknowledge(id, { version, expectedAt })`; `receive(id, { version, lines })`: absolute `receivedQty` per line (`> qty` → `OVER_RECEIVED`), optional `actualUnitCost`; status `receive-all` when every line is full, else `receive-part`; `acknowledged_at = coalesce(acknowledged_at, now)`; `received_at` when all; diary `PO PO-000001: all lines received` once; audit `po.receive`. A replay with the same quantities changes nothing and writes nothing (no version bump).
  - `cancel(id, version, actor)` (diary + audit `po.cancel`).
  - `pdf(id)` (drawings: `svg.draw` per glass line's pinned panel) and `dxf(id)` (`dxf.write` of the pinned glass panels, `includeCutouts: true`), `content-disposition` `PO-000001.pdf` / `.dxf`.
  - `index.ts`: `export function overduePurchaseOrders(prisma, today): Promise<PurchaseOrderSummary[]>`.

- [ ] **Step 1: Write the failing tests**

```ts
it('send without the self-check is 422 PO_SELF_CHECK_INCOMPLETE (exit criterion)', async () => {
  /* … */
});
it('a line whose design has an approximate width is 422 PO_APPROXIMATE_MEASURE at lines.0, even with every box ticked (exit criterion, Review Focus 2)', async () => {
  /* design input width accuracy 'approximate' */
});
it('a design edited after the line was added is 422 PO_LINE_STALE; refresh re-pins and send succeeds', async () => {
  /* … */
});
it('send: SENT, diary, one audit row, mailto with the supplier email and the PO number', async () => {
  /* … */
});
it('receiving every line flips the job to AWAITING_INSTALL (exit criterion) with one diary entry', async () => {
  /* … */
});
it('replaying the same receive changes nothing; receivedQty above qty is 422 OVER_RECEIVED (Review Focus 3)', async () => {
  /* … */
});
it('two concurrent receives of the last line: both 200, one diary entry', async () => {
  /* Promise.all; the row lock serialises them, the second is a no-op replay */
});
it('PDF (fake renderer) lists the lines and one drawing per glass line; DXF has one CUT outline per glass line', async () => {
  /* … */
});
it('overdue: expected yesterday and SENT → overdue true and listed by GET /purchase-orders?overdue=true', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/procurement` → FAIL on the new files.
- [ ] **Step 3: Implement**; contract describe for the send/acknowledge/receive/cancel/pdf/dxf routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(procurement): send guarded by the self-check and the designs' measures, acknowledge, receive, cancel, overdue, PO PDF and DXF"`

### Task 11: Reworks and job costing (O6, O7)

**Files:**

- Create: `modules/procurement/application/reworks.ts`
- Modify: `modules/procurement/interface/routes.ts`, `contract.test.ts`
- Test: `modules/procurement/reworks.test.ts`

**Interfaces:**

- Produces:
  - `rework(lineId, { fault, reason, qty }, actor)`: the line's PO must be `SENT`/`ACKNOWLEDGED`/`PARTIAL`/`RECEIVED` (`409 ILLEGAL_TRANSITION` otherwise); one transaction: a new `DRAFT` PO (same supplier and job) with a copy of the line (`qty`, same pinned panel and design, description `REWORK: …`), a `reworks` row, diary `Rework of <description> (fault: supplier): <reason>`. Returns `{ rework, po }`.
  - `GET /reworks?fault=` → `{ reworks, byFault }`.
  - `costing(jobId)`: `quoted` = the accepted option's totals (`sell` = subtotal, `cost`), `ordered` = Σ qty × unit cost over non-draft, non-cancelled lines, `actual` = Σ received qty × (actual unit cost ?? unit cost), `actualMarginBp = marginBp(actual, quoted.sell)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('rework of a received glass line → a draft PO with the same pinned panel, a rework row and a diary entry', async () => {
  /* … */
});
it('the job stays AWAITING_INSTALL while the rework PO is a draft; sending it → ORDERED (Review Focus 4)', async () => {
  /* … */
});
it('costing: quoted $1,506.23 sell, ordered and actual from the received lines with an actual unit cost', async () => {
  /* … */
});
it('GET /reworks counts by fault', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/procurement/reworks.test.ts` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the rework and costing routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(procurement): reworks with fault and a replacement PO, job costing (quoted, ordered, actual)"`

### Deviations (Tasks 9–11, branch `p6-laneC-procurement`)

- The accepted option comes from `sales/application/accepted.ts` (`acceptedOption(db, jobId)`: its item lines plus the frozen `sell` subtotal and `cost`, used by both the PO draft and costing), imported directly rather than through `sales/index.ts`, so a later sales → procurement import (the job's PO list) cannot make a cycle. Likewise `companyBranding` from `sales/application/links.ts`.
- `shared/errors.ts`: `ValidationError` takes an optional `code` and a `number` status, so `PO_APPROXIMATE_MEASURE` is a 422 with `errors[]` at `lines.<i>`; `ConflictError` gains the `PO_LOCKED` code.
- An item without a design is one `other` line at $0 whatever `kinds`; a supplier without an active book gets lines at $0.
- Send checks a changed `resultHash` first, then error diagnostics, then approximate measures. Acknowledge takes `{ version }` only (`expectedAt` moves through `PUT /purchase-orders/:id`, which stays open after sending).
- Receive locks the row (`FOR UPDATE`); a receive that changes nothing is a `200` no-op whatever its version (so the plan's concurrent-receive test passes without retry), and a `RECEIVED` PO still takes actual-cost corrections. Refresh answers `422 PO_LINE_STALE` when the line has no design or the design lost that panel/SKU; a rework above the line's `qty` is `400`. `POST /po-lines/:id/rework` returns `201 Rework` (the contract), not `{ rework, po }`.
- PO DXF panels are relabelled `L<line no.> <panelId>`, so two designs' `p1` stay apart. Drawings and the DXF use the SYNTHETIC generic cutouts, as the design context does (`shortcut:` in the service).
- `todayIn(tz, now)` is exported from `procurement/index.ts` for the dashboard. Its test avoids 06:30Z: the bundled tzdata gives `America/Edmonton` UTC−6 in December 2026, so Task 8's "23:30 local at 06:30Z" example is 00:30 the next day there.
- procurement.md is v1.1 with these choices.

---

## Lane D: web workflow

### Task 12: Data layer and MSW mocks

**Files:**

- Create: `apps/web/src/mocks/{workflow-handlers,procurement-handlers}.ts`, `apps/web/src/features/procurement/api.ts`, `apps/web/src/features/dashboard/api.ts`
- Modify: `apps/web/src/mocks/work-db.ts` (state: custom statuses, tasks, WOs, POs, lines, reworks, dashboard settings), `mocks/sales-handlers.ts` (job DTO `status` via `jobStatus` from contracts), `features/jobs/api.ts`, `mocks/browser.ts`, `test/server.ts`
- Test: `apps/web/src/mocks/phase6-handlers.test.ts`

**Interfaces:**

- Produces: query options and mutations mirroring `features/quotes/api.ts`: `customStatusesQuery`, `jobTasksQuery(jobId)`, `workOrderQuery(id)`, `purchaseOrdersQuery(filter)`, `purchaseOrderQuery(id)`, `reworksQuery(fault?)`, `jobCostingQuery(jobId)`, `dashboardQuery`, `dashboardSettingsQuery`, and `statusesApi`, `tasksApi`, `workOrdersApi`, `procurementApi` (`createFromJob`, `addLine`, `updateLine`, `removeLine`, `refreshLine`, `setSelfCheck`, `send`, `acknowledge`, `receive`, `cancel`, `rework`, `pdfUrl`, `dxfUrl`), `dashboardApi`.
- The mock derives progress from its own documents and calls the real `jobStatus`. It refuses what the api refuses: stale version → 409 `CONFLICT`; a draft write after send → 409 `PO_LOCKED`; send without the self-check → 422; a line whose design input has an `approximate` measure → 422 `PO_APPROXIMATE_MEASURE`; `receivedQty > qty` → 422; a task cycle → 422; completing a blocked task → 409. Mock-only shortcuts (named in the file): PDFs answer `503 EXTERNAL_SERVICE_ERROR`; the DXF is the real `writeDxf` of the pinned panels; PO line costs come from the design's `price` lines, not `poLinesFromDesign`.

- [ ] **Step 1: Write the failing test**

```ts
it('mock: draft → self-check → send → receive all → the job is AWAITING_INSTALL', async () => {
  /* … */
});
it('mock: an approximate measure blocks send even with every box ticked', async () => {
  /* … */
});
it('mock: a task cycle is 422 TASK_CYCLE', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/mocks/phase6-handlers.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command + `pnpm --filter @openglazier/web exec vitest run` → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): phase 6 data layer and MSW mocks that refuse what the api refuses"`

### Task 13: Job workflow on the job page: status, custom statuses, tasks, work orders

**Files:**

- Create: `features/jobs/{StatusBadge,TasksPanel,WorkOrdersPanel,CustomStatusesSettings}.tsx`
- Modify: `features/jobs/{JobPage,JobsPage}.tsx` (status column and filter), `routes/settings.tsx` (tab `statuses`, code-split), `features/quotes/QuotePage.tsx` (an accepted quote's "Revise" reads "Start variation")
- Test: `features/jobs/workflow.test.tsx`

**Interfaces:**

- Produces: `<StatusBadge status />` (the custom name and colour when set, else the automatic label, with "since <date>" as its title); the job page header has a custom-status select; `TasksPanel` (add with title, due date and "depends on" multi-select; tick to complete, disabled with "Waiting on: <task>" while blocked; overdue in red); `WorkOrdersPanel` (new WO of a kind over chosen items, issue, complete, cancel, "Installation report (PDF)"); Settings → Statuses (name, colour, order).

- [ ] **Step 1: Write the failing tests**

```ts
it('a custom status shows its name and colour; the automatic one is its tooltip', async () => {
  /* … */
});
it('a blocked task cannot be ticked and names its dependency', async () => {
  /* … */
});
it('completing a measure work order changes the badge to Measured', async () => {
  /* … */
});
it('an accepted quote offers "Start variation"', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/jobs/workflow.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with Mantine and the house patterns (`fields.tsx`, `applyFieldErrors`, the "Changed on another device" + Reload alert).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): job status badges, custom statuses, tasks with dependencies, work orders"`

### Task 14: Purchase order pages

**Files:**

- Create: `features/procurement/{PurchaseOrdersPage,PurchaseOrderPage,SelfCheck,ReceiveDialog,ReworkDialog}.tsx`, `features/jobs/PurchaseOrdersPanel.tsx`, `features/jobs/CostingPanel.tsx`
- Modify: `router.tsx` (`/purchase-orders`, `/purchase-orders/$id`, lazy), `Shell.tsx` (nav "Orders"), `features/jobs/JobPage.tsx` (the two panels)
- Test: `features/procurement/procurement.test.tsx`

**Interfaces:**

- Produces: list with status, supplier and "overdue only" filters (overdue rows red, expected date shown); job panel "New PO" (supplier, glass/hardware), the PO page: header (supplier, expected date, notes), lines table (description, qty, unit cost, amount; a "Design changed — refresh" badge with a Refresh button; editable only in draft), total, `SelfCheck` (three boxes with their wording; unticked again after any edit), "Send" (disabled until ticked; a `422` lists the offending lines inline), after sending: "Email supplier" (`mailto`), "Download PDF", "Download DXF", "Acknowledge" (expected date), "Receive" (`ReceiveDialog`: received quantity and optional actual unit cost per line, "Receive all"), "Rework" per line (`ReworkDialog`: fault, reason, qty → opens the new draft), "Cancel". `CostingPanel`: quoted, ordered, actual, margin.

- [ ] **Step 1: Write the failing tests**

```ts
it('Send stays disabled until all three boxes are ticked, and a line edit unticks them', async () => {
  /* … */
});
it('an approximate-measure refusal marks the line with "Re-measure before ordering"', async () => {
  /* … */
});
it('Receive all moves the PO to Received and the job badge to Awaiting install', async () => {
  /* … */
});
it('Rework opens the new draft PO with the REWORK line', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/procurement` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): purchase orders: lines, self-check, send with PDF and DXF, acknowledge, receive, rework, job costing"`

### Task 15: Dashboard page

**Files:**

- Create: `features/dashboard/DashboardPage.tsx`
- Modify: `routes/dashboard.tsx` (re-export the lazy page; drop the placeholder), `router.tsx`
- Test: `features/dashboard/dashboard.test.tsx`

**Interfaces:**

- Produces: a grid of cards in the stored order; each shows its count, up to 20 rows (label, sub-label, "since <date>", link), the overdue-PO card's supplier groups, and an empty state per card ("Invoices arrive in a later phase" on `overdue-invoices` until Phase 9). "Customise" toggles per-card Hide and Move up/down buttons (keyboard-reachable, no drag library) and saves with `PUT /settings/dashboard`.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows the install-ready job with "since" its receipt date', async () => {
  /* … */
});
it('hiding a card and moving another up persists after reload', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/dashboard` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): dashboard of status-date cards with hide and reorder"`

---

## Lane E: entrance and partition designer (packages)

### Task 16: Schema, rules and the run layout

**Files:**

- Create: `packages/core/src/design-modules/entrance/{schema.ts,rules.ts,layout.ts,fixtures.test-support.ts}`
- Test: `…/entrance/{schema.test.ts,layout.test.ts}`

**Interfaces:**

- Consumes: `MeasureInput` (`../shower/schema.js`), `MAX_COORD_TICKS`, `DEFAULT_RULES`, `SHOWER_DEFAULT_RULES` (its clamp placement), `paramTicks`/`ruleMissing` (`../shower/rules.js`), `toTicks`, `validate` (measures only).
- Produces:

```ts
export const EntranceElement: z.ZodDiscriminatedUnion; // in plan order, left to right, seen from outside
//   { kind: 'fixed', id, widthTicks?: size }                          // sidelite, partition lite; omitted = shares the remainder
//   { kind: 'door', id, widthTicks?: size (default entrance.doorWidthTicks), pivotSide: 'left' | 'right',
//     closer: 'floor-spring' | 'free-pivot' (default 'floor-spring'), action: 'single' | 'double' (default 'double'), lock: boolean (default true) }
//   { kind: 'slider', id, clearWidthTicks: size, parkSide: 'left' | 'right' } // top-hung sliding door over a clear opening
export const EntranceInput = z.object({
  glass: z.object({ type: z.string().min(1), thicknessTicks: size }),
  opening: z.object({ width: MeasureInput, height: MeasureInput }), // wall to wall; finished floor to the head or ceiling
  elements: z.array(EntranceElement).min(1).max(20), // unique ids; 'wall-left'/'wall-right'/'transom' reserved
  transom: z.object({ doorHeight: MeasureInput }).optional(), // finished floor to the transom's bottom edge; spans the doors
  fins: z
    .array(z.object({ id, afterId: id, depthTicks: size, side: z.enum(['inside', 'outside']) }))
    .max(20)
    .default([]),
  fixing: z.enum(['u-channel', 'clamps']).default('u-channel'), // fixed lites and the transom
  edgework: z.enum(['flat-polish', 'pencil']).default('flat-polish'),
});
export const ENTRANCE_DEFAULT_RULES: RuleSet; // DEFAULT_RULES + the shower clamp placement + the params below
export interface RunSlot {
  readonly id: string;
  readonly kind: 'fixed' | 'door' | 'slider';
  readonly x: number;
  readonly widthTicks: number;
}
export function layoutRun(
  input: EntranceInput,
  rules: RuleSet,
): { readonly slots: readonly RunSlot[]; readonly diagnostics: readonly Diagnostic[] };
```

SYNTHETIC params (`TODO(real-data)`: the owner's hardware line and fabricator; sources in the research section):

| Param                              | Ticks  | Meaning                                                |
| ---------------------------------- | ------ | ------------------------------------------------------ |
| `entrance.wallGapTicks`            | 1016   | 1/8" glass to wall, each end                           |
| `entrance.jointGapTicks`           | 1016   | 1/8" between fixed lites, and transom to sidelite      |
| `entrance.doorGapTicks`            | 1016   | 1/8" each side of a door (to wall, lite or other door) |
| `entrance.floorGapTicks`           | 2540   | 5/16" under a door                                     |
| `entrance.headGapTicks`            | 1016   | 1/8" door top to the transom or head                   |
| `entrance.fixedHeightDeductTicks`  | 2032   | 1/4" off the opening height for fixed lites and fins   |
| `entrance.transomTopDeductTicks`   | 1016   | 1/8" transom top to the head                           |
| `entrance.doorWidthTicks`          | 292608 | 36" default door                                       |
| `entrance.maxDoorWidthTicks`       | 341376 | 42" (manufacturer PH20C)                                        |
| `entrance.maxDoorHeightTicks`      | 829056 | 102" (manufacturer PH20C)                                       |
| `entrance.patchRatingGrams`        | 88000  | 88 kg per door's patch set (manufacturer PH20C 194 lb)          |
| `entrance.floorSpringRatingGrams`  | 300000 | 300 kg (dormakaba BTS 80)                              |
| `entrance.freePivotRatingGrams`    | 100000 | 100 kg                                                 |
| `entrance.pivotSetbackTicks`       | 21336  | 2 5/8" pivot from the glass edge (manufacturer)                 |
| `entrance.patchNotchWidthTicks`    | 12192  | 1 1/2" along the top or bottom edge                    |
| `entrance.patchNotchDepthTicks`    | 8128   | 1"                                                     |
| `entrance.patchHoleDiameterTicks`  | 6096   | 3/4" (manufacturer)                                             |
| `entrance.patchHoleXTicks`         | 28448  | 3 1/2" from the corner's side edge                     |
| `entrance.patchHoleYTicks`         | 16256  | 2" from the corner's top or bottom edge                |
| `entrance.pullCentreHeightTicks`   | 341376 | 42" pull centre above the glass bottom                 |
| `entrance.pullHoleSpacingTicks`    | 97536  | 12" between the two pull holes                         |
| `entrance.pullEdgeOffsetTicks`     | 24384  | 3" from the lock edge                                  |
| `entrance.pullHoleDiameterTicks`   | 6096   | 3/4"                                                   |
| `entrance.sliderOverlapTicks`      | 9600   | 30 mm each side (dormakaba MUTO A = LW + 60 mm)        |
| `entrance.sliderHeightDeductTicks` | 15680  | 49 mm (MUTO GH = LH − 49 mm)                           |
| `entrance.sliderMaxWidthTicks`     | 416000 | 1300 mm                                                |
| `entrance.sliderRatingGrams`       | 80000  | 80 kg                                                  |
| `entrance.sliderOffsetTicks`       | 16256  | 2" in front of the glass line                          |

Layout: junction gap between neighbours (walls at both ends): any side of a slider → 0 (the clear opening is measured edge to edge); else a door on either side → `doorGap`; wall ↔ fixed → `wallGap`; fixed ↔ fixed → `jointGap`. A slider's slot is its `clearWidthTicks`. Doors without a width take `doorWidthTicks`. Width-less fixed lites share `W − Σ given widths − Σ gaps` equally, `toTicks(…/n, 'down')` (leftover < n ticks, never oversize). Diagnostics: `OPENING_TOO_NARROW` (given widths + gaps exceed W: every fixed slot dropped, nothing negative), `PANEL_TOO_SMALL` (a share ≤ 0), `WIDTHS_DONT_FILL_OPENING` (every width given and the sum differs from W by more than `sumToleranceTicks`), `MEASURE_MISSING`/`MEASURE_APPROXIMATE` from `validate` on `opening.width`, `opening.height`, `transom.doorHeight`.

- [ ] **Step 1: Write the failing tests**

```ts
const IN = 8128;
it('96" opening: wall | s1 | 36" door | s2 | wall → s1 and s2 29 3/4" (241808) at x 1016 and 537464', () => {
  const r = layoutRun(DOOR_2_SIDELITES_TRANSOM, ENTRANCE_DEFAULT_RULES);
  expect(r.slots.map((s) => [s.id, s.x, s.widthTicks])).toEqual([
    ['s1', 1016, 241808],
    ['d1', 243840, 292608],
    ['s2', 537464, 241808],
  ]);
});
it('96" + 1 tick → still 241808 each, 1 tick left (Review Focus 7)', () => {
  /* … */
});
it('2438.4 mm × 2743.2 mm on an imperial install gives exactly the 96" × 108" slots', () => {
  /* 780288 ticks */
});
it('a 100" door in a 96" opening → OPENING_TOO_NARROW and no fixed slots; never a negative width (Review Focus 7)', () => {
  /* … */
});
it('a slider has no gaps: wall | f1 | slider 36" | wall on 96" → f1 59 7/8" (486664)', () => {
  /* … */
});
it('EntranceInput rejects duplicate ids, a reserved id and a 21st element', () => {
  /* … */
});
it('ENTRANCE_DEFAULT_RULES parses as a RuleSet; its clamp rule is the shower one', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/entrance/` → FAIL (`Cannot find module './schema.js'`).
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add packages/core/src/design-modules/entrance && git commit -m "feat(entrance): input schema, SYNTHETIC entrance rules and the run layout"`

### Task 17: Panels: doors, fixed lites, transom, fins and sliders

**Files:**

- Create: `…/entrance/panels.ts`
- Test: `…/entrance/panels.test.ts`

**Interfaces:**

- Consumes: Task 16, `rect`, `Panel`, `EDGEWORK_KINDS`, `toTicks`.
- Produces:

```ts
export interface PlacedPanel extends Panel {
  readonly kind: 'fixed' | 'door' | 'slider' | 'transom' | 'fin';
  readonly x: number; // left edge along the run, ticks
  readonly y: number; // bottom above the finished floor, ticks
}
export function sizePanels(
  input: EntranceInput,
  slots: readonly RunSlot[],
  rules: RuleSet,
): { readonly panels: readonly PlacedPanel[]; readonly diagnostics: readonly Diagnostic[] };
```

Roles: door → `door`, fixed and fin → `fixed`, transom → `transom`, slider → `slider` (no new `Panel` role). Sizes:

- Fixed lite: slot width × (H − `fixedHeightDeduct`), y = `fixedHeightDeduct` / 2 (`toTicks(…, 'up')`).
- Door: slot width × (Hd − `floorGap` − `headGap`), y = `floorGap`, where Hd = `transom.doorHeight` or, without a transom, H.
- Transom: spans the contiguous doors, from the left neighbour's right edge + `jointGap` (or the wall + `wallGap`) to the right neighbour's left edge − `jointGap` (or the wall − `wallGap`); height H − Hd − `transomTopDeduct`, y = Hd. `TRANSOM_WITHOUT_DOOR` with no door, `TRANSOM_DOORS_NOT_CONTIGUOUS` when the doors are not one group.
- Fin: width `depthTicks` − `jointGap`, height as a fixed lite; `afterId` must be a fixed lite whose right neighbour is a fixed lite, else `FIN_NOT_AT_FIXED_JOINT` (and `FIN_UNKNOWN_ELEMENT` for a missing id).
- Slider: (clear width + 2 × `sliderOverlap`) × (H − `sliderHeightDeduct`), y = 0, x = slot x − overlap.
- Checks: door width > `maxDoorWidth` → `DOOR_TOO_WIDE`; door height > `maxDoorHeight` → `DOOR_TOO_TALL`; slider width > `sliderMaxWidth` → `SLIDER_TOO_WIDE`; any size ≤ 0 → `PANEL_TOO_SMALL` and no panel.

- [ ] **Step 1: Write the failing tests** (the roadmap exit criterion first)

```ts
it('door + 2 sidelites + transom (96" × 108", door height 84"): hand-calculated sizes (roadmap exit)', () => {
  const r = sizePanels(DOOR_2_SIDELITES_TRANSOM, layoutRun(DOOR_2_SIDELITES_TRANSOM, R).slots, R);
  expect(r.panels.map((p) => [p.id, p.cutSize.widthTicks, p.cutSize.heightTicks])).toEqual([
    ['s1', 241808, 875792], // 29 3/4" × 107 3/4"
    ['d1', 292608, 679196], // 36" × 83 9/16"
    ['s2', 241808, 875792],
    ['transom', 292608, 194056], // 36" × 23 7/8"
  ]);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
});
it('single door, no transom, 36 1/4" × 84" → 36" × 83 9/16"', () => {
  /* … */
});
it('pair of doors under one transom: the transom is 72 1/8" (586232) wide', () => {
  /* 120" opening, sidelites 23 11/16" (192532) */
});
it('a 42 1/16" door → DOOR_TOO_WIDE; a 108" door with no transom → DOOR_TOO_TALL', () => {
  /* … */
});
it('a fin after a sidelite next to the door → FIN_NOT_AT_FIXED_JOINT; between two lites → 11 7/8" × 107 3/4"', () => {
  /* 12" deep */
});
it('slider over a 36" clear opening, 96" high → 311808 × 764608 (36" + 60 mm × 96" − 49 mm)', () => {
  /* … */
});
it('a transom with no door → TRANSOM_WITHOUT_DOOR', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/entrance/panels.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Every subtraction of a gap is exact; only the shared remainder (Task 16) divides.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add packages/core/src/design-modules/entrance && git commit -m "feat(entrance): door, sidelite, transom, fin and slider sizes from the run"`

### Task 18: Fittings: patches, pivots, locks, pulls, channels, clamps, tracks; ratings; 3D patch box; SAMPLE prices

**Files:**

- Create: `…/entrance/fittings.ts`
- Modify: `packages/core/src/design-engine/spi.ts` (`SceneFitting.role` += `'patch'`), `packages/render/src/scene3d/build.ts` (`FITTING_IN.patch = [6.5, 2]`: 164 × 51 mm), `packages/pricing/src/sample-book.ts` (SAMPLE lines below)
- Test: `…/entrance/fittings.test.ts`, `packages/render/src/scene3d/build.test.ts` (one case)

**Interfaces:**

- Produces:

```ts
export function fitHardware(
  input: EntranceInput,
  panels: readonly PlacedPanel[],
  rules: RuleSet,
): {
  readonly panels: readonly PlacedPanel[]; // with notch and hole features added
  readonly bom: readonly BomLine[];
  readonly ratings: ReadonlyMap<string, number>; // door id → min(patch, closer) grams, for validate()
  readonly fittings: ReadonlyMap<string, readonly SceneFitting[]>;
  readonly diagnostics: readonly Diagnostic[];
};
```

Outline vertex order is `[bl, br, tr, tl]`, so edge 0 is the bottom (bl → br) and edge 2 the top (tr → tl). A **patch** at a corner = a `notch` on that edge (offset 0 at the edge's start, or `len − width` at its end, so the existing open-corner rule makes it a clean corner notch; width `patchNotchWidth`, depth `patchNotchDepth`, radius `validation.notchMinRadiusTicks`) plus a `hole` of `patchHoleDiameter` at (`patchHoleX`, `patchHoleY`) in from that corner. Feature ids: `patch-1…` (prices as `notch:patch`), `lock-1` (`notch:lock`), holes `h1…`.

| Element                        | Glass prep                                                                                                                           | BOM (SYNTHETIC SKUs)                                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| door                           | patch at the bottom and top pivot-side corners; lock patch at the bottom lock-side corner when `lock`; 2 pull holes on the lock side | `GENERIC-PATCH-BOTTOM`, `GENERIC-PATCH-TOP`, `GENERIC-FLOOR-SPRING` or `GENERIC-FLOOR-PIVOT`, `GENERIC-PATCH-LOCK` + `GENERIC-FLOOR-KEEPER` when `lock`, `GENERIC-PULL-PAIR`; `GENERIC-TOP-PIVOT` when there is no transom |
| transom                        | a patch at each bottom corner above a door's pivot edge; one `h` hole at each end that meets a sidelite                              | `GENERIC-PATCH-TRANSOM` per pivot above; `GENERIC-PATCH-CORNER` per sidelite end                                                                                                                                           |
| fixed lite next to the transom | one hole in the top corner the corner patch clamps                                                                                   | —                                                                                                                                                                                                                          |
| fixed lite, transom top        | —                                                                                                                                    | `u-channel`: `GENERIC-U-CHANNEL` (top + bottom per lite, top per transom, `lengthTicks` = glass width); `clamps`: `GENERIC-GLASS-CLAMP` × the clamp rule's band for the edge, top and bottom                               |
| fin                            | —                                                                                                                                    | `GENERIC-FIN-CLAMP` × the clamp rule's band for the fin height                                                                                                                                                             |
| slider                         | —                                                                                                                                    | `GENERIC-SLIDE-TRACK` (`lengthTicks` = 2 × glass width), `GENERIC-SLIDE-CARRIER` × 2, `GENERIC-FLOOR-GUIDE`, `GENERIC-FLUSH-PULL`                                                                                          |

A door's pivot edge must sit at a transom end (`PIVOT_MID_TRANSOM` otherwise: a centre pivot needs a fitting this module does not model). Ratings: `min(patchRating, closer === 'floor-spring' ? floorSpringRating : freePivotRating)` per door; sliders are checked here with `doorWeightGrams` against `sliderRatingGrams` (`SLIDER_TOO_HEAVY`). Scene fittings: `patch` boxes at each patch, `handle` at the pull centre, `clamp` per clamp.

SAMPLE lines added to `SAMPLE_BOOK` (`TODO(real-data)`: never quote from them): glass `clear|6096`; processes `notch:patch`, `notch:lock`; hardware each SKU above (each), `GENERIC-U-CHANNEL` and `GENERIC-SLIDE-TRACK` by the lin ft.

- [ ] **Step 1: Write the failing tests**

```ts
it('the exit door gets 2 patch notches, a lock notch and 5 holes; the BOM matches the table', () => {
  const r = fit(DOOR_2_SIDELITES_TRANSOM);
  expect(r.panels.find((p) => p.id === 'd1')?.features.map((f) => f.id)).toEqual([
    'patch-1',
    'h1',
    'patch-2',
    'h2',
    'lock-1',
    'h3',
    'h4',
    'h5',
  ]);
  expect(r.bom).toContainEqual({ sku: 'GENERIC-FLOOR-SPRING', qty: 1, panelId: 'd1' });
  expect(r.bom).toContainEqual({ sku: 'GENERIC-PATCH-TRANSOM', qty: 1, panelId: 'transom' });
  expect(r.bom).toContainEqual({ sku: 'GENERIC-PATCH-CORNER', qty: 2, panelId: 'transom' });
});
it('pivot right moves the patches to the right-hand corners (open-end notches)', () => {
  /* offset = 36" − 1 1/2" on edge 0 */
});
it('1/2" and 3/4" glass: every template hole passes HOLE_TOO_CLOSE_TO_EDGE and HOLE_TOO_SMALL', () => {
  /* validate() on the fitted panels */
});
it('rating = min(patch 88 kg, floor spring 300 kg); a 3/4" 42" × 95 9/16" door (123321 g) → DOOR_TOO_HEAVY (Review Focus 6)', () => {
  /* validate(panels, { hingeRatingGrams: r.ratings, … }) */
});
it('the exit door weighs 61620 g and passes', () => {
  /* doorWeightGrams */
});
it('U-channel: s1 gets { GENERIC-U-CHANNEL, qty 2, lengthTicks 241808 }; clamps: 3 + 3 on a 59 7/8" lite', () => {
  /* … */
});
it('a pair pivoting on the meeting edge → PIVOT_MID_TRANSOM', () => {
  /* … */
});
it('toPricingInput(SAMPLE_BOOK) prices every entrance SKU and process: no MISSING_PRICE', () => {
  /* priceDesign(...).warnings has no MISSING_PRICE */
});
// render/scene3d/build.test.ts
it('a patch fitting is a 6.5" × 2" box named fitting:patch:<panel>:<i>', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/entrance/fittings.test.ts packages/render/src/scene3d` → FAIL.
- [ ] **Step 3: Implement.** Shower and flat-glass goldens must not move (the SPI change is additive).
- [ ] **Step 4: Run** the same command + `pnpm exec vitest run packages/core packages/render packages/pricing` → PASS.
- [ ] **Step 5: Commit** — `git add packages && git commit -m "feat(entrance): patch fittings as notches and holes, pivots, locks, pulls, channels, clamps, tracks; door ratings; 3D patch box; SAMPLE prices"`

### Task 19: Scene, templates, module, golden hashes, registry and the merged rules

**Files:**

- Create: `…/entrance/{scene.ts,templates.ts,module.ts,module.test.ts,scene.test.ts,__golden__/entrance.json}`, `packages/render/src/scene3d/entrance.test.ts`
- Modify: `packages/core/src/design-modules/{registry.ts,rules.ts,index.ts}` (`entrance: entranceModule`; `DESIGN_DEFAULT_RULES.params` += `ENTRANCE_DEFAULT_RULES.params`; export `EntranceInput`, `ENTRANCE_DEFAULT_RULES`)

**Interfaces:**

- Consumes: Tasks 16–18, `validate`, `dedupe` (`../shower/module.js`), `resultHash`, `nonIntegers` (`../shower/fixtures.test-support.js`).
- Produces:

```ts
export const entranceModule: DesignModule<EntranceInput>; // id 'entrance', version 1
export function entranceScene(
  panels: readonly PlacedPanel[],
  input: EntranceInput,
  fittings: ReadonlyMap<string, readonly SceneFitting[]>,
  rules: RuleSet,
): { readonly scene: SceneGraph; readonly plan: PlanView };
export const ENTRANCE_TEMPLATES: readonly Template<EntranceInput>[];
```

Scene: panels stand on the z = 0 glass line at (x, y), translations in inches. A door gets `hinge.axis = [(s, 0), (s, h)]` with `s = pivotSetback` from its pivot edge (panel-local), `swingDeg` −90 (pivot left) or +90 (right), so `setDoorSwing` swings it about the pivot. A fin is turned 90° about the vertical (exact 0/±1 matrix entries) at its joint, inside = +z. A slider sits `sliderOffset` in front; its track is a `rail` (`role: 'track'`). Plan: one segment per panel; fins perpendicular; the transom is omitted from the plan (it is above the doors). Labour (SYNTHETIC): `entrance.install.door` 120 min, `.fixed` 60, `.transom` 60, `.fin` 45, `.slider` 90.

Templates (SYNTHETIC sizes, `TODO(real-data)`: the owner's usual jobs): `door-2-sidelites-transom` (the exit case), `single-door` (36 1/4" × 84", no transom, free pivot), `pair-doors-transom` (120" × 108", door height 84"), `office-front-door` (fixed | door | fixed, 144" × 96", clamps), `storefront-fins` (3 fixed lites 144" × 120" with 2 inside fins 12" deep, clamps), `sliding-partition` (fixed | 36" slider, 96" × 96").

`solve` = `layoutRun` → `sizePanels` → `fitHardware` → `validate(panels, { rules, hingeRatingGrams: ratings, requiredMeasures: [], measures: [] })` → `entranceScene`, diagnostics de-duplicated in that order (measures were already checked in Task 16).

- [ ] **Step 1: Write the failing tests**

```ts
it.each(ENTRANCE_TEMPLATES.map((t) => t.id))(
  'golden: template %s has no errors and its pinned hash',
  (id) => {
    const r = solveById('entrance', template(id).input, {
      rules: ENTRANCE_DEFAULT_RULES,
      catalog: EMPTY,
      units: 'imperial',
    });
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(resultHash(r)).toBe(GOLDEN.hashes[id]); // pin the printed hashes on the first green run
  },
);
it('the golden file pins exactly the six templates at the module version', () => {
  /* as flat-glass */
});
it('DESIGN_DEFAULT_RULES gives every entrance, shower and flat-glass template the same hash as its own defaults', () => {
  /* … */
});
it('integers only, except scene transforms', () => {
  /* nonIntegers({ ...r, scene: { panels: [] } }) */
});
it('entrance solve sources use no engine-dependent Math functions', () => {
  /* the flat-glass source scan, on this folder */
});
it('fuzz: solveById never throws and no glass is larger than the opening', () => {
  /* fast-check, 300 runs */
});
it('scene: d1 swings about x = 2 5/8"; the fin is turned 90° (transform entries 0/±1)', () => {
  /* … */
});
// packages/render/src/scene3d/entrance.test.ts (core may not import render)
it("roadmap exit: the exit template's DXF has 4 CUT outlines; buildScene has door:d1 with 3 fitting:patch boxes", () => {
  /* solveById('entrance', …) → writeDxf + buildScene */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/` → FAIL (`entrance` is not registered).
- [ ] **Step 3: Implement**; add `'entrance'` to `DESIGN_MODULES` and its type; pin the hashes.
- [ ] **Step 4: Run** the same command + `pnpm exec vitest run packages/render` → PASS, shower and flat-glass goldens unchanged; `packages/core` coverage ≥ 90%.
- [ ] **Step 5: Commit** — `git add packages && git commit -m "feat(entrance): module, six templates with pinned hashes, 3D scene with pivot swing, plan, merged default rules"`

### Deviations (Tasks 16–19, branch `p6-laneE-entrance-core`)

- Every hand-calc above holds exactly in tests: sidelites 241808 × 875792 (29 3/4" × 107 3/4"), door 292608 × 679196 (36" × 83 9/16"), transom 292608 × 194056 (36" × 23 7/8"), exit door 61 620 g; the 3/4" × 42" × 95 9/16" door weighs 123 321 g against the 88 kg patch rating; pair transom 586232, sidelites 192532; slider 311808 × 764608; fin 96520 × 875792. None needed correcting.
- A 0 measure is `MEASURE_MISSING` (the schema requires every measure). Given widths over the opening are `OPENING_TOO_NARROW` (every fixed slot dropped; doors and sliders keep their asked width, so `DOOR_TOO_WIDE` still shows); `WIDTHS_DONT_FILL_OPENING` is only for a run short by more than the tolerance.
- A door height above the head sizes the door to the head; the transom is clamped inside the wall gaps when the run is over-full (both found by the fuzz test).
- The lock patch uses the patch notch and hole. Pull holes sit at centre − ⌊spacing/2⌋ and + spacing. A corner patch is a hole 3 1/2" × 2" in from the transom's top end corner plus one in the sidelite's adjoining top corner; its 3D box is on the transom. Patch boxes sit at their hole centres.
- Fins stand on the joint's centre line, their glass edge a joint gap off the glass line; fin clamps are drawn along that edge. Plan y is −z as in the shower plan, so inside fins run to −y. A slider hangs at z = +`sliderOffset`; its track runs 2 × the glass width from the glass's left edge (park right) or one glass width left of it (park left), at the glass top.
- Result panels keep `PlacedPanel`'s integer `kind`, `x` and `y` (`DesignResultSchema` is a loose object). Labour codes are `entrance.install.<kind>`. `action` (single/double) is stored only.
- SAMPLE prices: `pricing` may not import `design-modules` (dependency-cruiser `pricing-core-folders`), so `pricing/src/sample-book.test.ts` checks the 17 SKUs (U-channel and slide track by the lin ft), `clear|4064`, `clear|6096`, `notch:patch`, `notch:lock`, `hole:upto-1in` and edgework, and `entrance/module.test.ts` pins the templates' SKU set to the same list. The solved-template `priceDesign` check belongs in Task 20's api price test.

---

## Lane F: entrance web and parity

### Task 20: The entrance designer page, api parity and cross-engine hashes

**Files:**

- Create: `apps/web/src/features/design/{EntranceDesignerPage.tsx,entrance-form.ts,entrance-form.test.ts}`, `apps/web/src/routes/entrance.test.tsx`
- Modify: `apps/web/src/router.tsx` (`designs/entrance` with `?template=`, `designs/entrance/$designId`), `features/design/DesignsPage.tsx` (label "Entrance & partition"), `mocks/design-handlers.ts` (accept `entrance`), `apps/web/e2e/shower-parity.spec.ts` (entrance templates in the module loop), `apps/api/src/modules/design/parity.test.ts` (entrance templates through the CpuPool)

**Interfaces:**

- Consumes: `DESIGN_MODULES.entrance.templates()`, `ENTRANCE_DEFAULT_RULES`, `useLiveSolve`, `Viewer3D` (door swing), `drawPanelSvg`, `drawPlanSvg`, `drawElevationSvg`, `Diagnostics`, `PricePanel`, `designApi`, `downloadDxf`, `parseLength`, `formatMeasured`, `formatCut`.
- Produces:

```ts
export interface EntranceField {
  readonly key: string;
  readonly label: string;
  readonly ticks: number | undefined;
  readonly optional: boolean;
}
export function fieldsOf(input: EntranceInput): readonly EntranceField[]; // 'opening.width', 'opening.height', 'transom.doorHeight', 'elements.1.widthTicks', 'fins.0.depthTicks'
export function setField(
  input: EntranceInput,
  key: string,
  ticks: number | undefined,
): EntranceInput;
export function addElement(
  input: EntranceInput,
  kind: EntranceElement['kind'],
  at: number,
): EntranceInput; // ids f1/d1/sl1 … (next free)
export function EntranceDesignerPage(): JSX.Element;
```

The page follows `ShowerDesignerPage`: templates, the opening measures in the install's units with an approximate toggle, the element strip (add, remove, move left/right; per element width or "share the rest"; a door's pivot side, closer, single/double action and lock), transom on/off with its door height, fins, fixing, glass thickness (1/2", 3/4"), live solve, 3D with "Open doors", elevation and plan drawings, one SVG per panel, cut list, hardware, diagnostics, price, Save (POST then PUT with `version` and `clientHash`; 409 → "Changed elsewhere — reload"), DXF download.

- [ ] **Step 1: Write the failing tests**

```ts
it('fieldsOf/setField round-trip opening.width; addElement inserts d2 after d1', () => {
  /* … */
});
it('door + 2 sidelites + transom template → cut list 29 3/4" × 107 3/4" ×2, 36" × 83 9/16", 36" × 23 7/8"', async () => {
  /* render the route with MSW */
});
it('typing a 44" door width shows DOOR_TOO_WIDE and blocks nothing else', async () => {
  /* … */
});
it('parity: every entrance template solved in the CpuPool has the core golden hash', async () => {
  /* apps/api parity.test.ts */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/design/entrance-form.test.ts src/routes/entrance.test.tsx && pnpm --filter @openglazier/api exec vitest run src/modules/design/parity.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same commands, then `pnpm --filter @openglazier/web e2e:docker -- shower-parity.spec.ts` → PASS in Chromium, Firefox and WebKit.
- [ ] **Step 5: Commit** — `git add apps && git commit -m "feat(web): /designs/entrance designer with live solve, 3D pivot swing, drawings, price and save; entrance parity in every engine"`

### Deviations (Task 20, branch `p6-laneF-entrance-web`)

- The page is built on `designer-shell.tsx` like shower and flat-glass, with ENTRANCE_DEFAULT_RULES for an unsaved design (the merged rules give the same hashes). Field keys are as specified; a slider's is `elements.<i>.clearWidthTicks`. Adding, removing or moving an element drops typed text (the keys renumber), and removing one drops the fins at its joint.
- Door swing reuses `Viewer3D`/`setDoorSwing` unchanged; the button says "Open doors" when there are several. Sliders do not slide: the scene has no slide axis and render has no helper for one, so it is left out.
- `e2e/entrance.spec.ts` is a one-test smoke (exit template cut list, 3D, door opens, screenshots); Task 21 extends it.
- The api price test (`apps/api/src/modules/design/price.test.ts`) prices all six solved templates against the SAMPLE book: no MISSING_PRICE, sell = cost × 1.5.
- Owed render fix: `drawPanelSvg` text is 1/20 of the panel's larger side, lines 1/16 of that, and the viewBox (with width/height) holds every label. Holes are numbered on the glass and listed with the edgework (beside a tall panel, under a wide one), because patch holes sit too close for callouts. Dimension text is filled, not outlined.
- The exit template's DXF is a golden (`render/src/dxf/__golden__/entrance-door-2-sidelites-transom.dxf`), so `scripts/dxf-audit.sh` and CI audit it; every entrance template round-trips through readDxf.

---

### Task 21: End-to-end (mock and real) and the phase exit check

**Files:**

- Create: `apps/web/e2e/{procurement,entrance}.spec.ts`, `apps/web/e2e-real/phase6.spec.ts`
- Modify: `docs/roadmap.md` (Phase 6 exit ticks, only if they hold)

- [x] **Step 1: Write the failing tests**

```ts
// e2e/entrance.spec.ts (MSW, desktop + phone)
test('door + 2 sidelites + transom → 4 cut-list rows, 3D canvas, Open doors, DXF download with 4 CUT outlines', async ({
  page,
}) => {
  /* … */
});
// e2e/procurement.spec.ts (MSW)
test('accepted quote → New PO → Send disabled → tick 3 boxes → Send → Receive all → dashboard install-ready lists the job', async ({
  page,
}) => {
  /* … */
});
// e2e-real/phase6.spec.ts (real api, Postgres, Caddy, Chromium)
test('PO from an accepted quote: send refused without the self-check, sent with it; receiving all lines flips the job to Awaiting install', async ({
  page,
  request,
}) => {
  /* … */
});
test('the PO PDF is a real PDF and the PO DXF starts with the DXF header', async ({ request }) => {
  /* %PDF-; "SECTION" */
});
```

- [x] **Step 2: Run them to verify they fail** — `pnpm --filter @openglazier/web e2e:docker` and `pnpm e2e:real` → FAIL on the new specs.
- [x] **Step 3: Fix what the e2e finds** in the task that owns the code; record it under a Deviations heading in this plan.
- [x] **Step 4: Run everything**

Run: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build && bash scripts/dxf-audit.sh && pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real`
Expected: all exit 0. Add the entrance exit template's DXF to the audited goldens (`packages/render/src/dxf/__golden__/entrance-door-2-sidelites-transom.dxf`) so ezdxf checks it.

Then check the roadmap's Phase 6 exit criteria:

- every automatic status has a fixture (Tasks 1, 2);
- a PO can't be sent until the self-check is ticked, or while any line comes from an approximate measure (Task 10 + e2e:real);
- receiving all lines flips "materials ready" (Tasks 2, 10 + e2e:real);
- entrance: door + 2 sidelights + transom gives the hand-calculated sizes, with 3D (Tasks 17, 19, e2e);
- **manual, by the owner:** send one real order's DXF to the fabricator and confirm it opens in their software. Record the result (software name only) in the roadmap when the owner reports it; it does not block the merge.

- [x] **Step 5: Commit** — `git add apps/web packages/render docs/roadmap.md && git commit -m "test(e2e): phase 6 entrance designer and PO flow (mock and real), PO PDF and DXF"`

### Deviations (Task 21, branch `p6-T21-e2e-exit`)

- `e2e-real/phase6.spec.ts` uses the exit entrance template (not a shower): the browser's save keeps the api's hash, then a job with an accepted quote for it gets its PO through the job page. Setup (customer, job, item, quote, send) goes through the api with the CSRF header; the customer accepts in a fresh browser. Pencil edges make the lines stale without moving a cut size; send answers `PO_LINE_STALE` and Refresh re-pins every line. An install work order is issued and completed, so the dashboard moves the job from Ready to install to Ready to invoice.
- The PO and WO PDFs are fetched from their links' `href` (both `target=_blank`): headless Chromium downloads an inline PDF from a popup before a listener on the new tab sees it. The PO PDF names the job and supplier, not the customer.
- Hardware PO lines store their cut length (`po_lines.length_ticks`, migration `0007b_po_line_length`; `PoLineDraft.lengthTicks`), so refreshing one SKU in several lengths keeps its own length; a SKU the design has in only one length follows that length when the design changes (api and mock). A multi-length SKU whose length changed answers `422 PO_LINE_STALE` (remove the line) rather than guess.
- `companyToday`/`todayIn` live once in `apps/api/src/shared/today.ts`; the procurement and sales copies are gone. Its test uses `America/Regina`. The other tests naming `America/Edmonton` only store it or use times that are the same date at UTC−6 and −7.
- `JobCosting.actualMarginBp` is null until something is received (procurement.md v1.2), so the panel shows "—" instead of +100%.
- Phone: the PO lines and job items tables keep their first column sticky and always show the scrollbar (`apps/web/src/sticky.ts`); the mock e2e checks that the last button scrolls into view with the first cell still on screen.
- The WO prints plan and elevation one under the other (each the page width, at most 4.5" tall) instead of side by side, so the elevation's labels are readable; `h2` no longer ends a page. `drawPanelSvg` labels were checked in a real PO PDF rendered to PNG and needed no change.

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
bash scripts/dxf-audit.sh && pnpm --filter @openglazier/api test:pdf && pnpm e2e:real
```

Expected: exit 0, `packages/core` and `packages/pricing` coverage ≥ 90%. Then run `ponytail:ponytail-audit` for the phase and push.

## Open questions for the owner (none block the build)

1. Which patch-fitting line do you install (manufacturer, dormakaba Universal/MUNDUS, another)? Can you send its glass fabrication template? It replaces the SYNTHETIC corner notch and hole positions, the 88 kg door rating and the 2 5/8" pivot setback.
2. Which floor closer or pivot do you fit, and what floor clearance and door-edge gaps does your fabricator use? Today: 5/16" floor, 1/8" door edges, walls and joints.
3. Do you build transoms only over the doors (sidelites full height), or also full-width transoms over the sidelites? Only the first is modelled.
4. For glass fins: what depth and fixing (clamps, patch, silicone) do you use, and do you need the depth checked against anything, or is it your call per job?
5. For sliding partition doors: which track system, and do you mount it to the wall, the ceiling or the glass? Today it follows dormakaba MUTO wall-mounted numbers.
6. On a purchase order, what do you want the three self-check lines to say? Today: "Drawings confirmed", "No approximate measures", "Quantities checked".
7. Which custom job statuses do you use today (for example "Waiting on builder")? They become seed suggestions.
