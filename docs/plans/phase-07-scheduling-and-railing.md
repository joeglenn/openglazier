# Phase 7: Scheduling and the Railing Designer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** the owner books measure, install and service visits for Phase 6 work orders on a drag-and-drop calendar with crew lanes, conflict and travel warnings, customer confirmation by link and a phone calendar feed; and designs glass railings, balustrades and pool fences (base shoe, standoff, spigot, post-and-clamp; caps and handrails; stairs; corners; gates) with interactive 3D and code-clause warnings.

**Architecture:** Two halves that share nothing but contracts.

- **Scheduling.** A new CRUD context `apps/api/src/modules/scheduling/` (`routes.ts` + `service.ts` with Prisma, spec §2.1) owns crew members, blocked time, visits and the calendar feed. A **visit is a booking of a work order** (`visits.work_order_id NOT NULL`); its kind is the WO's kind (`measure` / `install` / `service`). Times are UTC instants (`timestamptz`); every conversion to and from the company timezone happens in Node/browser with `Intl` through one pure helper in `packages/contracts/src/zoned.ts`, never in SQL. Conflicts (double-booked crew, blocked time, too little travel time, glass not arrived) are **warnings computed by a pure `findConflicts`** in `packages/contracts`, so the api and the MSW mock agree (the `jobStatus` precedent). Travel time comes from a `RoutingService` port (OpenRouteService adapter + straight-line fallback, spec §2.4). Customer confirmation reuses the quote portal's token pattern (`portal_tokens`, `subject_kind = 'visit'`). The phone feed is one tokenised read-only ICS (`subject_kind = 'calendar'`). Reminders are pg-boss jobs sent in the visit's transaction with `startAfter`, handled by the existing log-only `email.send` worker until Phase 9. The run sheet (F10) is a new `packages/documents` template printed by the existing `PdfRenderer`.
- **Railing designer.** A `railing` design module in `packages/core/src/design-modules/railing/`, built like entrance: pure stages, integers only, `toTicks` for every computed length, SYNTHETIC rule params with cited sources, pinned template hashes, module version 1, browser/server parity. Stair rakes are entered as **rise and going in ticks**, so a raked panel is a parallelogram computed with `× ÷` only (no trig); plan corners use the shower scene's snapped `headingOf` (exported, not copied). Code requirements are **warnings that cite the clause** (never errors, never legal advice). Caps and base shoes are cut-to-length `BomLine`s carrying a mark and mitre angles; the plan view labels each run with the same mark. DXF, drawings, 3D, pricing and PO lines use the existing paths with four additive SPI fields.

**Tech Stack:** TypeScript strict, zod 4, Fastify 5, Prisma 6 + Postgres 16, pg-boss 12, Piscina, `puppeteer-core` (existing pool), React 19 + Mantine 9 + TanStack Router/Query, MSW, three.js (existing viewer), Vitest + fast-check, Playwright. **One new dev dependency:** `ical.js` in `apps/api` `devDependencies` (validates the feed, roadmap exit). No calendar, drag-and-drop, date or map library: the calendar is CSS grid + native HTML5 drag and drop + `Intl`.

**Spec:** [`../spec.md`](../spec.md) §1.1 rows D9, D14, D17 (railing 3D); §1.4 rows S1, S2, S3, S4, S5, S6, S8, S9 (ICS); §1.5 row F10; §2.3 (`scheduling`); §2.4 (`RoutingService`, state machine for visits, optimistic `version`); §2.6 (design engine); §3 (scheduling tables); §4 (reminders, `email` queue); §5; §6 items 4–5 (public allowlist, portal links). Roadmap: [Phase 7](../roadmap.md#phase-7-scheduling-and-railing-designer). ADRs 001, 004, 005, 011, 012.

**Base:** `origin/main` at `62f895c` or later. On main and used as-is: `portal_tokens` + `hashToken`/`mintToken`/`portalUrl`/`baseUrl` (`modules/sales/application/links.ts`), `findToken` (`sales/application/portal.ts`), `PUBLIC_ROUTES` (`shared/http/auth-hook.ts`), `JobQueue.send(tx, …, { startAfter, singletonKey })`, the log-only `email.send` worker (`main.ts`), `work_orders` + `WO_KINDS`/`WO_STATUSES`/`WorkOrderSchema`, `jobProgress()` (`materialsReadyAt`), `addEntry`, `companyBranding`, `todayIn`, `longDate`/`calendarDate`/`layout`/`esc` (`packages/documents`), `PdfRenderer`, `crm` sites with `lat`/`lng`, `instance_settings` jsonb settings pattern, `DESIGN_DEFAULT_RULES`, `validate`, `doorWeightGrams`, `dedupe`, `paramTicks`/`ruleMissing`, `MeasureInput`, `resultHash`, `nonIntegers`, `buildScene`/`setDoorSwing`, `drawPanelSvg`/`drawPlanSvg`/`drawElevationSvg`, `writeDxf`/`readDxf`, `toPricingInput`/`priceDesign`/`poLinesFromDesign`, `designer-shell.tsx` (`useDesignDraft`, `Views`, `CutList`, `ResultColumn`, `SaveBar`), `useLiveSolve`, `buildDbTestApp`/`completeSetup`/`createRecordingJobQueue`. `ModuleId` already includes `'railing'`; `DESIGN_MODULES` does not.

## Global Constraints

- Single user (spec §0.2). **Crew members are resources, not users** (owner decision for this phase): a name and a colour, no login, no email, no permissions. A visit lists 0…10 crew member ids. Crew members are deactivated, never deleted.
- **Time:** stored as UTC `timestamptz`; the API speaks ISO instants with an offset. Calendar days, "today", week ranges and run-sheet dates are company-timezone dates (`company_profile.timezone`). Convert only with `zonedToUtc`/`zonedParts` (`packages/contracts/src/zoned.ts`, `Intl.DateTimeFormat`). **Never** use SQL `AT TIME ZONE` or `::date` on instants (Postgres bundles its own tzdata, which may disagree with Node's ICU), and **never hard-code an offset in code or tests**: tzdata 2026c moved Alberta (`America/Edmonton`) to permanent UTC−6 from 2026-11-01, so its offset depends on the runtime's tzdata ([IANA 2026c](https://ianaftp.vip.icann.org/time-zones/releases/2026c), [PostgreSQL tzdata 2026c note](https://www.postgresql.org/message-id/E1wqY5T-00000001Mv8-0Sp9%40gemulon.postgresql.org)). Tests derive expected instants through `Intl` (round trips) and fix the clock with an instant.
- Visits are half-open `[startsAt, endsAt)`, 1 minute to 16 hours, on 15-minute steps in the UI (any minute in the API). Two visits that touch (11:00 end, 11:00 start) do not overlap.
- **Conflicts warn, never block** (spec S8 "warn, don't block"): a save always succeeds and returns `conflicts[]`; the calendar draws them red.
- Lengths are integer ticks of 1/8128" (`TICKS_PER_INCH = 8128`, `TICKS_PER_MM = 320`). A computed length enters a design result only through `toTicks(v, 'down' | 'up' | 'nearest')`: glass and cut-to-length hardware round `down`, clearances `up`, positions `nearest`. Cut sizes print with `formatCut` (down).
- `resultHash` must be equal in every JS engine. Railing solve code uses only `+ − × ÷`, `Math.sqrt`/`Math.floor`/`Math.ceil`/`Math.min`/`Math.max`/`Math.abs` (the entrance source scan, applied to `railing/`). Plan headings come from `headingOf` exported from `shower/scene.ts` (snapped cos/sin, exact at multiples of 90°). Results hold integers only, except scene `transform` entries (inches).
- Railing code checks are `warning` diagnostics whose message names the clause and ends with "Check with the authority having jurisdiction." Every code number is a rule param (Settings → Design rules), labelled `SYNTHETIC` with `TODO(real-data)` until the owner confirms it; the designer states requirements, it does not certify compliance. Only things that cannot be built (no panel fits, a gate with nothing to hang on) are `error`s.
- Money is `Money` (integer cents, CAD), half-up on the magnitude. No money is computed in this phase except through the existing pricing paths.
- Every editable aggregate carries `version`; a stale write is `409 CONFLICT`. Visit writes send the visit's `version`.
- Public routes (appointment page, calendar feed) answer one `404` for every bad, expired or revoked token, show PII only after the token check, and are rate-limited like the quote portal (60/min reads, 10/min writes per IP). The feed exposes customer names and addresses to whoever holds its URL: it is revocable and rotatable in Settings, and its token is stored hashed.
- Audit (G4) is untouched: visits are not money or documents. Customer and owner actions on visits are diary entries on the WO's job.
- Contract first: Task 1 writes `docs/contracts/scheduling.md` (v1) + zod before any route; `design.md` v1.4 adds `"railing"`. `contract.test.ts` hits every route; MSW mocks refuse what the api refuses.
- Migration: **`0008_scheduling`** (one migration, written by lane 0 in Task 2). The railing module needs no table. Phase 8 takes `0009_*`.
- Every SYNTHETIC value is labelled `SYNTHETIC` with a `TODO(real-data)`; sources are in [Railing code and hardware research](#railing-code-and-hardware-research-cited).
- The repo is public: docs, fixtures and tests name no person, host or private address; use `example.com`. The travel-time contract test uses two public civic coordinates only.
- Gate after every task: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck` (and `pnpm -w build` before reporting). 90% coverage on `packages/core` and `packages/pricing`. Run `pnpm --filter @openglazier/api exec prisma generate` after every rebase before lint.
- Integrator-owned files touched (smallest edit, call out in the report): `apps/api/prisma/schema.prisma` (one contiguous block + one back-relation line on `WorkOrder`), `apps/api/src/app.ts` (route registration), `apps/api/src/main.ts` (`email.send` handler), `apps/api/src/config.ts` (`ORS_API_KEY`, `ORS_BASE_URL`), `apps/api/src/contract.test.ts` (one `describe` before `covers every route`), `apps/api/src/shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += 4), `apps/api/src/shared/jobs/queues.ts` (`email.send` payload union), `packages/core/src/design-engine/spi.ts` (additive fields), `apps/web/src/router.tsx`, `apps/web/src/Shell.tsx` (nav), `apps/web/src/routes/coming-soon.tsx` (drop `schedule`), `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts` (handler lists), `docs/roadmap.md`, `docs/spec.md` (rows S1, S2, §3 scheduling, IN-4: done in this plan's branch).

## Review Focus

1. **A visit dragged across the timezone change or a DST boundary.** Expected: the dropped local date and time is what is stored (`zonedParts(startsAt, tz)` equals the drop target) and the duration in minutes is unchanged; no test hard-codes `-06:00`/`-07:00`. Test in Task 3 (round trip over every 15 minutes of 2026-10-31…2026-11-02 and 2027-03-13…2027-03-15 in `America/Edmonton`, `America/Toronto` and `America/Regina`) and Task 10.
2. **The customer confirms a time that the owner has just moved.** Expected: confirm sends the `startsAt` the page showed; a mismatch is `409 APPOINTMENT_CHANGED`, nothing changes, the page reloads with the new time. Rescheduling a `CONFIRMED` visit returns it to `SCHEDULED` (the same link asks again). Test in Task 7.
3. **A reminder for a visit that moved or was cancelled.** Expected: each (visit, start) pair queues one job (`singletonKey visit.reminder:<id>:<startsAt>`); the handler re-reads the visit and logs only when it still starts at that instant and is not cancelled and its WO is schedulable. A visit less than `reminderHoursBefore` away gets `startAfter = now`; a past one gets none. Test in Task 7.
4. **Back-to-back visits at two sites.** Expected: required gap = drive minutes (ORS, else straight line) + `travelBufferMinutes`; 09:00–11:00 at A then 11:00 at B 30 km away (49 min straight-line + 15) → `TRAVEL_TOO_SHORT` "0 min between visits, 64 needed"; starting at 12:04 → none; at 12:03 → warning. Same site → no travel check. A site without coordinates → buffer only, and the message says the drive time is unknown. Test in Tasks 3 and 6.
5. **A leaked or stale calendar feed URL.** Expected: rotating revokes the old token at once (`404`), the URL is shown once, and the feed omits cancelled visits and visits of cancelled or completed-before-the-window WOs. ICS lines are CRLF, folded at 75 octets without splitting a UTF-8 character, and text escapes `\ ; ,` and newlines; `ical.js` parses it back to the same values. Test in Task 8.
6. **Guard height just under the code value.** Expected: 42" (341 376 ticks) and 42 1/8" (342 392) are below 1070 mm (342 400) → `GUARD_TOO_LOW` citing NBC 9.8.8.3(1); 42 1/4" passes. 35 3/8" (287 528) on a dwelling stair is below 900 mm (288 000); 35 7/16" (288 036) passes. Test in Task 16.
7. **A stair panel's rake.** Expected: a 49 1/8" panel on a 7/11 rake has its top and bottom edges offset by `floor(399288 × 56896 / 89408)` = 254 092 ticks; its cut size is 49 1/8" × 65 3/4" (bounding box, rounded down), the same in Chromium, Firefox and WebKit. The cap along the 99" rake is `floor(√(804672² + 512064²))` = 953 785 ticks (117 5/16"). Test in Tasks 15 and 18.
8. **A gate with nothing to hang on, or too heavy.** Expected: a gate whose hinge side is a free end → `GATE_HINGE_UNSUPPORTED` (error, no hinges in the BOM); a 1/2" × 980 × 1750 mm gate weighs 54 451 g and passes the SYNTHETIC 80 kg hinge pair; at 40 kg it is `DOOR_TOO_HEAVY`. Test in Task 15.

---

## Railing code and hardware research (cited)

What the module checks and models, and where its SYNTHETIC defaults come from. **None is owner-confirmed; none is legal advice.** Every value is a rule param the owner can edit. `TODO(real-data)`: the owner's railing lines and the authority having jurisdiction replace them.

**Code (Alberta):** the National Building Code – 2023 Alberta Edition, based on NBC 2020, is in force from 2024-05-01 ([Alberta Regulation 5/2024](https://www.kings-printer.alberta.ca/documents/Regs/2024_005.pdf)). Clause numbers below are NBC 2020 Division B Part 9.

- **Guard heights, 9.8.8.3:** "(1) Except as provided in Sentences (2) and (3), all guards shall be not less than 1 070 mm high. (2) All guards within dwelling units … shall be not less than 900 mm high. (3) Exterior guards serving not more than one dwelling unit …" (900 mm where the walking surface is not more than 1 800 mm above the ground) ([NRC, NBC 2020 9.8.8](https://nrc-publications.canada.ca/eng/view/ft/?id=adf1ad94-7ea8-4b08-a19f-653ebb7f45f6)). Guards on stairs are measured vertically from the line through the nosings (Note A-9.8.8.3). Params: `railing.code.guardHeightTicks` 342 400 (1070 mm), `railing.code.guardHeightDwellingTicks` 288 000 (900 mm), `railing.code.stairGuardHeightTicks` 288 000 (900 mm; `TODO(real-data)`: confirm the stair sentence for the owner's jobs). The input's `location` (`other`, `interior-dwelling`, `exterior-dwelling-low`) picks the level-run value; raked runs use the stair value except at `other`.
- **Openings, 9.8.8.5(1):** "openings through guards shall be of a size that prevents the passage of a spherical object having a diameter of 100 mm" ([NRC](https://nrc-publications.canada.ca/eng/view/ft/?id=fbb47c66-fcda-4d5b-a045-882dfa80ab0e)). Param `railing.code.sphereTicks` 32 000 (100 mm). Checked against every designed gap: panel joints, wall and corner gaps (a corner's opening is 2 × the corner gap), gate hinge and latch gaps, and the gap under the glass.
- **Loads, 9.8.8.2 / Table 9.8.8.2:** guards resist the tabulated specified loads ([NRC](https://nrc-publications.canada.ca/eng/view/ft/?id=adf1ad94-7ea8-4b08-a19f-653ebb7f45f6)). **Not checked:** a structural result belongs to the system's engineering or evaluation report. Every railing design carries one `info` diagnostic `LOADS_NOT_CHECKED` saying so.
- **Climbing, 9.8.8.6:** applies where the drop exceeds 4.2 m (no member, attachment or opening between 140 mm and 900 mm that facilitates climbing; [NRC guide](https://publications.gc.ca/collections/collection_2024/cnrc-nrc/NR24-28-3-2015-eng.pdf)). Frameless glass has no such members; not modelled.
- **Glass in guards, 9.8.8.7:** "safety glass of the laminated or tempered type conforming to CAN/CGSB-12.1" ([NRC](https://nrc-publications.canada.ca/eng/view/ft/?id=cbd245df-bc91-4033-a538-fb20fcf536a1&dsl=en)). The schema allows only `tempered` or `laminated`, so this needs no diagnostic.
- **Handrails on stairs, 9.8.7.4:** 865–965 mm high (`TODO(real-data)`: verify the clause text). Params `railing.code.handrailMinTicks` 276 800, `railing.code.handrailMaxTicks` 308 800. Checked only when a raked run's cap profile is the round handrail (`HANDRAIL_HEIGHT`); a 1070 mm guard top is above 965 mm, which tells the owner a separate handrail is needed.
- **Private swimming pools:** Alberta's guidance under the 2014 Alberta Building Code (marked superseded): a fence at least 1.8 m above the outside ground; gates the same height, **self-closing**, **self-latching on the inside not less than 1.5 m above the ground**, lockable; members on the pool side; openings limited to 100 mm ([Alberta Municipal Affairs, Private Swimming Pools](https://open.alberta.ca/dataset/4f3c3ee6-d363-4498-b607-ee58a1aba3d0/resource/a099d1f9-cb7e-4bea-8f9f-b1a9d1003f06/download/swimming-pools-hot-tubs-and-spas.pdf)). Current municipal guidance repeats 1.8 m for a private pool and 2.0 m for others ([RMWB above-ground pool guidelines](http://ic11.esolg.ca/11198087_RMWB/en/permits-and-development/resources/Documents/updated-forms/Updated-forms-2024/Above-Ground-Pool-onepager-2.pdf)). `TODO(real-data)`: the NBC(AE) 2023 article number and the owner's municipal bylaw. Params `railing.code.poolFenceHeightTicks` 576 000 (1.8 m), `railing.code.poolLatchHeightTicks` 480 000 (1.5 m); the sphere param covers the 100 mm gaps.

**Hardware conventions (SYNTHETIC defaults):**

- **Base shoe (dry or wet glaze).** A tapered-plate system locks tempered glass in an aluminium base shoe with tapered plates (dry glaze) or cement (wet glaze); tapers exist for 12, 15 and 19 mm monolithic and 13.52–25.52 mm laminated glass; "A top rail is required for a code-compliant guard installation" (manufacturer evaluation report) → `TOP_RAIL_REQUIRED` warning on a base shoe with no cap and tempered glass. Setting bases are pre-cut 10" segments placed between anchors. Max glass panel widths under a top rail run to 96" in published tables ([handrail bracket table](https://archives.corvallisoregon.gov/public/0/edoc/1881162/DFS19-00092%20REVIEWED%20HANDRAIL.pdf)); SYNTHETIC 60" for handling.
- **Standoffs (side mount).** Common standoffs take 1/2" and 3/4" monolithic tempered glass, 2" diameter. SYNTHETIC: 4 per panel (2 columns, 2 rows), 7/8" holes 4" in from each side edge, rows 2" and 5" above the glass bottom, glass 6" below the deck.
- **Spigots (pool fence).** "normally specified with two spigots per panel at roughly 800 to 1,000 mm centres" ([spigot balustrade guide](https://princerailing.com/blog/spigot-balustrade-guide)). SYNTHETIC: 2 per panel at 1/4 and 3/4 of its width, clamp-on (no glass prep), max panel 1200 mm, joints 20 mm, glass 50 mm above the ground.
- **Post and clamp.** SYNTHETIC: 1 1/2" square posts, 1/4" glass to post, 2 clamps per panel side, max panel 48", glass 3" above the deck.
- **Pool gates.** Self-closing glass-to-glass and wall/post-to-glass pool hinges ([Richelieu G2G](https://www.richelieu.com/us/en/category/builders-hardware/tubular-hardware-for-glass-railing-handrail-and-footrail-in-stainless-steel-and-brass/pool-gate-fittings-and-glass-fencing-hardware/self-closing-pool-gate-hinges/spring-loaded-adjustable-180-glass-to-glass-pool-hinge/1198964/sku-PGHGG180170?unit=m), [Richelieu W2G](https://www.richelieu.com/ca/en/architect-designer/category/architectural-hardware/builders-hardware/glass-railing-balustrade-and-handrail-hardware/pool-gate-fittings/self-closing-pool-gate-hinges/spring-loaded-adjustable-90-wall-post-to-glass-pool-hinge/1198963/sku-PGHSQPG03170)); a published hinge-pair table gives self-closing gate maxima of 40, 80 and 120 kg by combination ([hinge data sheet](https://railroads.fra.dot.gov/sites/fra.dot.gov/files/fra_net/3523/Buy%20America%20Waiver%20%20-%20Hinges%20-%2012-12-13%20to%20FRA%20r0.pdf)). SYNTHETIC: 80 kg per hinge pair, 10 mm hinge and latch gaps, max gate glass 1000 mm, latch 100 mm below the glass top, clamp-on (no glass prep).
- **Out of scope here:** structural design (loads, glass thickness by height, anchor spacing), curved runs, laminated-glass post-breakage rules, climbability, gates on stairs, acute corners where thick glass collides, juliet balconies, windscreens, frameless corners with mitred glass edges (corners are glass ends with a gap), post-and-clamp infill other than glass.

## Decisions this plan makes (one line each)

- Visits book work orders; no visit without a WO. Ad-hoc measures make a `measure` WO first (one click in the dialog: "New measure WO").
- Crew lanes replace the vehicle lane (spec S1/S2/IN-4 updated in this branch): a vehicle can be a crew member named "Truck 2". No `vehicles` table.
- No `job_id` on visits: the WO carries it. Visit tasks and time logs are Phase 8 (`0009`); `v_job_progress` is unchanged (a WO's completion still drives MEASURED / AWAITING_INVOICE).
- Visit statuses: `SCHEDULED`, `CONFIRMED`, `CHANGE_REQUESTED`, `CANCELLED`. "Done" comes with Phase 8's outcomes.
- `work_orders.scheduled_for` follows the WO's earliest live visit (local date), written by `syncScheduledFor` exported from `sales/index.ts`; it bumps the WO's `version`.
- Travel need = drive minutes + `travelBufferMinutes` (SYNTHETIC 15). Drive minutes come from site coordinates; sites without `lat`/`lng` get the buffer only. No geocoding (owner question 7). No map view: each visit has a directions deep link (owner question 6).
- Defaults (SYNTHETIC): measure 60 min, install 240, service 90; arrival window 120 min; reminder 24 h before; day 07:00–18:00; week starts Monday. Stored in `instance_settings.scheduling`.
- One email template per event on the existing `email.send` queue: `visit.appointment` (link to the customer), `visit.confirmed` and `visit.change-requested` (to the owner), `visit.reminder` (to the customer). `shortcut: log-only until MailTransport (Phase 9, A5)`. The owner copies the appointment link (and a `mailto:`), as quotes do in Phase 5.
- The ICS feed is UTC (`DTSTART:…Z`), no `VTIMEZONE`; `SEQUENCE` is the visit's `version`; the window is 30 days back to 365 ahead. `shortcut: one feed for all crews, add per-crew feeds if crew members want their own phones`.
- Appointment tokens live until the visit's end + 30 days; feed tokens 5 years (`shortcut:`), both revocable. Tokens are minted only on request (no token per visit by default).
- Railing stairs: rise and going in ticks, not an angle; the plan shows the angle (computed in the browser, not hashed). Plan corners: an integer `turnDeg` at the end of each run; the cap and shoe mitre is `|turnDeg| / 2`, stored as tenths of a degree (`|turnDeg| × 5`), so 90° → 450 (45.0°), exact.
- A level-to-rake change (turn 0) is a square cut plus `GENERIC-CAP-RAKE-CONNECTOR` (adjustable), not a vertical mitre.
- Gates are runs of their own (`kind: 'gate'`); the gate run owns the hinge and latch gaps, so the neighbouring panels end exactly at the junction.
- Pool hinges and latches, spigots and clamps are clamp-on (no glass prep); only standoffs drill holes. `shortcut: clamp-on pool hardware, add holes when the owner's hinge needs them`.
- `BomLine.cut.mark` is the run id (`R1`); the plan labels runs with the same text (roadmap exit "cut-list labels match the plan"). PO lines and WO picking lists keep grouping by SKU + length (mitres print in the designer and the plan only). `shortcut:` in `po-lines.ts`.

---

## File structure

| File                                                                                                        | Responsibility                                                                               |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `docs/contracts/scheduling.md` (v1), `design.md` (v1.4)                                                     | crews, blocked time, visits, settings, appointment portal, calendar feed, run sheet; railing |
| `packages/contracts/src/{scheduling,zoned,conflicts,design,index}.ts`, `phase7.test.ts`                     | zod mirrors; `zonedToUtc`/`zonedParts`/`zonedDayRange`; `findConflicts`                      |
| `apps/api/prisma/migrations/0008_scheduling/migration.sql`                                                  | `crew_members`, `blocked_time`, `visits`, `instance_settings.scheduling`                     |
| `packages/documents/src/run-sheet.ts`                                                                       | the day's run sheet HTML (F10)                                                               |
| `apps/api/src/modules/scheduling/{routes,service,visits,routing,ical,appointments,feed,run-sheet,index}.ts` | the scheduling context                                                                       |
| `apps/api/src/modules/sales/application/{links,portal,work-orders}.ts`, `sales/index.ts`                    | token helpers take a subject kind; `syncScheduledFor`                                        |
| `packages/core/src/design-modules/railing/`                                                                 | `schema`, `rules`, `layout`, `panels`, `hardware`, `checks`, `scene`, `templates`, `module`  |
| `packages/core/src/design-engine/spi.ts`, `shower/scene.ts`                                                 | additive SPI fields; export `headingOf`                                                      |
| `packages/render/src/{scene3d/build.ts,drawings/plan.ts}`                                                   | shoe/cap/post rails, standoff/spigot boxes; plan labels                                      |
| `packages/pricing/src/sample-book.ts`                                                                       | SAMPLE lines for the railing SKUs                                                            |
| `apps/web/src/features/schedule/`                                                                           | calendar, visit dialog, scheduling settings, appointment page                                |
| `apps/web/src/features/design/{RailingDesignerPage,railing-form}.tsx/ts`, `designer-shell.tsx`              | railing designer; BOM "Cut" column                                                           |
| `apps/web/src/mocks/{work-db,schedule-handlers,design-handlers}.ts`                                         | MSW state and handlers                                                                       |
| `apps/web/e2e/{schedule,railing}.spec.ts`, `apps/web/e2e-real/phase7.spec.ts`                               | mock and real e2e                                                                            |

## Parallel lanes

Lanes touch disjoint files except the registration points under Global Constraints. A task starts when the tasks in "Needs" are merged into the lane's branch (or cherry-picked). Dispatch **one child per lane**, chaining its tasks in order and pushing after each. **At most 4 heavy children on the dev box at once.**

| Lane                  | Tasks                  | Files                                                                                                                                        | Needs                                     | Agent-h |
| --------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------- |
| 0: contracts + schema | 1 → 2                  | `docs/contracts/*`, `packages/contracts/src/{scheduling,design,index}.ts`, `prisma/`, `queues.ts`                                            | —                                         | 0.6     |
| A: pure scheduling    | 3, 4                   | `packages/contracts/src/{zoned,conflicts}.ts`, `packages/documents/src/run-sheet.ts`                                                         | 3: —; 4: Task 1                           | 0.5     |
| B: api scheduling     | 5 → 6 → 7 → 8          | `modules/scheduling/**`, `modules/sales/application/{links,portal,work-orders}.ts`, `config.ts`, `main.ts`                                   | 5: Task 2; 6: Task 3; 8: Task 4           | 2.0     |
| C: web scheduling     | 9 → 10 → 11 → 12       | `apps/web/src/features/schedule/**`, `features/jobs/WorkOrdersPanel.tsx`, `mocks/{work-db,schedule-handlers}`                                | 9: Tasks 1, 3; e2e:real waits for the api | 1.6     |
| D: railing core       | 13 → 14 → 15 → 16 → 17 | `packages/core/src/design-modules/{railing/,registry.ts,rules.ts,index.ts}`, `spi.ts`, `shower/scene.ts`, `render`, `pricing/sample-book.ts` | —                                         | 2.2     |
| E: railing web        | 18                     | `features/design/{RailingDesignerPage,railing-form,designer-shell}`, `mocks/design-handlers.ts`, parity tests                                | Tasks 1 (moduleId), 17                    | 0.6     |
| —                     | 19                     | e2e (mock + real), exit check, roadmap                                                                                                       | all                                       | 0.5     |

**Wave 1:** Tasks 1, 3, 13. **Wave 2:** 2, 4, 9, 14. **Wave 3:** 5, 10, 15. **Wave 4:** 6, 11, 16. **Wave 5:** 7, 12, 17. **Wave 6:** 8, 18. **Wave 7:** 19. Never more than 4 children at once (lanes 0 and A finish in wave 2). **Total ≈ 8 agent-h** (roadmap Phase 7: 8). Critical path: 1 → 2 → 5 → 6 → 7 → 8 → 19 (about 3 h).

Cross-lane hand-offs: lane A pushes Task 3 as its own commit `feat(contracts): zoned time helpers and findConflicts (Task 3)` early; lanes B and C cherry-pick it (poll `git fetch` up to ~20 min, else build against the interface below). Lane 0 pushes Task 1 early for lanes C and E.

---

## Lane 0: contracts and schema

### Task 1: Contracts (scheduling v1, design v1.4) and the `email.send` payload

**Files:**

- Create: `docs/contracts/scheduling.md`, `packages/contracts/src/scheduling.ts`, `packages/contracts/src/phase7.test.ts`
- Modify: `docs/contracts/design.md`, `packages/contracts/src/{design,index}.ts`, `apps/api/src/shared/jobs/queues.ts`, `apps/api/src/main.ts` (the log line spreads `data`), `apps/api/src/modules/design/application/save-design.ts` + `apps/web/src/mocks/design-handlers.ts` (the `registered()` guard for `'railing'`, `shortcut:`, removed in Task 18)

**Interfaces:**

- Consumes: `Id`, `Name`, `Version`, `withRow` (catalog), `Timestamp`/`DateOnly` (local consts, as in sales.ts), `WorkOrderKindSchema`, `WorkOrderStatusSchema` (sales).
- Produces (each `…Schema` has its `z.infer` type without the suffix):

```ts
export const HexColor = z.string().regex(/^#[0-9a-f]{6}$/);
export const CrewMemberInputSchema = z.object({
  name: Name.max(60),
  color: HexColor,
  active: z.boolean().default(true),
});
export const CrewMemberSchema = withRow(CrewMemberInputSchema);
export const BlockedTimeInputSchema = z
  .object({
    crewMemberId: Id.nullable().default(null),
    startsAt: Timestamp,
    endsAt: Timestamp,
    reason: z.string().max(200).default(''),
  })
  .refine((b) => Date.parse(b.endsAt) > Date.parse(b.startsAt), {
    path: ['endsAt'],
    error: 'must be after the start',
  });
export const BlockedTimeSchema = withRow(BlockedTimeInputSchema); // null crew = everyone
export const VISIT_STATUSES = ['SCHEDULED', 'CONFIRMED', 'CHANGE_REQUESTED', 'CANCELLED'] as const;
const VisitFields = z.object({
  startsAt: Timestamp,
  endsAt: Timestamp, // > startsAt, ≤ 16 h later (refine, path endsAt)
  arrivalWindowMinutes: z.int().min(0).max(480).default(120),
  crewMemberIds: z.array(Id).max(10).default([]), // unique (refine)
  highlight: z.string().max(80).default(''), // S4: '' = none
  notes: z.string().max(2000).default(''),
});
export const VisitCreateSchema = VisitFields; // POST /work-orders/:id/visits
export const VisitUpdateSchema = VisitFields.extend({ version: Version });
export const CONFLICT_CODES = [
  'CREW_DOUBLE_BOOKED',
  'CREW_BLOCKED',
  'TRAVEL_TOO_SHORT',
  'MATERIALS_NOT_READY',
] as const;
export const ConflictSchema = z.object({
  code: z.enum(CONFLICT_CODES),
  message: z.string(),
  crewMemberId: Id.nullable(),
  otherVisitId: Id.nullable(),
});
export const VisitSchema = withRow(VisitFields).extend({
  workOrderId: Id,
  workOrderNumber: z.string(),
  workOrderStatus: WorkOrderStatusSchema,
  kind: WorkOrderKindSchema,
  status: z.enum(VISIT_STATUSES),
  jobId: Id,
  jobNumber: z.string(),
  jobTitle: z.string(),
  customerName: z.string(),
  siteAddress: z.string().nullable(),
  directionsUrl: z.string().nullable(),
  confirmedAt: Timestamp.nullable(),
  changeRequest: z.object({ message: z.string(), at: Timestamp }).nullable(),
  conflicts: z.array(ConflictSchema),
});
export const VisitListQuerySchema = z.object({
  from: DateOnly,
  to: DateOnly,
  crewMemberId: Id.optional(),
}); // company-local, to exclusive, 1…42 days
export const UnscheduledWorkOrderSchema = z.object({
  id: Id,
  number: z.string(),
  kind: WorkOrderKindSchema,
  status: WorkOrderStatusSchema,
  jobId: Id,
  jobNumber: z.string(),
  customerName: z.string(),
});
export const SchedulingSettingsSchema = z.object({
  defaultMinutes: z.object({
    measure: z.int().min(15).max(960),
    install: z.int().min(15).max(960),
    service: z.int().min(15).max(960),
  }),
  travelBufferMinutes: z.int().min(0).max(240),
  reminderHoursBefore: z.int().min(0).max(168), // 0 = off
  dayStartHour: z.int().min(0).max(23),
  dayEndHour: z.int().min(1).max(24), // start < end (refine)
  weekStartsOn: z.enum(['monday', 'sunday']),
});
export const SCHEDULING_DEFAULTS: SchedulingSettings; // SYNTHETIC: 60/240/90, 15, 24, 7, 18, 'monday'
export const AppointmentLinkSchema = z.object({ url: z.string(), expiresAt: Timestamp });
export const PortalAppointmentSchema = z.object({
  company: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
  kind: WorkOrderKindSchema,
  status: z.enum(VISIT_STATUSES),
  timeZone: z.string(),
  startsAt: Timestamp,
  endsAt: Timestamp,
  arrivalFrom: Timestamp,
  arrivalTo: Timestamp, // arrivalTo = startsAt + window
  siteAddress: z.string().nullable(),
  workOrderNumber: z.string(),
  confirmedAt: Timestamp.nullable(),
  changeRequestedAt: Timestamp.nullable(),
});
export const AppointmentConfirmSchema = z.object({ startsAt: Timestamp }); // the time the page showed
export const AppointmentChangeSchema = z.object({ message: z.string().trim().min(1).max(2000) });
export const CalendarFeedSchema = z.object({
  active: z.boolean(),
  createdAt: Timestamp.nullable(),
});
export const CalendarFeedCreatedSchema = z.object({
  url: z.string(),
  webcalUrl: z.string(),
  createdAt: Timestamp,
});
```

- design.ts: `DesignModuleIdSchema` gains `'railing'`.
- queues.ts: `'email.send'` becomes `{ template: 'quote.accepted' | 'quote.declined' | 'quote.question'; quoteId: string } | { template: 'visit.appointment' | 'visit.confirmed' | 'visit.change-requested'; visitId: string } | { template: 'visit.reminder'; visitId: string; startsAt: string }`. `main.ts` logs `{ ...data }`.

Routes (scheduling.md, same layout as sales.md: model table, route table with every status and code, changelog):

| Route                                                   | Request                     | Response                                                                                           |
| ------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /crew-members`                                     |                             | `200 CrewMember[]` (active first, then by name)                                                    |
| `POST /crew-members`                                    | `CrewMemberInput`           | `201` · `400` (name taken)                                                                         |
| `PUT /crew-members/:id`                                 | `CrewMemberInput & version` | `200` · `404` · `409 CONFLICT`                                                                     |
| `GET /blocked-time?from=&to=`                           |                             | `200 BlockedTime[]` overlapping the local range                                                    |
| `POST /blocked-time`, `PUT/DELETE /blocked-time/:id`    | `BlockedTimeInput`          | `201`/`200`/`204` · `400 crewMemberId` · `409 CONFLICT`                                            |
| `GET /visits?from=&to=&crewMemberId=`                   |                             | `200 Visit[]` starting in the range, by `startsAt` · `400 to` (span > 42 days or ≤ 0)              |
| `GET /work-orders/:id/visits`                           |                             | `200 Visit[]`                                                                                      |
| `GET /unscheduled-work-orders`                          |                             | `200 UnscheduledWorkOrder[]` (DRAFT/ISSUED with no live visit)                                     |
| `POST /work-orders/:id/visits`                          | `VisitCreate`               | `201 Visit` · `404` · `422 WO_NOT_SCHEDULABLE` · `400 crewMemberIds.<i>` (unknown or inactive)     |
| `GET /visits/:id`                                       |                             | `200 Visit` · `404`                                                                                |
| `PUT /visits/:id`                                       | `VisitUpdate`               | `200 Visit` · `409 CONFLICT` · `409 ILLEGAL_TRANSITION` (cancelled) · `422 WO_NOT_SCHEDULABLE`     |
| `POST /visits/:id/cancel`                               | `{ version }`               | `200 Visit` · `409 CONFLICT` · `409 ILLEGAL_TRANSITION`                                            |
| `POST /visits/:id/appointment-link`                     | `{}`                        | `201 AppointmentLink` · `409 ILLEGAL_TRANSITION` (cancelled)                                       |
| `GET/PUT /settings/scheduling`                          | `SchedulingSettings`        | `200`                                                                                              |
| `GET /run-sheet?date=&crewMemberId=`                    |                             | `200 application/pdf` (`run-sheet-YYYY-MM-DD.pdf`) · `503 EXTERNAL_SERVICE_ERROR`                  |
| `GET /calendar-feed`, `POST /calendar-feed`, `DELETE …` |                             | `200 CalendarFeed` · `201 CalendarFeedCreated` (rotates) · `204`                                   |
| public `GET /appointments/:token`                       |                             | `200 PortalAppointment` · `404` (every bad link)                                                   |
| public `POST /appointments/:token/confirm`              | `AppointmentConfirm`        | `200 PortalAppointment` · `404` · `409 APPOINTMENT_CHANGED` · `409 ILLEGAL_TRANSITION` (cancelled) |
| public `POST /appointments/:token/request-change`       | `AppointmentChange`         | `200 PortalAppointment` · `404` · `409 ILLEGAL_TRANSITION`                                         |
| public `GET /calendar/:token`                           |                             | `200 text/calendar; charset=utf-8` · `404`                                                         |

- [ ] **Step 1: Write the failing tests**

```ts
// packages/contracts/src/phase7.test.ts
it('a visit must end after it starts and within 16 hours', () => {
  const v = { startsAt: '2026-12-24T15:00:00.000Z' };
  expect(VisitCreateSchema.safeParse({ ...v, endsAt: v.startsAt }).success).toBe(false);
  expect(VisitCreateSchema.safeParse({ ...v, endsAt: '2026-12-25T07:01:00.000Z' }).success).toBe(
    false,
  );
  expect(
    VisitCreateSchema.parse({ ...v, endsAt: '2026-12-24T17:00:00.000Z' }).arrivalWindowMinutes,
  ).toBe(120);
});
it('crewMemberIds are unique and at most 10', () => {
  /* … */
});
it('SCHEDULING_DEFAULTS parses and dayStartHour < dayEndHour is enforced', () => {
  /* … */
});
it('design moduleId accepts "railing"', () => {
  expect(DesignModuleIdSchema.parse('railing')).toBe('railing');
});
```

- [ ] **Step 2: Run the tests to verify they fail** — `pnpm exec vitest run packages/contracts/src/phase7.test.ts` → FAIL (`VisitCreateSchema` is not exported).
- [ ] **Step 3: Write the contract docs and the zod file** with exactly the names above, the queues union, and the `registered()` guard (`POST /designs` with `railing` answers `400` on `moduleId` until Task 17 registers it; `skipIf` test marked `TODO(Task 18)`).
- [ ] **Step 4: Run the tests to verify they pass** (same command), then the gate. The existing `email.send` senders still compile (their payloads are one arm of the union).
- [ ] **Step 5: Commit and push at once** — `git add docs/contracts packages/contracts apps/api apps/web/src/mocks/design-handlers.ts && git commit -m "docs(contract): scheduling v1, design v1.4 (railing); email.send visit templates (Task 1)"`

**Deviations (as built):**

- zod 4 cannot `.extend` a refined object, so `VisitCreateSchema` and `VisitUpdateSchema` each carry the three refines (end after start, at most 16 h, unique crew), and `BlockedTimeSchema`/`VisitSchema` extend the unrefined fields (responses).
- `VisitListQuerySchema` enforces the 1…42-day span itself (`path: ['to']`), so the api and the MSW mock refuse the same ranges; `GET /blocked-time` reuses it. Extra exports: `VisitStatusSchema`, and the PUT bodies `CrewMemberUpdateSchema` and `BlockedTimeUpdateSchema` (the latter repeats the refine for the same reason).
- The `registered()` guard is Phase 6's, restored by reverting `b15ba6a` with `entrance` → `railing` (api `save-design.ts`, `save-design.test.ts` `skipIf('railing' in DESIGN_MODULES)`, `mocks/design-handlers.ts`). `DesignsPage` gains the `railing: 'Railing'` label (its `MODULE_NAMES` is keyed by `DesignModuleId`). Task 17/18 deletes the guards and the skipped test.
- scheduling.md fixes choices the plan left open: a rescheduled `CHANGE_REQUESTED` visit also returns to `SCHEDULED`; `PUT /crew-members/:id` is `400` on a taken name; `PUT/DELETE /blocked-time/:id` are `404` on an unknown id; `GET /run-sheet` is `400` on a bad `date`. Lane B may correct these in the doc along with its routes.

### Task 2: Migration `0008_scheduling`

**Files:**

- Create: `apps/api/prisma/migrations/0008_scheduling/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (block `// ── scheduling (0008_scheduling) ── keep this block contiguous`; `visits Visit[]` on `WorkOrder`; `scheduling Json @default("{}")` on `InstanceSettings`)
- Test: `apps/api/src/shared/db/schema.test.ts` (extend)

**Interfaces** (std columns `id uuid v7, created_at, updated_at, version int, created_by`):

- `crew_members(name text UNIQUE, color text, active boolean DEFAULT true)`.
- `blocked_time(crew_member_id uuid NULL REFERENCES crew_members ON DELETE RESTRICT, starts_at timestamptz, ends_at timestamptz, reason text DEFAULT '', CHECK (ends_at > starts_at))`, index `(starts_at)`.
- `visits(work_order_id uuid NOT NULL REFERENCES work_orders ON DELETE RESTRICT, starts_at timestamptz, ends_at timestamptz, arrival_window_minutes int DEFAULT 120 CHECK (arrival_window_minutes BETWEEN 0 AND 480), crew_member_ids uuid[] DEFAULT '{}', status text DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','CONFIRMED','CHANGE_REQUESTED','CANCELLED')), highlight text DEFAULT '', notes text DEFAULT '', confirmed_at timestamptz NULL, change_request text NULL, change_requested_at timestamptz NULL, cancelled_at timestamptz NULL, CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '16 hours'))`, indexes `(starts_at)`, `(work_order_id)`.
- `instance_settings.scheduling jsonb NOT NULL DEFAULT '{}'` (expand-only).

- [ ] **Step 1: Write the failing tests**

```ts
it('a visit ending before it starts violates visits_time_check', async () => {
  /* raw insert → P2010/23514 */
});
it('a 16 h 1 min visit violates the check; 16 h is allowed', async () => {
  /* … */
});
it('deleting a work order with a visit is refused (RESTRICT)', async () => {
  /* … */
});
it('instance_settings.scheduling defaults to {}', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/db` → FAIL (no `visits`).
- [ ] **Step 3: Implement.** Base SQL from `prisma migrate diff --from-schema-datamodel <main's schema> --to-schema-datamodel prisma/schema.prisma --script`, then append the CHECKs by hand (as `0007` did). `crew_member_ids` is a nullable `uuid[]` with `'{}'` default (Prisma scalar lists cannot be `NOT NULL`, Phase 6 deviation).
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(api): 0008_scheduling: crew members, blocked time, visits, scheduling settings"`

**Deviations (as built):**

- Extra CHECKs beyond `visits_time_check`: `blocked_time_time_check`, `visits_arrival_window_minutes_check` and `visits_status_check`. Every new FK is `RESTRICT` (a crew member with blocked time cannot be deleted, matching "deactivated, never deleted").
- `crew_member_ids` has no FK (Postgres arrays cannot reference); the api checks the ids (`400 crewMemberIds.<i>`).
- `schema.test.ts` has two extra cases: status / arrival-window CHECKs, and blocked-time CHECK + crew `RESTRICT` + unique crew name.

---

## Lane A: pure scheduling helpers

### Task 3: `zoned.ts` and `findConflicts` (contracts)

**Files:**

- Create: `packages/contracts/src/{zoned,conflicts}.ts`, `packages/contracts/src/{zoned,conflicts}.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**

```ts
// zoned.ts — Intl only; no offsets anywhere.
export interface LocalParts {
  readonly date: string /* YYYY-MM-DD */;
  readonly time: string /* HH:MM */;
  readonly weekday: number; /* 1 Mon … 7 Sun */
}
export function zonedParts(instant: Date | string, timeZone: string): LocalParts;
/** The instant whose local wall time in `timeZone` is `date time`. A time in a spring-forward gap
 * moves forward by the gap; an ambiguous fall-back time takes the earlier instant. */
export function zonedToUtc(date: string, time: string, timeZone: string): Date;
/** [start, end) instants of local days from…to (exclusive). */
export function zonedDayRange(
  from: string,
  to: string,
  timeZone: string,
): { readonly start: Date; readonly end: Date };
export function addDays(date: string, n: number): string; // calendar arithmetic on YYYY-MM-DD (UTC noon trick)

// conflicts.ts — pure; the api and the MSW mock call it.
export interface VisitSlot {
  readonly id: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly crewMemberIds: readonly string[];
  readonly siteId: string | null;
  readonly kind: WorkOrderKind;
  readonly materialsReady: boolean;
  readonly live: boolean; // live = not cancelled and WO DRAFT/ISSUED
}
export interface BlockSlot {
  readonly crewMemberId: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly reason: string;
}
/** Drive minutes between two sites, or null when either has no coordinates. */
export type DriveMinutes = (fromSiteId: string, toSiteId: string) => number | null;
export function findConflicts(
  v: VisitSlot,
  others: readonly VisitSlot[],
  blocks: readonly BlockSlot[],
  o: {
    readonly drive: DriveMinutes;
    readonly bufferMinutes: number;
    readonly crewNames: ReadonlyMap<string, string>;
  },
): Conflict[];
```

Rules: a non-live visit has no conflicts and causes none. For each crew member on `v`: every live other visit with that member and `[a, b)` overlapping → `CREW_DOUBLE_BOOKED` ("Ana is booked on another visit 11:00–13:00"); every block for that member or for everyone overlapping → `CREW_BLOCKED` (with the reason); the member's nearest live visit ending at or before `v.startsAt` and nearest starting at or after `v.endsAt` at a **different** site: need = (drive ?? 0) + buffer; gap in whole minutes < need → `TRAVEL_TOO_SHORT` ("0 min between visits, 64 needed (49 min drive + 15)" or "…, 15 needed (drive time unknown: add the site's map location)"). An `install` with `materialsReady` false → one `MATERIALS_NOT_READY` (crewMemberId null). Order: by code, then crew name, then other start. Times in messages are rendered by the caller's formatter (`o.time?: (iso) => string`, default `HH:MM` UTC in tests).

- [ ] **Step 1: Write the failing tests**

```ts
const TZS = ['America/Edmonton', 'America/Toronto', 'America/Regina'];
it.each(TZS)(
  '%s: zonedParts(zonedToUtc(d, t)) round-trips every 15 min over the Nov 1 and Mar 14 changes (Review Focus 1)',
  (tz) => {
    for (const d of [
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
      '2027-03-13',
      '2027-03-14',
      '2027-03-15',
    ])
      for (let m = 0; m < 1440; m += 15) {
        const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        const back = zonedParts(zonedToUtc(d, t, tz), tz);
        if (gapAt(d, t, tz))
          expect(back.time > t).toBe(true); // spring-forward gap: moved forward
        else expect([back.date, back.time]).toEqual([d, t]);
      }
  },
);
// gapAt() is computed with Intl in the test (no table of offsets).
it('an ambiguous fall-back time takes the earlier instant', () => {
  /* the later candidate = earlier + 1 h maps to the same wall time; zonedToUtc returns the earlier */
});
it('zonedDayRange covers 7 local days whatever the offset change between them', () => {
  const r = zonedDayRange('2026-10-29', '2026-11-05', 'America/Toronto');
  expect(zonedParts(r.start, 'America/Toronto')).toMatchObject({
    date: '2026-10-29',
    time: '00:00',
  });
  expect(zonedParts(r.end, 'America/Toronto')).toMatchObject({ date: '2026-11-05', time: '00:00' });
});
it('touching visits (11:00 end, 11:00 start) are not double-booked; 10:59 end vs 10:58 start is', () => {
  /* … */
});
it('travel: 0 min gap, 49 min drive + 15 buffer → TRAVEL_TOO_SHORT "64 needed"; 64 min gap → none; 63 → warning (Review Focus 4)', () => {
  /* … */
});
it('same site → no travel check; unknown drive → buffer only with the "map location" hint', () => {
  /* … */
});
it('a blocked day for everyone flags every crew member on the visit; a cancelled visit causes nothing', () => {
  /* … */
});
it('an install whose job has no materials ready → MATERIALS_NOT_READY once', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/contracts/src/zoned.test.ts packages/contracts/src/conflicts.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `zonedToUtc`: guess = `Date.UTC(y, m−1, d, h, mi)`; offset(x) = (wall time of x in tz read as UTC) − x via `Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year…second })`; candidate = guess − offset(guess); if `zonedParts(candidate)` ≠ input, retry with offset(candidate); if neither matches the time is in a gap → return guess − offset(guess − 1 day)… pick the first instant after the gap. Cache one `DateTimeFormat` per tz (`Map`). `findConflicts` loops (n is a week of visits).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit and push at once** — `git add packages/contracts && git commit -m "feat(contracts): zoned time helpers and findConflicts (Task 3)"`

### Task 4: Run sheet HTML (documents, F10)

**Files:**

- Create: `packages/documents/src/run-sheet.ts`, `packages/documents/src/run-sheet.test.ts`
- Modify: `packages/documents/src/index.ts`, `packages/documents/src/fixtures.test-support.ts` (SYNTHETIC day)

**Interfaces:**

```ts
export interface RunSheetVisit {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly arrivalTo: string;
  readonly kind: 'measure' | 'install' | 'service';
  readonly workOrderNumber: string;
  readonly jobNumber: string;
  readonly customer: string;
  readonly phone: string | null;
  readonly address: string | null;
  readonly access: string;
  readonly crew: readonly string[];
  readonly highlight: string;
  readonly notes: string;
  readonly items: readonly string[]; // job item descriptions on the WO
  readonly status: 'SCHEDULED' | 'CONFIRMED' | 'CHANGE_REQUESTED';
}
export function runSheetHtml(
  b: Branding,
  o: {
    readonly date: string;
    readonly timeZone: string;
    readonly crew: string | null;
    readonly visits: readonly RunSheetVisit[];
  },
): string; // title "Run sheet — <longDate>" (+ crew), one block per visit in time order: time and arrival window, kind, WO and job, customer, phone (tel: link), address, access notes, crew, highlight in bold, items, notes, status; "No visits" when empty
```

Times print with `Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit' })`; every interpolated string goes through `esc`.

- [ ] **Step 1: Write the failing tests**

```ts
it('prints visits in time order with the arrival window in the company timezone', () => {
  /* expected strings built with the same Intl formatter in the test, not literals */
});
it('escapes & and < in the customer, address and notes; no script or external URL', () => {
  /* … */
});
it('an empty day says "No visits"', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/documents/src/run-sheet.test.ts` → FAIL.
- [ ] **Step 3: Implement** as a template literal over `layout`.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add packages/documents && git commit -m "feat(documents): daily run sheet (F10)"`

**Deviations (Tasks 3–4, lane A):**

- `runSheetHtml(b, { date, crew, visits })` has no `timeZone`: times print in `b.timezone`, as every other `packages/documents` template does. Task 8 passes `companyBranding` and drops the field.
- `RunSheetVisit.kind` is `WorkOrderKind` from contracts (same three values). Each visit block avoids a page break inside it.
- `TRAVEL_TOO_SHORT` messages start with the crew name ("Ana: 0 min between visits, 64 needed (49 min drive + 15)"). A visit with no site on either side still gets the travel check, with the drive time unknown; only two equal non-null sites skip it.

---

## Lane B: api scheduling

### Task 5: Crew members, blocked time, scheduling settings

**Files:**

- Create: `apps/api/src/modules/scheduling/{routes.ts,service.ts,index.ts}`, `modules/scheduling/crew.test.ts`
- Modify: `app.ts` (register `schedulingRoutes`), `contract.test.ts` (describe `scheduling contract v1`)

**Interfaces:**

- Produces: `createSchedulingService({ prisma, clock })` with `crew.list/create/update`, `blocks.list(from, to)/create/update/remove`, `settings()/updateSettings(s)` (read as `{ ...SCHEDULING_DEFAULTS, ...stored }`, validated on write), and `companyZone(db)` (the profile's timezone, default `America/Edmonton`). `GET /blocked-time?from&to` converts with `zonedDayRange`.
- Names: a taken crew name is `400` on `name` (as custom statuses). An unknown `crewMemberId` on a block is `400 crewMemberId`.

- [ ] **Step 1: Write the failing tests**

```ts
it('creates and renames a crew member; a stale version is 409; a taken name is 400 name', async () => {
  /* … */
});
it('deactivating keeps the member listed after the active ones; there is no DELETE route', async () => {
  /* … */
});
it('blocked time for everyone (crewMemberId null) lists in the local week range', async () => {
  /* range from zonedDayRange, not literals */
});
it('scheduling settings default to SCHEDULING_DEFAULTS and persist a change', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/scheduling` → FAIL.
- [ ] **Step 3: Implement** with the catalog CRUD pattern (`resource()` style) and version guards (`updateMany where { id, version }`).
- [ ] **Step 4: Run** the same command + `src/contract.test.ts src/shared/http/route-table.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(scheduling): crew members, blocked time and scheduling settings"`

### Task 6: Visits, conflicts and travel time (S1, S2, S3, S4, S5, S6, S8)

**Files:**

- Create: `modules/scheduling/{visits.ts,routing.ts}`, `modules/scheduling/{visits.test.ts,routing.test.ts}`
- Modify: `modules/scheduling/{routes,service,index}.ts`, `modules/sales/application/work-orders.ts` + `modules/sales/index.ts` (`syncScheduledFor`), `config.ts` (`ORS_API_KEY` optional, `ORS_BASE_URL` default below), `app.ts` (pass `routing`), `contract.test.ts`

**Interfaces:**

```ts
// routing.ts — RoutingService port (spec §2.4) and its two adapters.
export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}
export interface RoutingService {
  minutes(
    from: LatLng,
    to: LatLng,
    at: Date,
  ): Promise<{ minutes: number; source: 'ors' | 'straight-line' }>;
}
/** great-circle km × 1.35 at 50 km/h, rounded up (spec §2.4). */
export function straightLineMinutes(a: LatLng, b: LatLng): number;
export function createRoutingService(o: {
  apiKey: string | null;
  baseUrl: string;
  fetch?: typeof fetch;
  log: Logger;
}): RoutingService;
// POST `${baseUrl}/v2/directions/driving-car` { coordinates: [[lng, lat], [lng, lat]] }, header Authorization: <key>,
// AbortSignal.timeout(10_000), one retry on 429/5xx honouring Retry-After; minutes = ceil(routes[0].summary.duration / 60).
// No key, a failure or a bad body → straight line (logged once per hour). Cache: Map key `${a}|${b}|${hourOf(at)}`.
// shortcut: in-memory cache, lost on restart; move to a table if the free tier's daily quota bites.

// visits.ts
export const VISIT_FLOW: Transitions<
  VisitStatus,
  'confirm' | 'request-change' | 'reschedule' | 'cancel'
> = {
  SCHEDULED: {
    confirm: 'CONFIRMED',
    'request-change': 'CHANGE_REQUESTED',
    reschedule: 'SCHEDULED',
    cancel: 'CANCELLED',
  },
  CONFIRMED: {
    confirm: 'CONFIRMED',
    'request-change': 'CHANGE_REQUESTED',
    reschedule: 'SCHEDULED',
    cancel: 'CANCELLED',
  },
  CHANGE_REQUESTED: {
    confirm: 'CONFIRMED',
    'request-change': 'CHANGE_REQUESTED',
    reschedule: 'SCHEDULED',
    cancel: 'CANCELLED',
  },
  CANCELLED: {},
};
export function createVisitService(deps: {
  prisma;
  routing: RoutingService;
  jobs: JobQueue;
  clock;
}): {
  list(q: VisitListQuery): Promise<Visit[]>;
  forWorkOrder(woId): Promise<Visit[]>;
  unscheduled(): Promise<UnscheduledWorkOrder[]>;
  get(id): Promise<Visit>;
  create(woId, input): Promise<Visit>;
  update(id, input): Promise<Visit>;
  cancel(id, version): Promise<Visit>;
};
// sales/index.ts
export function syncScheduledFor(tx: Tx, workOrderId: string, timeZone: string): Promise<void>; // earliest live visit's local date, or null; version + 1
```

- `create`: WO must exist (`404`) and be `DRAFT`/`ISSUED` (`422 WO_NOT_SCHEDULABLE`); crew ids must be active members (`400 crewMemberIds.<i>`); one transaction: insert, `syncScheduledFor`, diary `Visit booked: install <local date time> (WO-000001)`, reminder (Task 7 adds it; leave a `TODO(Task 7)` call site).
- `update`: version guard; `CANCELLED` → `409 ILLEGAL_TRANSITION`; a change to `startsAt`, `endsAt` or `arrivalWindowMinutes` is `reschedule` (status → `SCHEDULED`, `confirmed_at` and the change request cleared, diary `Visit moved to …`); crew, highlight and notes edits keep the status.
- `cancel`: `transition(VISIT_FLOW, s, 'cancel')`, `cancelled_at`, `syncScheduledFor`, diary.
- DTO: joins WO → job → customer and site; `directionsUrl` = `https://www.google.com/maps/dir/?api=1&destination=<lat>,<lng>` (or the URL-encoded address; null without either); `conflicts` from `findConflicts` over the live visits and blocks within ±1 day of the visit, drive minutes from `routing` between the sites' coordinates (one call per adjacent pair, cached), `materialsReady` from `jobProgress(...).materialsReadyAt !== null`.
- `ORS_BASE_URL` default: `https://api.openrouteservice.org` is deprecated since 2026-04-28 in favour of `api.heigit.org` ([ORS forum](https://ask.openrouteservice.org/t/error-with-responsedata/3561/4)); the lane confirms the current directions path on the new host, sets the default and records it under Deviations.

- [ ] **Step 1: Write the failing tests**

```ts
// routing.test.ts
it('straight line: (51.0, −114.0) → (51.27, −114.0) is 30.02 km → 49 min', () => {
  expect(straightLineMinutes({ lat: 51, lng: -114 }, { lat: 51.27, lng: -114 })).toBe(49); // 30.0225 km × 1.35 / 50 km/h = 48.6 min, up
});
it('ORS: duration 1500 s → 25 min from the fake fetch; a second call in the same hour is cached', async () => {
  /* … */
});
it('no key, a 500 or an unparsable body → the straight-line answer', async () => {
  /* … */
});
it.skipIf(!process.env['ORS_API_KEY'])(
  'roadmap exit: two public points about 35 km apart by highway are 20–35 min through ORS',
  async () => {
    /* public civic coordinates only: (51.0453, −114.0581) → (51.2917, −114.0144) */
  },
);
// visits.test.ts
it('books an install for an ISSUED WO: 201, WO scheduledFor = the local date, a diary entry', async () => {
  /* … */
});
it('a COMPLETED or CANCELLED WO is 422 WO_NOT_SCHEDULABLE; an inactive crew member is 400 crewMemberIds.0', async () => {
  /* … */
});
it('dragging to tomorrow (PUT with the same duration) persists and moves scheduledFor (roadmap exit)', async () => {
  /* … */
});
it('rescheduling a CONFIRMED visit returns it to SCHEDULED; a crew-only edit keeps CONFIRMED', async () => {
  /* … */
});
it('double-booked crew and too-short travel come back as conflicts, the save still 200s', async () => {
  /* fake RoutingService 49 min */
});
it('an install before the POs are received carries MATERIALS_NOT_READY', async () => {
  /* … */
});
it('GET /visits?from=&to= returns the local week; a 43-day span is 400 to', async () => {
  /* … */
});
it('unscheduled-work-orders lists ISSUED WOs without a live visit, not cancelled ones', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/scheduling` → FAIL on the new files.
- [ ] **Step 3: Implement**; contract describe for every visit route.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS. depcheck: scheduling imports sales only through `sales/index.ts`.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(scheduling): visits for work orders with crew, conflicts, travel time (ORS + straight line) and scheduledFor sync"`

### Task 7: Appointment confirmation by link and reminders (S6 portal, S7 log-only)

**Files:**

- Create: `modules/scheduling/appointments.ts`, `modules/scheduling/appointments.test.ts`
- Modify: `modules/sales/application/links.ts` (`mintToken(tx, kind, subjectId, now, days = 90)`; quote callers pass `'quote'`), `modules/sales/application/portal.ts` (`findToken(db, raw, now, kind = 'quote')`), `modules/sales/index.ts` (export `mintToken`, `findToken`, `baseUrl`, `companyBranding`), `modules/scheduling/{visits,routes}.ts`, `shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += `GET /api/appointments/:token`, `POST …/confirm`, `POST …/request-change`), `main.ts` (`email.send` handler calls `visitReminderDue` for `visit.reminder`), `contract.test.ts`

**Interfaces:**

```ts
export function createAppointmentService(deps: { prisma; jobs: JobQueue; clock }): {
  link(visitId: string, origin: string): Promise<AppointmentLink>; // mintToken(tx, 'visit', id, now, days until endsAt + 30); url `${base}/a/${token}`; email.send visit.appointment
  view(raw: string): Promise<PortalAppointment>;
  confirm(raw: string, body: AppointmentConfirm): Promise<PortalAppointment>;
  requestChange(raw: string, body: AppointmentChange): Promise<PortalAppointment>;
};
/** Queue (or not) the reminder for this visit's current start; call inside the write's transaction. */
export function queueReminder(
  tx: Tx,
  jobs: JobQueue,
  v: { id: string; startsAt: Date },
  hoursBefore: number,
  now: Date,
): Promise<void>;
/** The worker's check: true only if the visit still starts at `startsAt`, is not cancelled and its WO is DRAFT/ISSUED. */
export function visitReminderDue(
  db: PrismaClient,
  data: { visitId: string; startsAt: string },
): Promise<boolean>;
```

- `confirm`: row locked; `Date.parse(body.startsAt) !== startsAt` → `409 APPOINTMENT_CHANGED`; `transition(VISIT_FLOW, s, 'confirm')`; replaying on a `CONFIRMED` visit changes nothing (no second diary entry); otherwise `CONFIRMED`, `confirmed_at`, diary `Customer confirmed the install on <local>`, `email.send visit.confirmed`.
- `requestChange`: `CHANGE_REQUESTED`, `change_request`, `change_requested_at`, diary (pinned) `Customer asked to change the install: <message>`, `email.send visit.change-requested`.
- `queueReminder`: `hoursBefore === 0` or `startsAt ≤ now` → nothing; else `jobs.send(tx, 'email.send', { template: 'visit.reminder', visitId, startsAt: iso }, { startAfter: max(now, startsAt − hours), singletonKey: \`visit.reminder:${id}:${iso}\` })`. Called by `create`, `update`(reschedule) and`confirm`.
- Routes reuse `portal.routes.ts`'s `reads`/`writes` rate limits and its "plain string param" rule (a malformed token is the same `404`).

- [ ] **Step 1: Write the failing tests**

```ts
it('link → the page shows the time, arrival window and address; an unknown, malformed or revoked token is the same 404', async () => {
  /* … */
});
it('confirm with the shown startsAt → CONFIRMED, one diary entry, an email.send visit.confirmed job; replay → no new entry', async () => {
  /* … */
});
it('confirm after the owner moved the visit → 409 APPOINTMENT_CHANGED and nothing changes (Review Focus 2)', async () => {
  /* … */
});
it('request-change pins a diary entry and sets CHANGE_REQUESTED; a cancelled visit → 409 ILLEGAL_TRANSITION', async () => {
  /* … */
});
it('reminders: create queues one job at start − 24 h; moving queues another key; visitReminderDue is false for the old start (Review Focus 3)', async () => {
  /* createRecordingJobQueue: assert singletonKey and startAfter (computed from the fixed clock, no literals) */
});
it('a visit 3 h away gets startAfter = now; a past visit gets no reminder; reminderHoursBefore 0 → none', async () => {
  /* … */
});
it('quote portal links still work (mintToken kind "quote")', async () => {
  /* existing portal.test.ts passes unchanged */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/scheduling/appointments.test.ts src/modules/sales/portal.test.ts` → FAIL on the new file.
- [ ] **Step 3: Implement**; contract describe for the appointment routes; route-table test passes with the 3 new public routes.
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(scheduling): customer appointment confirm/request-change by link, reminders queued per visit start"`

### Task 8: Calendar feed (S9) and run sheet PDF (F10)

**Files:**

- Create: `modules/scheduling/{ical.ts,feed.ts,run-sheet.ts}`, `modules/scheduling/{ical.test.ts,feed.test.ts}`, `apps/api/src/shared/pdf/run-sheet-pdf.test.ts` (`test:pdf`)
- Modify: `apps/api/package.json` (devDependency `ical.js`), `modules/scheduling/routes.ts`, `shared/http/auth-hook.ts` (`GET /api/calendar/:token`), `app.ts` (pass `pdf`, `storage`), `contract.test.ts`

**Interfaces:**

```ts
// ical.ts — pure RFC 5545 writer.
export interface IcsEvent {
  readonly uid: string;
  readonly sequence: number;
  readonly start: Date;
  readonly end: Date;
  readonly stamp: Date;
  readonly summary: string;
  readonly location: string | null;
  readonly description: string;
  readonly status: 'CONFIRMED' | 'TENTATIVE';
  readonly url: string | null;
}
export function icsCalendar(events: readonly IcsEvent[], o: { readonly name: string }): string;
// BEGIN:VCALENDAR, VERSION:2.0, PRODID:-//OpenGlazier//Scheduling//EN, CALSCALE:GREGORIAN, X-WR-CALNAME; per event UID `<visitId>@openglazier`,
// DTSTAMP/DTSTART/DTEND as UTC `YYYYMMDDTHHMMSSZ`, SUMMARY, LOCATION, DESCRIPTION, STATUS, SEQUENCE, URL; TEXT escapes `\\ \; \, \n`;
// lines folded at 75 octets (never inside a UTF-8 sequence), CRLF endings.
export const escapeText: (s: string) => string;
export const foldLine: (line: string) => string;

// feed.ts
export function createFeedService(deps: { prisma; clock }): {
  status(): Promise<CalendarFeed>;
  rotate(origin: string): Promise<CalendarFeedCreated>; // revoke every live 'calendar' token, mint one (subjectId = the owner's user id, 5 years); url `${base}/api/calendar/${token}`, webcalUrl with `webcal://`
  revoke(): Promise<void>;
  ics(raw: string): Promise<string>; // 404 unless a live 'calendar' token; live visits from now − 30 d to now + 365 d
};
// run-sheet.ts: pdf(date, crewMemberId?) → runSheetHtml (Task 4) → PdfRenderer; live visits of that local day, by start.
```

Event text: SUMMARY `Install · WO-000001 · <customer>` (`· CHANGE REQUESTED` when so); DESCRIPTION crew names, highlight, notes, arrival window, `<base>/schedule?visit=<id>`; STATUS `CONFIRMED` when the customer confirmed, else `TENTATIVE`. Response headers: `content-type: text/calendar; charset=utf-8`, `cache-control: private, max-age=300`.

- [ ] **Step 1: Write the failing tests**

```ts
// ical.test.ts (ical.js)
it('roadmap exit: the feed parses with ical.js into one VEVENT per visit with the same start, end and UID', () => {
  const comp = new ICAL.Component(ICAL.parse(icsCalendar(EVENTS, { name: 'OpenGlazier' })));
  expect(
    comp
      .getAllSubcomponents('vevent')
      .map((e) => new ICAL.Event(e).startDate.toJSDate().toISOString()),
  ).toEqual(EVENTS.map((e) => e.start.toISOString()));
});
it('escapes "Smith, J; \\"Unit 4\\" \\\\ rear" and round-trips it through ical.js (Review Focus 5)', () => {
  /* … */
});
it('folds a 200-character line of é and emoji: every line ≤ 75 octets, no split character, CRLF, unfolds to the original', () => {
  /* Buffer.byteLength per line */
});
// feed.test.ts
it('rotate shows the URL once; the old token is 404 at once; DELETE turns the feed off', async () => {
  /* … */
});
it('the feed omits cancelled visits and visits outside −30 d…+365 d; SEQUENCE is the visit version', async () => {
  /* … */
});
it("run sheet (fake renderer) lists the day's visits in order for one crew member", async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/scheduling` → FAIL on the new files.
- [ ] **Step 3: Implement**; contract describe for the feed and run-sheet routes; `pnpm add -D --filter @openglazier/api ical.js` (name it in the report).
- [ ] **Step 4: Run** the same command + contract + route-table tests → PASS; `pnpm --filter @openglazier/api test:pdf` prints a SYNTHETIC run sheet through real Chromium.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(scheduling): tokenised read-only ICS feed (rotate, revoke) and the daily run sheet PDF"`

**Deviations (Tasks 5–8, lane B, branch `p7-laneB-scheduling-api`):**

- `findConflicts` sorted with the runtime's default-locale `localeCompare`; it now uses a fixed `Intl.Collator('en', { sensitivity: 'base' })` (`crewNameOrder`) with crew-id and visit-id tiebreaks, tested with a reversed `localeCompare`. `compareCrew` (active first, name, id) is exported for every crew list; `GET /crew-members` sorts in JS, not SQL (Postgres collation depends on the server locale).
- `GET /visits` leaves out `CANCELLED` visits and has no `status` filter; `GET /work-orders/:id/visits` keeps them (scheduling.md v1.1).
- ORS: `api.openrouteservice.org` was shut down in November 2026; the official migration table maps `/v2/directions` to `api.heigit.org/openrouteservice/v2/directions` ([ORS forum, 2026-04-28](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912)). `ORS_BASE_URL` defaults to `https://api.heigit.org/openrouteservice`; the adapter is used only with `ORS_API_KEY`. After a failure it uses the straight line for 5 minutes, so an outage does not cost a 10 s timeout per pair. Conflicts ask routing only for the pairs `findConflicts` compares (a dry run with a recording `drive`), sequentially. `AppDeps.routing` is optional so tests pass a fake.
- `mintToken(tx, subjectId, now, kind = 'quote', expiresAt = now + 90 d)` keeps the quote callers unchanged; `findToken(db, raw, now, kind = 'quote')` returns `subjectId`. Token rows take `created_at` from the app clock.
- `queueReminder`/`visitReminderDue` live in `visits.ts` (appointments.ts imports visits.ts; the reverse would be a cycle). Confirming does not queue a reminder: `email.send` is a standard-policy pg-boss queue, which does not enforce `singletonKey`, so a re-send after the reminder fired would send a second one. The same limit makes a visit moved away and back to the same start before its reminder fires get two (`shortcut:` in `queueReminder`).
- Appointment answers on a visit whose work order is completed or cancelled are `409 ILLEGAL_TRANSITION`, like a cancelled visit. A new `arrivalWindowMinutes` counts as a reschedule (plan text; the v1 doc said start or end only).
- `shared/log.ts` masks `/api/appointments/<token>` and `/api/calendar/<token>` like portal tokens. `createRecordingJobQueue` records `opts`.
- Feed privacy: customer name and site address only, no phone or email; the printed run sheet carries the phone. Run-sheet `crew` label is the member's name; an unknown `crewMemberId` is `400`.

---

## Lane C: web scheduling

### Task 9: Data layer and MSW mocks

**Files:**

- Create: `apps/web/src/features/schedule/api.ts`, `apps/web/src/mocks/schedule-handlers.ts`, `apps/web/src/mocks/schedule-handlers.test.ts`
- Modify: `apps/web/src/mocks/work-db.ts` (state: crew, blocks, visits, scheduling settings, appointment tokens, feed), `mocks/browser.ts`, `test/server.ts`

**Interfaces:**

- Produces query options and mutations mirroring `features/procurement/api.ts`: `crewQuery`, `blockedTimeQuery(from, to)`, `visitsQuery(from, to, crewMemberId?)`, `workOrderVisitsQuery(woId)`, `unscheduledQuery`, `schedulingSettingsQuery`, `calendarFeedQuery`, `appointmentQuery(token)`, and `crewApi`, `blocksApi`, `visitsApi` (`create`, `update`, `cancel`, `link`), `schedulingSettingsApi`, `feedApi` (`rotate`, `revoke`), `appointmentApi` (`confirm`, `requestChange`), `runSheetUrl(date, crewMemberId?)`. Every visit mutation invalidates `['visits']`, `['jobs']` and `['work-orders']`.
- The mock computes `conflicts` with the real `findConflicts` (drive = `null`: `shortcut: no routing in the mock, buffer only`) and refuses what the api refuses: stale version → 409 `CONFLICT`; a completed/cancelled WO → 422 `WO_NOT_SCHEDULABLE`; end ≤ start or > 16 h → 400 `endsAt`; an unknown crew id → 400 `crewMemberIds.<i>`; edit of a cancelled visit → 409 `ILLEGAL_TRANSITION`; confirm with an old `startsAt` → 409 `APPOINTMENT_CHANGED`; a bad token → 404. Mock-only shortcuts (named in the file): the run sheet answers `503 EXTERNAL_SERVICE_ERROR`; the feed body is a two-line placeholder.

- [ ] **Step 1: Write the failing test**

```ts
it('mock: book → move to tomorrow → the list for tomorrow has it; a stale version is 409', async () => {
  /* … */
});
it('mock: two visits for one crew member overlapping → both carry CREW_DOUBLE_BOOKED', async () => {
  /* … */
});
it('mock: appointment confirm with an old startsAt is 409 APPOINTMENT_CHANGED', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/mocks/schedule-handlers.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command + `pnpm --filter @openglazier/web exec vitest run` → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): scheduling data layer and MSW mocks that refuse what the api refuses"`

### Task 10: The calendar: week and day views, drag to reschedule (S1, S2, S3, S4, S6, S8)

**Files:**

- Create: `features/schedule/{SchedulePage,WeekView,DayView,VisitCard,UnscheduledList,layout}.tsx/ts`, `features/schedule/{layout.test.ts,schedule.test.tsx}`
- Modify: `router.tsx` (`/schedule` with `?view=week|day&date=YYYY-MM-DD&visit=`, lazy), `Shell.tsx` (`['/schedule', 'Schedule']` in `WORK_NAV`), `routes/coming-soon.tsx` (drop `schedule`)

**Interfaces:**

```ts
// layout.ts — pure
export interface Placed {
  readonly id: string;
  readonly top: number;
  readonly height: number;
  readonly col: number;
  readonly cols: number;
} // top/height in minutes from dayStart
export function layoutDay(
  visits: readonly { id: string; startMin: number; endMin: number }[],
): Placed[]; // overlapping visits share the width: greedy columns per cluster
export function dropToStart(
  date: string,
  offsetPx: number,
  pxPerMin: number,
  dayStartHour: number,
  tz: string,
): Date; // snapped to 15 min, via zonedToUtc
export function bookedMinutes(visits: readonly { startMin: number; endMin: number }[]): number; // union length (S1 total time)
```

- **Week view:** 7 day columns from `weekStartsOn`, hours `dayStartHour…dayEndHour` (visits outside still show, clipped with an arrow), each day header with its date and "6 h 30 booked". Cards: kind, WO number, customer, local time range, crew colour bar (first member's colour, dots for the rest), status badge (Confirmed / Change requested), highlight badge (S4), red outline + tooltip listing `conflicts[].message` (S8). Blocked time is a hatched band.
- **Day view:** one lane per active crew member + "Unassigned", each with its booked total. Dropping on another lane replaces that member in `crewMemberIds` (kept otherwise).
- **Drag:** cards are `draggable`; a drop computes the new start with `dropToStart`, keeps the duration, and `PUT`s with `version`; a 409 shows the "Changed on another device" alert with Reload. **Keyboard / touch:** every card is a button opening the `VisitDialog` (Task 11), which has date and time inputs, so drag is never the only way.
- **Unscheduled list** (side panel on desktop, a drawer on a phone): WOs from `unscheduledQuery`, draggable onto the calendar (creates a visit with the kind's default duration).
- Navigation: previous/next/today; the URL holds view and date; `?visit=` opens that visit's dialog (the ICS link target).
- All dates and times shown in the company timezone (`useCompany().timezone`), formatted with `Intl` and `zonedParts`; no `new Date().getHours()`.

- [ ] **Step 1: Write the failing tests**

```ts
it('layoutDay: 9–12 and 11–13 share two columns; 13–14 is alone', () => {
  /* … */
});
it('dropToStart snaps to 15 min and maps back to the drop date and time in the company zone (Review Focus 1)', () => {
  /* round trip via zonedParts */
});
it('bookedMinutes counts an overlap once', () => {
  /* … */
});
it('week view shows a booked visit with its crew colour and a red conflict outline', async () => {
  /* MSW */
});
it('dragging a visit to the next day column PUTs the same duration and it shows there after refetch (roadmap exit)', async () => {
  /* fireEvent.dragStart/drop with dataTransfer */
});
it('day view: dropping on another crew lane reassigns the visit', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/schedule` → FAIL.
- [ ] **Step 3: Implement** with Mantine (`Paper`, `Badge`, `Tooltip`, `SegmentedControl`) and CSS grid; no new dependency.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): schedule week and day views with crew lanes, conflicts and drag to reschedule"`

### Task 11: Visit dialog, work-order panel, scheduling settings, run sheet

**Files:**

- Create: `features/schedule/{VisitDialog,SchedulingSettings,AppointmentLinkDialog}.tsx`, `features/schedule/visit-dialog.test.tsx`
- Modify: `features/jobs/WorkOrdersPanel.tsx` (each WO lists its visits, "Schedule" opens `VisitDialog`), `routes/settings.tsx` (tab `scheduling`, code-split)

**Interfaces:**

- `VisitDialog`: for a WO (create) or a visit (edit): date and time (local), duration (defaults from settings by kind), arrival window, crew multi-select (active members, colour swatches), highlight, notes; shows the visit's conflicts live after save; "Cancel visit"; "Send appointment link"; "Directions" (`directionsUrl`, new tab); "New measure WO" when opened from the calendar without a WO.
- `AppointmentLinkDialog` (follows quotes' `SendDialog`): the URL with Copy, a `mailto:` to the customer's email with the link and the local time, and "Reminder emails start in a later phase" until Phase 9.
- `SchedulingSettings`: crew list (add, rename, colour, deactivate), default durations, travel buffer, reminder hours, day hours, week start, and **Calendar feed**: off / on; "Create link" shows the URL and `webcal://` link once with Copy and "Regenerate (the old link stops working)"; "Turn off".
- Schedule page header: "Run sheet" → `runSheetUrl(date, crew?)` for the shown day (F10).

- [ ] **Step 1: Write the failing tests**

```ts
it('Schedule on an install WO prefills 4 h and the next weekday 08:00 local, and saves', async () => {
  /* … */
});
it('moving a confirmed visit in the dialog shows "Needs the customer to confirm again"', async () => {
  /* … */
});
it('the calendar feed link is shown once; regenerate replaces it', async () => {
  /* … */
});
it('an inactive crew member cannot be picked', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/schedule/visit-dialog.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with the house patterns (`fields.tsx`, `applyFieldErrors`, `WriteError`).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): visit dialog, work-order visits, appointment link, scheduling settings, calendar feed and run sheet"`

### Task 12: The customer's appointment page

**Files:**

- Create: `features/schedule/AppointmentPage.tsx`, `features/schedule/appointment.test.tsx`
- Modify: `router.tsx` (public `a/$token`, beside `p/$token`)

**Interfaces:**

- Public, no shell, follows `PortalPage`: company name and phone, "Your install" + local date and arrival window ("arriving between 8:00 and 10:00", in the company timezone with its name), address, WO number; **Confirm** (sends the shown `startsAt`), **Ask for a different time** (textarea, required). After confirming: "Confirmed — see you on …". A 409 `APPOINTMENT_CHANGED` refetches and says "The time has changed — please check the new time". `CANCELLED`: "This appointment was cancelled — call us". 404: the portal's "This link is not valid" page.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows the arrival window in the company timezone and confirms', async () => {
  /* … */
});
it('a changed time on confirm reloads with the new time (Review Focus 2)', async () => {
  /* … */
});
it('asking for a change needs a message and then shows "We will be in touch"', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/schedule/appointment.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): customer appointment page: confirm or ask for a different time"`

---

### Deviations (Tasks 9–12, branch `p7-laneC-scheduling-web`)

- Follows scheduling.md **v1.1**: the calendar trusts `GET /visits` to leave cancelled visits out; the work-order panel filters them from its history list; a new arrival window counts as a reschedule ("Needs the customer to confirm again"); the mock sorts crew with the shared `compareCrew` and filters blocked time by `crewMemberId`.
- **Month view added** (the owner asked for day, week and month): a 6-week grid (the api's 42-day cap); dropping on a day keeps the visit's local time. Week and day are as planned.
- Files: one `TimeGrid.tsx` (week and day time grid, month grid, `VisitCard`) instead of `WeekView`/`DayView`/`VisitCard`/`UnscheduledList`; `VisitDialog.tsx` also holds `AppointmentLinkDialog` and `BlockDialog`.
- **Blocked time UI** (no task named one): "Block time" on the schedule (everyone or one member, a date and hours, a reason); a hatched band opens it to remove it.
- **Accessible drag:** besides the dialog, a focused card moves with Alt+↑/↓ (15 min) and Alt+←/→ (a day, same local time); every move or booking is announced in a polite live region; crew and conflicts are the card's `aria-describedby`.
- Overlapping cards cascade (each runs to the column's right edge, later ones on top) instead of splitting the width, so the earlier card stays readable; a tooltip shows the whole card.
- The unscheduled list is a strip above the calendar on every screen (no drawer); touch books through its dialog, since HTML drag and drop does not work on touch.
- Not done: "New measure WO" from an empty calendar slot (book from the job page or the list); the appointment link's email has no customer address (the Visit carries none), as quotes' `SendDialog`.
- `e2e/schedule.spec.ts` (mock) covers Task 19’s two schedule tests. `e2e-real/phase7.spec.ts` (schedule from the job page, the customer confirms by link, the card shows Confirmed, the ICS feed has the confirmed event) runs on this branch, which carries lane B’s Tasks 5–8, and passed `pnpm e2e:real`.

## Lane D: railing designer (packages)

### Task 13: Schema and SYNTHETIC rules

**Files:**

- Create: `packages/core/src/design-modules/railing/{schema.ts,rules.ts,fixtures.test-support.ts,schema.test.ts}`
- Modify: `packages/core/src/design-modules/shower/scene.ts` (export `headingOf`; no behaviour change)

**Interfaces:**

```ts
const size = z.int().positive().max(MAX_COORD_TICKS);
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,11}$/); // panel ids are `${runId}-${n}`
const turnDeg = z.int().min(-179).max(179).default(0); // at the END of the run, + = left; ignored on the last run
export const RailingRun = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('panels'),
    id,
    length: MeasureInput /* horizontal, along the glass line, end point to end point */,
    rake: z
      .object({ riseTicks: size, goingTicks: size, direction: z.enum(['up', 'down']) })
      .optional(),
    turnDeg,
  }),
  z.object({
    kind: z.literal('gate'),
    id,
    opening: MeasureInput /* glass edge to glass edge (or wall/post face) */,
    hinge: z.enum(['start', 'end']),
    selfClosing: z.boolean().default(true),
    turnDeg,
  }),
]);
export const RailingInput = z.object({
  system: z.enum(['base-shoe', 'standoff', 'spigot', 'post-clamp']),
  glazing: z.enum(['dry', 'wet']).default('dry'), // base shoe only
  use: z.enum(['guard', 'pool-fence']).default('guard'),
  location: z.enum(['other', 'interior-dwelling', 'exterior-dwelling-low']).default('other'), // picks the NBC 9.8.8.3 height
  glass: z.object({
    type: z.string().min(1),
    thicknessTicks: size,
    safety: z.enum(['tempered', 'laminated']).default('tempered'),
  }),
  height: MeasureInput, // top of the guard (cap top, or glass top with no cap) above the walking surface / nosing line
  cap: z.enum(['none', 'square-cap', 'round-handrail']).default('square-cap'),
  ends: z.object({ start: z.enum(['wall', 'free']), end: z.enum(['wall', 'free']) }),
  runs: z.array(RailingRun).min(1).max(20), // unique ids (refine)
  edgework: z.enum(['flat-polish', 'pencil']).default('flat-polish'),
});
export const RAILING_DEFAULT_RULES: RuleSet; // DEFAULT_RULES + the params below, no placements
```

SYNTHETIC params (`TODO(real-data)`; sources in the research section):

| Param                                   | Ticks  | Meaning                                    |
| --------------------------------------- | ------ | ------------------------------------------ |
| `railing.code.guardHeightTicks`         | 342400 | 1070 mm (NBC 9.8.8.3(1))                   |
| `railing.code.guardHeightDwellingTicks` | 288000 | 900 mm (9.8.8.3(2), (3))                   |
| `railing.code.stairGuardHeightTicks`    | 288000 | 900 mm above the nosing line               |
| `railing.code.sphereTicks`              | 32000  | 100 mm (9.8.8.5(1); pool fences too)       |
| `railing.code.handrailMinTicks`         | 276800 | 865 mm (9.8.7.4)                           |
| `railing.code.handrailMaxTicks`         | 308800 | 965 mm                                     |
| `railing.code.poolFenceHeightTicks`     | 576000 | 1.8 m (Alberta private pool)               |
| `railing.code.poolLatchHeightTicks`     | 480000 | 1.5 m latch                                |
| `railing.minGlassTicks`                 | 3840   | 12 mm (tapered-plate base shoe, standoffs) |
| `railing.capDropTicks`                  | 8128   | 1": cap top to glass top                   |
| `railing.wallGapTicks`                  | 2032   | 1/4" glass to wall                         |
| `railing.cornerGapTicks`                | 4064   | 1/2" each side of a run-to-run junction    |
| `railing.baseShoe.jointGapTicks`        | 2032   | 1/4"                                       |
| `railing.baseShoe.maxPanelTicks`        | 487680 | 60"                                        |
| `railing.baseShoe.glassBottomTicks`     | 4064   | 1/2" setting block above the deck          |
| `railing.baseShoe.shimSpacingTicks`     | 97536  | one dry-glaze shim set per 12" of glass    |
| `railing.baseShoe.cementPerTicks`       | 780288 | one tube of glazing cement per 96" of shoe |
| `railing.standoff.jointGapTicks`        | 4064   | 1/2"                                       |
| `railing.standoff.maxPanelTicks`        | 390144 | 48"                                        |
| `railing.standoff.glassBottomTicks`     | −48768 | 6" below the deck                          |
| `railing.standoff.edgeTicks`            | 32512  | 4" hole centre from the side edge          |
| `railing.standoff.row1Ticks`            | 16256  | 2" above the glass bottom                  |
| `railing.standoff.row2Ticks`            | 40640  | 5"                                         |
| `railing.standoff.holeTicks`            | 7112   | 7/8"                                       |
| `railing.spigot.jointGapTicks`          | 6400   | 20 mm                                      |
| `railing.spigot.maxPanelTicks`          | 384000 | 1200 mm                                    |
| `railing.spigot.glassBottomTicks`       | 16000  | 50 mm                                      |
| `railing.post.widthTicks`               | 12192  | 1 1/2" square post                         |
| `railing.post.gapTicks`                 | 2032   | 1/4" glass to post                         |
| `railing.post.maxPanelTicks`            | 390144 | 48"                                        |
| `railing.post.glassBottomTicks`         | 24384  | 3"                                         |
| `railing.gate.hingeGapTicks`            | 3200   | 10 mm                                      |
| `railing.gate.latchGapTicks`            | 3200   | 10 mm                                      |
| `railing.gate.maxWidthTicks`            | 320000 | 1000 mm gate glass                         |
| `railing.gate.hingePairRatingGrams`     | 80000  | 80 kg (hinge data sheet)                   |
| `railing.gate.latchDropTicks`           | 32000  | latch 100 mm below the gate glass top      |

- [ ] **Step 1: Write the failing tests**

```ts
it('RailingInput rejects duplicate run ids, a 21st run and a turn of 180°', () => {
  /* … */
});
it('a gate has no rake (schema); turnDeg defaults to 0', () => {
  /* … */
});
it('RAILING_DEFAULT_RULES parses as a RuleSet and every param is namespaced railing.*', () => {
  /* … */
});
it('headingOf(90) is exactly { cos: 0, sin: 1 } (shower export)', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/railing/` → FAIL (`Cannot find module './schema.js'`).
- [ ] **Step 3: Implement** as specified; shower goldens must not move.
- [ ] **Step 4: Run** the same command + `pnpm exec vitest run packages/core/src/design-modules/shower` → PASS.
- [ ] **Step 5: Commit** — `git add packages/core && git commit -m "feat(railing): input schema and SYNTHETIC railing rules with cited code params"`

### Task 14: Run layout: panel widths, junctions, plan points

**Files:**

- Create: `…/railing/layout.ts`, `…/railing/layout.test.ts`

**Interfaces:**

```ts
export interface RunSlot {
  readonly runId: string;
  readonly kind: 'panels' | 'gate';
  readonly start: Vec2;
  readonly end: Vec2;
  readonly heading: Heading; // plan, ticks
  readonly lengthTicks: number;
  readonly startElevTicks: number;
  readonly riseTicks: number; // rise over this run (0 when level; signed by direction)
  readonly panels: readonly {
    readonly id: string;
    readonly along: number;
    readonly widthTicks: number;
  }[]; // `along` = left edge from run start
  readonly ends: readonly [JunctionEnd, JunctionEnd]; // 'wall' | 'free' | 'corner' (turn ≠ 0) | 'joint' (turn 0) | 'gate'
}
export function layoutRuns(
  input: RailingInput,
  rules: RuleSet,
): { readonly runs: readonly RunSlot[]; readonly diagnostics: readonly Diagnostic[] };
```

Rules (gap at an end of a **panels** run): `wall` → `wallGap`; `free` → 0; next to a gate → 0 (the gate owns its gaps); `corner`/`joint` → `cornerGap`. Post-clamp adds the post: a post centred on every non-wall end (`post.width / 2 + post.gap`), wholly on the panels side at a gate (`post.width + post.gap`), and between panels (`joint = post.width + 2 × post.gap`); other systems use their `jointGap`. Then `avail = L − gapStart − gapEnd`, `n = ⌈(avail + joint) / (maxPanel + joint)⌉`, `w = toTicks((avail − (n − 1) × joint) / n, 'down')` (leftover < n ticks, never oversize). A gate's glass = `opening − hingeGap − latchGap`. Plan: start (0, 0), heading 0; `end = along(start, heading, L)` (shower's `along`, `nearest`); the next heading is `heading + turnDeg` through `headingOf`. Elevation: a raked run's rise is `toTicks(L × rise / going, 'down')`, `+` up / `−` down; the next run starts at the end elevation. Diagnostics: `RUN_TOO_SHORT` (error, `avail ≤ 0` or a gate glass ≤ 0: no panels), `MEASURE_MISSING`/`MEASURE_APPROXIMATE` from `validate` on `height`, every run `length` and gate `opening`.

- [ ] **Step 1: Write the failing tests** (the roadmap exit case first)

```ts
const IN = 8128;
it('deck with 2 corners (R1 120" wall→, 90°, R2 96", 90°, R3 120" →wall), base shoe: 2 × 59 1/2", 2 × 47 3/8", 2 × 59 1/2" (roadmap exit)', () => {
  const r = layoutRuns(DECK_2_CORNERS, RAILING_DEFAULT_RULES);
  expect(r.runs.map((s) => s.panels.map((p) => [p.id, p.along, p.widthTicks]))).toEqual([
    [
      ['R1-1', 2032, 483616],
      ['R1-2', 487680, 483616],
    ], // 120" − 1/4" − 1/2" = 969264; (969264 − 2032) / 2
    [
      ['R2-1', 4064, 385064],
      ['R2-2', 391160, 385064],
    ], // 96" − 2 × 1/2" = 772160; (772160 − 2032) / 2
    [
      ['R3-1', 4064, 483616],
      ['R3-2', 489712, 483616],
    ],
  ]);
  expect(r.runs.map((s) => [s.start, s.end])).toEqual([
    [
      { x: 0, y: 0 },
      { x: 975360, y: 0 },
    ],
    [
      { x: 975360, y: 0 },
      { x: 975360, y: 780288 },
    ],
    [
      { x: 975360, y: 780288 },
      { x: 0, y: 780288 },
    ],
  ]);
});
it('stair: R1 48" level wall→ (47 1/4") then R2 99" up 7/11, free end → 2 × 49 1/8" (399288); R2 rises 63" (512064)', () => {
  /* … */
});
it('pool fence: R1 3000 mm wall→ 3 × 315056, gate 1000 mm → 313600 glass, R2 2000 mm → 2 × 316800', () => {
  /* … */
});
it('post-clamp: an L of 96" + 96" free ends, 1 corner → posts at both ends and the corner; panel widths hand-calculated', () => {
  /* … */
});
it('a run shorter than its end gaps → RUN_TOO_SHORT, no panels, never a negative width', () => {
  /* … */
});
it('a turn of 45° puts R2 on headingOf(45) with nearest-tick points', () => {
  /* … */
});
it('2438.4 mm on an imperial install gives exactly the 96" layout', () => {
  /* 780288 ticks */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/railing/layout.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Only the panel share divides; every gap subtraction is exact.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add packages/core && git commit -m "feat(railing): run layout: equal panels per run, junction gaps, posts, gates, plan points and stair elevations"`

### Task 15: Panels (rake), hardware, caps and shoes with mitres; SPI and render additions; SAMPLE prices

**Files:**

- Create: `…/railing/{panels.ts,hardware.ts}`, `…/railing/{panels.test.ts,hardware.test.ts}`
- Modify: `packages/core/src/design-engine/spi.ts`, `packages/render/src/scene3d/build.ts`, `packages/render/src/drawings/plan.ts`, `apps/web/src/features/design/designer-shell.tsx` (`Bom`: a "Cut" column when any line has `cut`, lengths with `formatCut`), `packages/pricing/src/sample-book.ts`, `packages/pricing/src/po-lines.ts` (one `shortcut:` comment), tests `packages/render/src/scene3d/build.test.ts`, `packages/render/src/drawings/plan.test.ts`, `packages/pricing/src/sample-book.test.ts`

**SPI (additive; shower, flat-glass and entrance goldens must not move):**

```ts
export interface BomLine {
  /* … */ readonly cut?: {
    readonly mark: string;
    readonly mitreDeciDeg: readonly [number, number];
  };
} // mitres at the start/end, tenths of a degree off square
export interface SceneFitting {
  readonly role: 'hinge' | 'clamp' | 'handle' | 'patch' | 'standoff' | 'spigot';
  readonly at: Vec2;
}
// SceneGraph.rails[]: role += 'shoe' | 'cap' | 'post'; `toHeightTicks?: number` (height at `to`; a post is vertical at `from`, from heightTicks to toHeightTicks)
export interface PlanView {
  /* … */ readonly labels?: readonly { readonly text: string; readonly at: Vec2 }[];
}
```

Render: `FITTING_IN.standoff = [2, 2]`, `FITTING_IN.spigot = [2, 8]` (SYNTHETIC look); rail sizes per role (`shoe` 4" × 2.5", `cap` 1.5" × 1.5", `post` 1.5" square); a rail with `toHeightTicks` is pitched along its 3D direction (render may use `Math.hypot`/`atan2`: nothing there is hashed); `drawPlanSvg` prints each label as `<text class="label">` (escaped).

**Interfaces:**

```ts
export interface PlacedPanel extends Panel {
  readonly runId: string;
  readonly along: number;
  readonly bottomElevTicks: number;
}
export function sizePanels(
  input: RailingInput,
  runs: readonly RunSlot[],
  rules: RuleSet,
): { readonly panels: readonly PlacedPanel[]; readonly diagnostics: readonly Diagnostic[] };
export function fitHardware(
  input: RailingInput,
  runs: readonly RunSlot[],
  panels: readonly PlacedPanel[],
  rules: RuleSet,
): {
  readonly panels: readonly PlacedPanel[]; // + standoff holes
  readonly bom: readonly BomLine[];
  readonly ratings: ReadonlyMap<string, number>; // gate id → hinge pair grams
  readonly fittings: ReadonlyMap<string, readonly SceneFitting[]>;
  readonly rails: NonNullable<SceneGraph['rails']>;
  readonly diagnostics: readonly Diagnostic[];
};
```

- **Glass height** `gh = height − (cap === 'none' ? 0 : capDrop) − glassBottom(system)` (standoff's bottom is negative, so its glass is taller). A level panel is `rect(w, gh)`. A raked panel: `dy = toTicks(w × rise / going, 'down')`; up: outline `[(0,0), (w,dy), (w,dy+gh), (0,gh)]`, down: `[(0,dy), (w,0), (w,gh), (0,dy+gh)]`; `cutSize = { w, gh + dy }`. Roles: panels `fixed`, gates `door`. Edgework all edges `input.edgework`.
- **Caps and shoes:** one piece per panels run (cap when `cap !== 'none'`; shoe when `base-shoe`), `lengthTicks` = the run's centre-line length less `wallGap` at a wall end (0 at corners, joints, gates and free ends), raked: `toTicks(Math.sqrt(Lc² + riseC²), 'down')` with `riseC = toTicks(Lc × rise / going, 'down')`; `cut = { mark: runId, mitreDeciDeg: [|turn before| × 5, |turn after| × 5] }` (0 at walls, free ends, gates and turn-0 joints). Extras: `GENERIC-CAP-RAKE-CONNECTOR` per turn-0 joint where the rake changes, `GENERIC-CAP-END` / `GENERIC-SHOE-END-CAP` per free end, `GENERIC-CAP-WALL-BRACKET` per wall end.
- **BOM per system (SYNTHETIC SKUs):** base shoe: `GENERIC-BASE-SHOE` (lin ft), dry → `GENERIC-SHOE-DRY-SHIMS` ⌈w / shimSpacing⌉ per panel, wet → `GENERIC-GLAZING-CEMENT` ⌈Σ shoe / cementPer⌉; standoff: `GENERIC-STANDOFF` × 4 per panel and 4 holes `h1…h4` (7/8", at (`edge`, `row1`), (`edge`, `row2`), (`w − edge`, …), y shifted by `toTicks(x × dy / w, 'nearest')` on a rake); spigot: `GENERIC-SPIGOT` × 2 per panel at `toTicks(w / 4, 'down')` and `w −` that; post-clamp: `GENERIC-POST` (each, `lengthTicks` = height) per post, `GENERIC-RAIL-CLAMP` × 2 per panel side; cap `GENERIC-CAP-SQUARE` or `GENERIC-HANDRAIL-ROUND` (lin ft). Gate: hinge side neighbour glass (not post-clamp) → `GENERIC-POOL-HINGE-G2G` × 2, wall or post → `GENERIC-POOL-HINGE-W2G` × 2, free/none → `GATE_HINGE_UNSUPPORTED` (error); latch side → `GENERIC-POOL-LATCH` × 1, free → `GATE_LATCH_UNSUPPORTED` (error); `ratings.set(gateId, hingePairRating)`.
- **Scene fittings:** `standoff` at each hole, `spigot` under the glass at each spigot, `hinge` × 2 at the gate's hinge edge (6" from top and bottom), `handle` (the latch) at `gh − latchDrop`. Rails: `shoe`, `cap` (with `toHeightTicks` on a rake), `post`.
- **SAMPLE lines** (`TODO(real-data)`: never quote from them): every SKU above (lin ft for `GENERIC-BASE-SHOE`, `GENERIC-CAP-SQUARE`, `GENERIC-HANDRAIL-ROUND`; each otherwise). Glass `clear|4064` and `hole:upto-1in` already exist.

- [ ] **Step 1: Write the failing tests**

```ts
it('roadmap exit: the 2-corner deck caps are R1 119 3/4" [0, 45°], R2 96" [45°, 45°], R3 119 3/4" [45°, 0]; the shoes match', () => {
  const caps = fit(DECK_2_CORNERS).bom.filter((l) => l.sku === 'GENERIC-CAP-SQUARE');
  expect(caps.map((l) => [l.cut?.mark, l.lengthTicks, l.cut?.mitreDeciDeg])).toEqual([
    ['R1', 973328, [0, 450]],
    ['R2', 780288, [450, 450]],
    ['R3', 973328, [450, 0]],
  ]);
});
it('exit deck glass: 6 panels 41 1/2" high (337312); 28 dry shim sets (5 + 5 + 4 + 4 + 5 + 5)', () => {
  /* … */
});
it('stair panel R2-1: dy 254092, outline as specified, cut size 49 1/8" × 65 3/4" (Review Focus 7)', () => {
  /* … */
});
it('stair cap R2 is floor(√(804672² + 512064²)) = 953785 with one rake connector at the R1/R2 joint', () => {
  /* … */
});
it('pool gate: 313600 × 560000, 2 G2G hinges, 1 latch, rating 80 kg; weight 54451 g passes; at 40 kg → DOOR_TOO_HEAVY (Review Focus 8)', () => {
  /* validate with ratings */
});
it('a gate hinged on a free end → GATE_HINGE_UNSUPPORTED and no hinge lines', () => {
  /* … */
});
it('standoff panels: 4 holes, each passes HOLE_TOO_CLOSE_TO_EDGE and HOLE_TOO_SMALL for 1/2" and 3/4" glass', () => {
  /* … */
});
// render
it('a cap rail with toHeightTicks is pitched; a post is vertical; standoff and spigot boxes are named fitting:<role>:<panel>:<i>', () => {
  /* … */
});
it('drawPlanSvg prints plan labels; shower/flat-glass/entrance plan goldens are unchanged', () => {
  /* … */
});
// pricing
it('SAMPLE_BOOK prices every railing SKU (lin ft for shoe, cap and handrail)', () => {
  /* list pinned in railing/module.test.ts too */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/railing packages/render packages/pricing` → FAIL on the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command + `pnpm exec vitest run packages/core` → PASS, other goldens unchanged.
- [ ] **Step 5: Commit** — `git add packages apps/web/src/features/design/designer-shell.tsx && git commit -m "feat(railing): raked panels, hardware per system, caps and shoes with mitre marks, gates; SPI rails/fittings/labels; SAMPLE prices"`

### Task 16: Code-clause checks (D14 for railings)

**Files:**

- Create: `…/railing/checks.ts`, `…/railing/checks.test.ts`

**Interfaces:**

```ts
export function codeChecks(
  input: RailingInput,
  runs: readonly RunSlot[],
  panels: readonly PlacedPanel[],
  rules: RuleSet,
): readonly Diagnostic[];
```

| Code                          | Severity | When                                                                                                           | Message cites                                  |
| ----------------------------- | -------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `GUARD_TOO_LOW`               | warning  | per run: `height` < the level value for `location`, or on a rake < the stair value (`other`: level)            | NBC 2020 9.8.8.3 (NBC(AE) 2023)                |
| `OPENING_OVER_SPHERE`         | warning  | any designed gap ≥ `sphere`: joint, wall, 2 × corner, gate hinge/latch, glass bottom above the walking surface | NBC 9.8.8.5(1); pool fence: Alberta 100 mm     |
| `TOP_RAIL_REQUIRED`           | warning  | `base-shoe`, `cap: 'none'`, `tempered`                                                                         | manufacturer evaluation report                 |
| `HANDRAIL_HEIGHT`             | warning  | `round-handrail` on a raked run and `height` outside `handrailMin…Max`                                         | NBC 9.8.7.4                                    |
| `POOL_FENCE_TOO_LOW`          | warning  | `pool-fence` and `height` < `poolFenceHeight`                                                                  | Alberta private pool guidance (1.8 m)          |
| `POOL_GATE_NOT_SELF_CLOSING`  | warning  | `pool-fence` and a gate with `selfClosing: false`                                                              | same                                           |
| `POOL_LATCH_TOO_LOW`          | warning  | `pool-fence` and `glassBottom + gh − latchDrop` < `poolLatchHeight`                                            | same (1.5 m)                                   |
| `GATE_TOO_WIDE`               | warning  | gate glass > `gate.maxWidth`                                                                                   | hardware convention (SYNTHETIC)                |
| `GLASS_THICKNESS_UNSUPPORTED` | warning  | `thicknessTicks` < `minGlass`                                                                                  | Tapered-plate base shoe / standoff glass range |
| `LOADS_NOT_CHECKED`           | info     | always, once                                                                                                   | NBC Table 9.8.8.2                              |

Every warning message ends "Check with the authority having jurisdiction." and prints lengths with `formatMeasured` in the design's units (e.g. "Guard 42\" is under 1070 mm required for this location (NBC 2020 9.8.8.3(1)). Check with the authority having jurisdiction."). Targets: the run's first panel id or the gate id.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [341376, true],
  [342392, true],
  [343408, false],
])('location other: height %i → GUARD_TOO_LOW %s (Review Focus 6)', (h, warns) => {
  /* … */
});
it('dwelling stair: 35 3/8" (287528) warns, 35 7/16" (288036) passes', () => {
  /* … */
});
it('pool fence template: no warnings; 1500 mm → POOL_FENCE_TOO_LOW and POOL_LATCH_TOO_LOW; selfClosing false → POOL_GATE_NOT_SELF_CLOSING', () => {
  /* … */
});
it('a 110 mm joint gap rule → OPENING_OVER_SPHERE citing 9.8.8.5(1)', () => {
  /* … */
});
it('post-clamp glass 4" above the deck (101.6 mm) → OPENING_OVER_SPHERE; 3" passes', () => {
  /* … */
});
it('base shoe without a cap in tempered glass → TOP_RAIL_REQUIRED; laminated → none', () => {
  /* … */
});
it('every railing design has exactly one LOADS_NOT_CHECKED info and no code check is an error', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/railing/checks.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** — `git add packages/core && git commit -m "feat(railing): code-clause warnings (guard height, 100 mm sphere, top rail, handrail, pool fence and gate)"`

### Task 17: Scene, plan labels, templates, module, golden hashes, registry and merged rules

**Files:**

- Create: `…/railing/{scene.ts,templates.ts,module.ts,module.test.ts,scene.test.ts,__golden__/railing.json}`, `packages/render/src/scene3d/railing.test.ts`, `packages/render/src/dxf/__golden__/railing-deck-2-corners.dxf`
- Modify: `packages/core/src/design-modules/{registry.ts,rules.ts,index.ts}` (`railing: railingModule`; `DESIGN_DEFAULT_RULES.params` += `RAILING_DEFAULT_RULES.params`; export `RailingInput`, `RAILING_DEFAULT_RULES`), `scripts/dxf-audit.sh` input list if it enumerates files

**Interfaces:**

```ts
export const railingModule: DesignModule<RailingInput>; // id 'railing', version 1
export function railingScene(
  panels: readonly PlacedPanel[],
  runs: readonly RunSlot[],
  fittings: ReadonlyMap<string, readonly SceneFitting[]>,
  rails: NonNullable<SceneGraph['rails']>,
  input: RailingInput,
): { readonly scene: SceneGraph; readonly plan: PlanView };
export const RAILING_TEMPLATES: readonly Template<RailingInput>[];
```

Scene: each panel's transform turns it about the vertical by its run's snapped heading (entries from `headingOf`, exact at 0/±1 for 90° multiples) and places its local origin at `along(run.start, heading, along)` and `y = bottomElevTicks` (= run start elevation + `toTicks(along × rise / going, 'nearest')` + glass bottom), in inches. A gate gets `hinge.axis` on its hinge edge and `swingDeg` ±90 (away from the pool side = toward plan −y; `TODO(real-data)`: swing direction). Plan: one segment per panel, one label per run (`R1` at the run midpoint, nudged 3" off the glass line). Labour (SYNTHETIC): `railing.install.panel` 45 min, `.gate` 90, `.post` 20.

Templates (SYNTHETIC, `TODO(real-data)`: the owner's usual jobs): `deck-2-corners` (the exit case: base shoe dry, 1/2" clear tempered, 43", square cap, wall ends, 120" / 96" / 120" with two 90° corners), `stair-landing` (base shoe, 36", interior dwelling, 48" level + 99" at 7/11 up, free end), `pool-fence-gate` (spigot, 1/2", 1800 mm, no cap, exterior-dwelling-low, 3000 mm + 1000 mm gate + 2000 mm), `deck-standoff` (standoff, 3/4", 43", round handrail, 144" free ends), `deck-posts` (post-clamp, 1/2", 43", 96" + 96" L, free ends).

`solve` = `layoutRuns` → `sizePanels` → `fitHardware` → `codeChecks` → `validate(panels, { rules, hingeRatingGrams: ratings, requiredMeasures: [], measures: [] })` → `railingScene`; diagnostics de-duplicated in that order.

- [ ] **Step 1: Write the failing tests**

```ts
it.each(RAILING_TEMPLATES.map((t) => t.id))(
  'golden: template %s has no errors and its pinned hash',
  (id) => {
    /* as entrance */
  },
);
it('the golden file pins exactly the five templates at the module version', () => {
  /* … */
});
it('DESIGN_DEFAULT_RULES gives every railing, entrance, shower and flat-glass template the same hash as its own defaults', () => {
  /* … */
});
it('integers only, except scene transforms', () => {
  /* nonIntegers */
});
it('railing solve sources use no engine-dependent Math functions', () => {
  /* the entrance source scan on railing/ */
});
it('fuzz: solveById never throws; no panel is wider than its system max or its run', async () => {
  /* fast-check, 300 runs */
});
it('scene: R2 panels are turned 90° (entries 0/±1); the gate swings about its hinge edge', () => {
  /* … */
});
it('plan labels R1, R2, R3 equal the cap and shoe cut marks (roadmap exit: labels match)', () => {
  /* … */
});
// packages/render/src/scene3d/railing.test.ts (core may not import render)
it('roadmap exit: the deck DXF has 6 CUT outlines and reads back within 1 tick; buildScene has 3 rail:cap and 3 rail:shoe boxes', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/core/src/design-modules/` → FAIL (`railing` is not registered).
- [ ] **Step 3: Implement**; add `railing` to `DESIGN_MODULES` and its type; pin the hashes on the first green run; write the DXF golden and audit it with `bash scripts/dxf-audit.sh`.
- [ ] **Step 4: Run** the same command + `pnpm exec vitest run packages/render packages/pricing` → PASS, other goldens unchanged; `packages/core` coverage ≥ 90%.
- [ ] **Step 5: Commit and push at once** — `git add packages scripts && git commit -m "feat(railing): module, five templates with pinned hashes, 3D with gate swing, labelled plan, merged default rules (Task 17)"`

### Deviations (Tasks 13–17, branch `p7-laneD-railing-core`)

- **Hand-calc fix (Task 14):** the pool fence's R1 was `3 × 314666 (2 ticks left)`, which takes a 10 mm wall gap. With the 1/4" wall gap: 960000 − 2032 = 957968, n = ⌈(957968 + 6400) / 390400⌉ = 3, (957968 − 2 × 6400) / 3 = **315056** exactly (proof in `layout.test.ts`). Every other hand-calc passed as written.
- Template hashes (module version 1): `deck-2-corners` 5ab24ba0a50c8724, `stair-landing` fca3936c89236cfc, `pool-fence-gate` d497793685c84325, `deck-standoff` 3979d7a060a223eb, `deck-posts` bdfc0b241e601934.
- Post-clamp: at a free end, corner or joint the post **replaces** the corner gap (glass stops `post.width / 2 + post.gap` from the junction point, 1" by default); a corner or joint post is counted once, on the earlier run.
- `codeChecks` takes a fifth argument, `units`: the design's value prints in its units, the code value in mm ("Guard 42\" is under 1070 mm …").
- No "gap under the glass" opening on a base shoe (the glass sits in the shoe) or a standoff (its glass runs below the deck).
- Run ends next to a gate count as free ends for caps and shoes (`GENERIC-CAP-END`, `GENERIC-SHOE-END-CAP`, mitre 0).
- A down rake's `bottomElevTicks` is the outline's local y = 0, its low (end-side) bottom corner; standoff holes and clamps follow the bottom edge by interpolating it.
- Pool hinges sit 6" from the gate glass's top and bottom as a module constant (SYNTHETIC), not a rule param. `GENERIC-POST` is one BOM line, qty = posts, `lengthTicks` = guard height.
- `shower/scene.ts` exports `along` and `Heading` as well as `headingOf`. The railing test fixtures read the templates instead of repeating their inputs.
- The fuzz bounds rakes to rise ≤ 12" over going ≤ 24". Lane E (Task 18) made the schema refuse a rake steeper than 45° (rise > going, error at `rake.riseTicks`) or a going under 4" (`rake.goingTicks`); no template hash moved, so the module stays version 1.
- **Not done in this lane** (files owned elsewhere): the BOM "Cut" column in `apps/web/src/features/design/designer-shell.tsx` (lane E) and the `shortcut:` comment in `packages/pricing/src/po-lines.ts` (price-sheet lane). `scripts/dxf-audit.sh` needed no edit: it audits every `__golden__/*.dxf`.

---

## Lane E: railing web and parity

### Task 18: The railing designer page, api parity and cross-engine hashes

**Files:**

- Create: `apps/web/src/features/design/{RailingDesignerPage.tsx,railing-form.ts,railing-form.test.ts}`, `apps/web/src/routes/railing.test.tsx`
- Modify: `router.tsx` (`designs/railing` with `?template=`, `designs/railing/$designId`), `features/design/DesignsPage.tsx` (label "Railing & pool fence"), `mocks/design-handlers.ts` (accept `railing`; delete Task 1's guard), `apps/api/src/modules/design/application/save-design.ts` (delete the guard and its skipped test), `apps/web/e2e/shower-parity.spec.ts` (railing templates in the module loop), `apps/api/src/modules/design/parity.test.ts`, `apps/api/src/modules/design/price.test.ts` (railing templates: no MISSING_PRICE)

**Interfaces:**

```ts
export function fieldsOf(
  input: RailingInput,
): readonly { key: string; label: string; ticks: number | undefined }[]; // 'height', 'runs.<i>.length', 'runs.<i>.opening', 'runs.<i>.rake.riseTicks', 'runs.<i>.rake.goingTicks'
export function setField(input: RailingInput, key: string, ticks: number | undefined): RailingInput;
export function addRun(input: RailingInput, kind: 'panels' | 'gate', at: number): RailingInput; // ids R1…/G1… (next free)
export function rakeDegrees(rise: number, going: number): string; // display only, e.g. "32.5°" (Math.atan2, never hashed)
export function RailingDesignerPage(): JSX.Element;
```

The page follows `EntranceDesignerPage` on `designer-shell.tsx`: templates; system, glazing (base shoe), use, location, cap, glass thickness (1/2", 5/8", 3/4") and safety; height with the approximate toggle; ends; the run strip (add panels run / gate, remove, move; per run length, "stairs" toggle with rise and going and the shown angle, turn at its end (−135, −90, −45, 0, 45, 90, 135 or a number)); a gate's opening, hinge end and self-closing; live solve; 3D with "Open gates"; plan (with run labels) and elevation drawings; one SVG per panel; cut list; hardware with the "Cut" column (mark, length rounded down, "45° / 45°" mitres); diagnostics with the code clauses; price; Save; DXF download.

- [ ] **Step 1: Write the failing tests**

```ts
it('fieldsOf/setField round-trip runs.1.length; addRun inserts G1 after R1', () => {
  /* … */
});
it('the deck template shows cut-list caps R1 119 3/4" 0° / 45°, R2 96" 45° / 45°, R3 119 3/4" 45° / 0°', async () => {
  /* MSW */
});
it('typing a 42" height shows GUARD_TOO_LOW with "NBC 2020 9.8.8.3" and blocks nothing', async () => {
  /* … */
});
it('parity: every railing template solved in the CpuPool has the core golden hash', async () => {
  /* apps/api parity.test.ts */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/design/railing-form.test.ts src/routes/railing.test.tsx && pnpm --filter @openglazier/api exec vitest run src/modules/design/parity.test.ts src/modules/design/price.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same commands, then `pnpm --filter @openglazier/web e2e:docker -- shower-parity.spec.ts` → PASS in Chromium, Firefox and WebKit (the stair template's raked panels are the cross-engine case).
- [ ] **Step 5: Commit** — `git add apps && git commit -m "feat(web): /designs/railing designer with live solve, 3D gates, labelled plan, cut list with mitres, code warnings; railing parity in every engine"`

---

### Deviations (Task 18, branch `p7-laneE-railing-web`)

- Field keys are the input paths (`height.valueTicks`, `runs.<i>.length.valueTicks`, `runs.<i>.opening.valueTicks`, `runs.<i>.rake.riseTicks|goingTicks`), so `setField` is flat-form's `setIn` (now exported) with no per-key code. `removeRun`, `moveRun` and `runElevations` (each run unfolded to face the front) live in `railing-form.ts` too.
- The guards Task 18 was to delete were already gone (integrator, 74eb74b); the mock and `save-design.ts` needed no edit.
- Shared: `Pick` moved from `EntranceDesignerPage.tsx` to `designer-shell.tsx`; `LengthInput` takes an optional `error` (the schema's word on a too-steep stair); `Views`/`Viewer3D` take `leaf` ("Open gate"); the hardware table has a "Cut" column (`R1: 0° / 45°`) and prints cut-to-length pieces rounded down (`formatCut`).
- `drawPlanSvg` scales its font and glass stroke by `max(1, span / 60")`: a 120" deck plan had 2.5" text and hairlines. Run marks keep their whole text box in view. Plans up to 60" across with no labels are byte-identical.
- Core: the rake schema refuses rise > going (over 45°) and a going under 4"; no golden moved, module version stays 1.
- `e2e/railing.spec.ts` was started here (deck, stair, pool gate: solves, no blocking, fits the screen, Open gate, shots); Task 19 adds the DXF and save checks to it.

---

### Task 19: End-to-end (mock and real) and the phase exit check

**Files:**

- Create: `apps/web/e2e/{schedule,railing}.spec.ts`, `apps/web/e2e-real/phase7.spec.ts`
- Modify: `docs/roadmap.md` (Phase 7 exit ticks, only if they hold)

- [x] **Step 1: Write the failing tests**

```ts
// e2e/schedule.spec.ts (MSW, desktop + phone)
test('book an issued WO from the unscheduled list, drag it to tomorrow, reload: it is on tomorrow (roadmap exit)', async ({
  page,
}) => {
  /* locator.dragTo */
});
test('the customer page confirms; the calendar card shows Confirmed', async ({ page, context }) => {
  /* … */
});
// e2e/railing.spec.ts (MSW, desktop + phone)
test('deck with 2 corners → 6 cut-list rows, caps with 45° mitres, plan labels R1–R3, 3D canvas, DXF with 6 CUT outlines', async ({
  page,
}) => {
  /* … */
});
test('pool fence template → Open gates swings the gate in 3D', async ({ page }) => {
  /* screenshot */
});
// e2e-real/phase7.spec.ts (real api, Postgres, Caddy, Chromium)
test('schedule an install for a WO, drag it to tomorrow, reload → persisted; the job WO shows the new date', async ({
  page,
}) => {
  /* … */
});
test('appointment link: an anonymous context confirms through Caddy; the visit is CONFIRMED and the diary has the entry', async ({
  browser,
  request,
}) => {
  /* … */
});
test('calendar feed: create, fetch through Caddy → text/calendar with the visit UID; regenerate → old URL 404', async ({
  request,
}) => {
  /* … */
});
test('the run sheet is a real PDF', async ({ request }) => {
  /* %PDF- */
});
```

- [x] **Step 2: Run them to verify they fail** — `pnpm --filter @openglazier/web e2e:docker` and `pnpm e2e:real` → FAIL on the new specs.
- [x] **Step 3: Fix what the e2e finds** in the task that owns the code; record it under a Deviations heading in this plan.
- [x] **Step 4: Run everything**

Run: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build && bash scripts/dxf-audit.sh && pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real`
Expected: all exit 0.

Then check the roadmap's Phase 7 exit criteria:

- dragging a visit to tomorrow persists it (Tasks 6, 10 + e2e mock and real);
- two seeded addresses about 35 km apart by highway give 20–35 min through OpenRouteService; with the key unset the straight line answers (Task 6: the fallback always runs; the ORS case runs when `ORS_API_KEY` is set: run it once on the dev box with the owner's key and record "ORS: <n> min" in the roadmap; it does not block the merge);
- the ICS feed validates with `ical.js` (Task 8);
- railing: the roadmap's "L-shaped run with 2 corners" is the `deck-2-corners` template (three runs, two 90° corners): 45° mitres, cut-list marks equal the plan labels, with 3D (Tasks 15, 17, 18 + e2e).

- [x] **Step 5: Commit** — `git add apps/web docs/roadmap.md && git commit -m "test(e2e): phase 7 schedule drag, appointment confirm, ICS feed, run sheet; railing designer (mock and real)"`

### Deviations (Task 19, branch `p7-T19-exit`)

- The mock specs already covered the two schedule tests and the three railing layouts; this task added the deck test (6 cut-list rows, R2 caps 45° / 45°, plan marks R1–R3, Save, DXF with 6 CUT outlines) and, at 390 px, that the visit dialog's Save is fully on screen. Open gate stays in the layout loop.
- `e2e-real/phase7.spec.ts` keeps one schedule test that carries on after the feed check: drag the card to the next day, reload, `scheduledFor` and the job's work-order panel follow; a second `POST /calendar-feed` makes the old URL 404; `GET /run-sheet` is a `%PDF-`. The railing test saves `deck-2-corners`, reads the server price, matches the stored `resultHash`, and counts 6 CUT outlines in the downloaded DXF.
- **Real-stack finding:** `seed-sample` loads one active Prairie book (glass and edgework only), and an active book replaces `SAMPLE_BOOK`, so every railing hardware line is `MISSING_PRICE` on the real stack. The spec asserts the glass is priced and every missing key is `GENERIC-*` hardware; seeding a SAMPLE hardware book is left to the catalogue owner.
- Owed fixes folded in: the visit dialog's action row is sticky at the bottom of the modal (Save no longer needs a scroll at 390 px); `Viewer3D` fits the bounding sphere to the narrower of the vertical and horizontal fov (`fitDistance`, unit-tested) and sets the camera aspect before the first fit, so a portrait viewer frames the whole railing (every designer; no hash moved).
- The `email.send` handler moved from `main.ts` to `apps/api/src/email-worker.ts` so `email-worker.test.ts` runs it on real pg-boss (Testcontainers): a visit moved before its reminder fires logs one reminder, for the new start.
- Phase 6 leftovers were already fixed on main (sticky first column on phone tables, `actualMarginBp` null before anything is received, WO drawings full width); nothing changed.
- Exit: the ORS live case is skipped (no `ORS_API_KEY` on the dev box); run `ORS_API_KEY=… pnpm --filter @openglazier/api exec vitest run src/modules/scheduling/routing.test.ts` once and record "ORS: <n> min" in the roadmap.

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
bash scripts/dxf-audit.sh && pnpm --filter @openglazier/api test:pdf && pnpm e2e:real
```

Expected: exit 0, `packages/core` and `packages/pricing` coverage ≥ 90%. Then run `ponytail:ponytail-audit` for the phase and push.

## Open questions for the owner (none block the build)

1. How many crew members do you schedule, with what names and colours? What are your usual work hours, travel buffer between sites, and visit lengths for a measure, an install and a service call? Today: 07:00–18:00, 15 min, 60/240/90 min (SYNTHETIC).
2. Should customers get a reminder the day before (24 h today), and should moving a confirmed visit always ask them to confirm again?
3. An OpenRouteService API key (free tier) for drive times? Without one, times are straight-line estimates. Do you want sites geocoded from their address automatically (one more call per new site)?
4. Do you want a map view of the day's visits, or are the "Directions" links enough? A map adds one code-split library.
5. Which railing systems do you install (base shoe, standoffs, spigots, post and clamp, or another line)? Their glass tables (max panel width by height and thickness, tempered vs laminated) replace the SYNTHETIC 60"/48"/1200 mm maxima and gaps.
6. What guard heights does your permit office expect on decks and stairs (1070 mm everywhere, or 900 mm for single houses)? Which pool-fence rule do you build to (1.8 m and a 1.5 m latch today), which pool gate hinges and latches, and which way must gates swing?
7. Cap and handrail: which profiles, do you mitre corners on site or use corner fittings, and how do you join a cap from level to a stair rake (adjustable connector today)?

Already open from earlier phases (repeat in the phase report): entrance patch-fitting line and templates, floor closers and gaps, transoms, fins, sliding tracks; the PO self-check wording; custom job statuses; shower deductions and hinge ratings; supplier price sheets; Flexijet sample exports.
