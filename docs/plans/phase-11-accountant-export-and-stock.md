# Phase 11: Accountant Export and Stock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** for any period the owner picks, the accountant gets a GST/HST summary (collected, by code), the invoices, credit notes, payments and refunds of the period and the receivables aging at its end, as five CSV files and one PDF, with every total tied to the Phase 9 ledger; and hardware stock goes up when a PO is received, down when the owner records "used on job", and a dashboard card lists every item at or below its reorder point.

**Architecture:** No new tables, no new context, no migration.

- **Export (I13)** reads the ledger Phase 9 built for it: the views `v_billing_documents`, `v_billing_tax_lines`, `v_billing_payments` through `ledgerDocuments`, `ledgerTaxLines`, `ledgerPayments` and `openBalances` from `billing/index.ts` (Task 12 of Phase 9). Every money row is append-only or frozen at issue, and every date on it (`issued_on`, `received_on`, `refunded_on`) is a company-local `date` fixed when the row was written, so a period is a plain `BETWEEN from AND to` on those dates and an old period's GST never changes. One pure function, `accountantExport()` in `packages/pricing`, turns the rows into the export and computes four tie checks (receivables roll-forward, documents, tax lines, aging). `packages/documents` renders it as CSV (through Phase 10's shared CSV helper) and as printable HTML for the existing Chromium `PdfRenderer`. The api part is a CRUD file pair in the `reporting` context (spec §2.3: "report views, CSV export").
- **Stock (A8)** uses the columns that exist since `0003_catalog`: `hardware_items.on_hand` and `reorder_point`. Receiving a PO adds the **change** in received quantity of hardware lines that carry a catalogue SKU (absolute quantities under the PO row lock, so a replay adds nothing); "Use from stock" on a job subtracts through the existing `idempotent()` helper; both are one atomic `on_hand = on_hand ± n` that also bumps the row's `version`. A `low-stock` dashboard card lists `on_hand <= reorder_point`. The job diary records each use (no movement ledger, spec A8).
- **I8 stays deferred** (Phase 12). The `AccountingSync` port stays a spec entry: no interface file and no adapter are written, because nothing would call them. The ledger read model is what a later QuickBooks adapter reads.

**Tech Stack:** TypeScript strict, zod 4, Fastify 5, Prisma 6 + Postgres 16, `puppeteer-core` (existing PDF pool), React 19 + Mantine 9 + TanStack Router/Query, MSW, Vitest, Playwright. **No new dependencies.** CSV goes through Phase 10's helper (interface assumed below); no zip library (one link per file).

**Spec:** [`../spec.md`](../spec.md) §1.8 rows I13 (built), I8 (stays D, Phase 12), I11; §1.10 A8; §1.9 P8 (cards); §2.3 (`reporting`, `procurement` "stock counts"); §2.4 (idempotency keys, optimistic `version`); §2.5 (money); §3 (`hardware_items`, billing ledger views); §5 items 3–4; §7 E2E flow 1 ("the accountant export lists it"). Roadmap: [Phase 11](../roadmap.md#phase-11-accountant-export-and-stock). ADRs 001, 012.

**Base:** `origin/main` with Phase 10 (`0011_*`) merged; where Phase 10's Deviations renamed something below, its Deviations win. On main at `d19bfea` and used as-is (names checked against the code):

- billing (`apps/api/src/modules/billing/index.ts`): `ledgerDocuments(db, from, to)`, `ledgerTaxLines(db, from, to)`, `ledgerPayments(db, from, to)` (refunds negative, `kind: 'payment' | 'refund'`, `on`), `openBalances(db, asOf)` (every issued non-credit invoice, zero and negative balances included; documents issued, payments/refunds/credit notes dated on or before `asOf`), `aging`, `applyPayment(tx, jobs, p: GatewayPayment)` (sets `received_on = companyToday(tx, p.receivedAt)`); `billing/application/payments.ts` `recordManual` (`lockedInvoice`, `fieldError('receivedOn', 'Not after today')`), `dateOnly` (`billing/domain/invoice.ts`); `billing/billing.test-support.ts`: `acceptedJob(t, api, customerOverrides)`, `issueNew`, `issue`, `ownerClient`, `first`.
- contracts (`packages/contracts/src/billing.ts`): `LedgerDocumentRowSchema`, `LedgerTaxRowSchema` (`rateBp` is a `BpSchema` integer string), `LedgerPaymentRowSchema`, `AGING_BUCKETS`, `PAYMENT_METHODS`, `INVOICE_KINDS`; `BpSchema`, `MoneySchema`, `HardwareItemSchema`, `HardwareItemInputSchema` (`onHand`, `reorderPoint`) from `catalog.ts`; `PoLineInputSchema`/`PoLineWriteSchema`/`PoLineSchema` (`sku` only on the output) from `procurement.ts`; `DASHBOARD_CARDS`, `DashboardItemSchema` (`kind: job | quote | po | task`) from `reporting.ts`; `addDays` from `zoned.ts`; `IDEMPOTENCY_HEADER` from `field.ts`.
- pricing: `agingBucket(dueOn, asOf)` (`billing.ts`); core: `Money` (`cents`, `zero`, `add`, `sub`, `neg`, `equals`, `isZero`, `isNegative`, `format`, `toJSON`).
- documents: `layout(branding, title, body)`, `esc`, `calendarDate` (`layout.ts`), `Branding`.
- api shared: `idempotent(prisma, { scope, key, request, now, ttlDays }, run)` (`shared/http/idempotency.ts`), `companyToday`/`todayIn` (`shared/today.ts`), `PdfRenderer` + `createFakePdfRenderer` (`%PDF-FAKE\n` + HTML), `NotFoundError`, `fieldError` (`shared/errors.ts`), `addEntry` (diary), `sendPdf`, `originOf`, `companyBranding(prisma, storage)` (all from `sales/index.ts`); `buildDbTestApp(db, { clock, … })`, `completeSetup`, `createRecordingJobQueue` (`test-app.ts`); `startTestDb` (`shared/db/test-db.ts`).
- procurement: `createPurchaseOrderService` `receive` (locks the PO with `lockPo`, absolute `receivedQty`, a no-change receive is a `200` no-op whatever its version, `qty` map of final received quantities), `typed()` line mapper, `po_lines.sku`/`length_ticks`; `procurement.test-support.ts`: `procurementApp()` (`ctx.api`, `ctx.db`, `ctx.supplier(name)`), `TICKED`, `codeOf`, `first`; `procurement/index.ts` exports `overduePurchaseOrders`.
- reporting: `createDashboardService({ prisma, quotes, clock })` with `TITLES`, the `items` record and `bySince` (`modules/reporting/service.ts`); `reportingRoutes` (`routes.ts`).
- catalog: `PUT /catalog/hardware/:id` (full `HardwareItemInput & { version }`, `409 CONFLICT` on a stale version) via `updateMany({ where: { id, version } })` in `catalog/service.ts`.
- web: `apiFetch` (`api/client.ts`, takes `headers`), `features/field/uuid.ts` (never `crypto.randomUUID`), `features/catalog/HardwarePage.tsx` + `RowsTable`, `features/billing/InvoicesPage.tsx`, `features/jobs/JobPage.tsx`, `features/procurement/PurchaseOrderPage.tsx`, `features/dashboard/DashboardPage.tsx` (`SINCE: Record<DashboardItem['kind'], string>`), `mocks/{billing,procurement,workflow,catalog}-handlers.ts`, `mocks/browser.ts`, `test/server.ts`, `e2e-real/owner.ts`.

**Assumed from Phase 10 lane 0 (shared CSV helper).** Phase 10's plan is written in parallel, so this plan builds against this interface; if Phase 10 shipped a different shape, Task 3 adapts its calls and records it under Deviations; if it shipped none, Task 3 adds exactly this file (one function, its test) and says so.

> **Integrator note:** Phase 10 Task 1 ships the CSV writer as `toCsv(columns, rows)` in `packages/contracts/src/csv.ts`, exported from `@openglazier/contracts`. Use that one; do not create `packages/documents/src/csv.ts`. The interface below was assumed before Phase 10 was planned, so adapt the calls as Task 3 Step 3 says.

```ts
// packages/documents/src/csv.ts, exported from '@openglazier/documents'
/** A money cell is written as a plain decimal ("-105.00"), never prefixed; numbers raw; null empty. */
export type CsvCell = string | number | { readonly cents: string } | null;
/**
 * RFC 4180: comma-separated, \r\n line ends, a field quoted when it holds `"`, `,`, CR or LF (`"` doubled).
 * Formula-injection guard (OWASP "CSV Injection"): a *string* cell starting with `=`, `+`, `-`, `@`,
 * TAB or CR gets a leading `'`. Money and number cells are never guarded, so "-105.00" stays a number.
 */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string;
```

If Phase 10 also exports a reply helper (e.g. `sendCsv(reply, text, filename)`), Task 6 uses it; otherwise Task 6 sets the three headers itself.

---

## Global Constraints

- Single user (spec §0.2). Every route here needs the owner session and, on non-GET, `x-csrf-token`.
- **Money:** `Money` (integer cents, `bigint`, CAD), JSON `{ cents: string }`. The export only **sums** stored cents; it never multiplies by a rate and never re-rounds, so every figure is a sum of rows the documents already printed (each document's GST was rounded half-up on its own, Phase 9 Review Focus 5). No floats in `packages/pricing` (existing lint rule).
- **Periods are company-local dates.** `from`/`to` are `YYYY-MM-DD`, inclusive. Documents count by `issued_on`, payments by `received_on`, refunds by `refunded_on`, aging uses balances as of `to`. Those dates were computed in the instance time zone when the row was written (`todayIn(tz, now)`, `companyToday(tx, receivedAt)`), so SQL compares dates only, never `AT TIME ZONE` or `::date` on an instant (Phase 7 rule). The default period (no query) is the previous calendar quarter of `companyToday`. **Never hard-code a UTC offset; date tests use `America/Regina`** (UTC−6 all year; newer tzdata moved Alberta to permanent UTC−6, so `America/Edmonton` expectations differ by machine).
- **Ties are computed, not hoped for.** The export carries `ties` (four booleans and the roll-forward amounts). Tests require all four `true` on the SYNTHETIC ledger. If one is ever `false` the PDF and the page say **"DOES NOT TIE: do not file from this export"** instead of hiding it. The five reads run in one `REPEATABLE READ` transaction, so a payment committed mid-export cannot break a tie.
- **A void or a credit note is reflected exactly once:** each issued document appears once, in its own section, in the period of its own `issued_on`. "Void" is a full credit note (Phase 9 decision: no VOID status). An invoice voided in a later period stays in its own period's invoice list; the credit note is in the later period's credit-note list.
- **Card surcharges and refunds (explicit treatment):** a surcharge is never GST and never in a tax row (CRA GI-200: an exempt financial service when shown and charged separately); it is listed per payment, summed as `gst.surcharges`, and added to the suggested line 101 (which includes exempt supplies). A refund returns money only: it changes GST **only** when the owner also issues a credit note (RC4022), so refunds appear in the payments section (negative, with their surcharge share) and reopen the invoice's balance in the aging list, and the PDF says so in one sentence. Neither is a special case in code: both are sums of ledger rows.
- **CSV injection:** every text cell (customer names come from the frozen invoice snapshot, which the customer's own input fills) goes through the helper's guard. Money cells are typed money cells, never strings.
- **Stock is idempotent and concurrency-safe:** every change is one SQL `on_hand = on_hand ± n` (no read-modify-write), receiving adds only `newReceivedQty − oldReceivedQty` under the existing PO row lock, "used on job" runs inside `idempotent()` (advisory lock on the key), every stock change bumps `hardware_items.version` (a catalogue edit opened before it answers `409 CONFLICT` instead of overwriting the count), and multi-row updates go in SKU order (no deadlock between two receives).
- Contract first: Task 1 writes `docs/contracts/accountant.md` v1 and the zod mirror, and bumps `procurement.md`, `reporting.md` and `catalog.md`, before any route. `contract.test.ts` hits every new route; the MSW mocks refuse what the api refuses.
- **No migration.** The stock columns exist (`0003_catalog`) and the ledger views exist (`0010_billing_comms`). `0012_stock` is **not used**; if a lane finds it needs a schema change, it stops and reports instead of writing one.
- Every SYNTHETIC value (customer names, amounts, reorder points) is labelled `SYNTHETIC`; `TODO(real-data)` where the owner's first real quarter will become a fixture.
- The repo is public: docs, fixtures and tests name no person, host or address and no supplier or hardware manufacturer; use `example.com` and `SYNTHETIC …` names.
- Gate after every task: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck` (and `pnpm -w build` before reporting). 90% coverage on `packages/pricing`. Run `pnpm --filter @openglazier/api exec prisma generate` after every rebase before lint.
- Integrator-owned files touched (smallest edit, call out in the report): `apps/api/src/app.ts` (one `register` + `stock` into `procurementRoutes`), `apps/api/src/contract.test.ts` (one `describe` + three `it`s in procurement/reporting before `covers every route`), `packages/contracts/src/index.ts` (one export line), `packages/documents/src/index.ts` and `packages/pricing/src/index.ts` (export lines), `apps/web/src/router.tsx` (one route), `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts` (one handler list each), `docs/roadmap.md`, `docs/spec.md` (rows I13, A8 notes), `README.md` (Task 13).

## Review Focus

1. **A void in the period, a credit note on an older invoice.** Expected (SYNTHETIC ledger below): Q1 2027 lists INV-000003 once under invoices and its full credit note CN-000001 once under credit notes, so its GST nets to zero; the December 2026 export lists INV-000001 and no credit note; CN-000002 (on INV-000004) is in Q1, credits `INV-000004`, and the GST summary shows it as a negative row and as suggested line 107. Test in Tasks 2 and 6.
2. **The period edge in company time.** Expected (company zone `America/Regina`): the final invoice issued at 05:30Z on 2027-04-01 (23:30 on March 31 local) is in Q1 with `issuedOn 2027-03-31`; the card payment at 06:30Z (00:30 on April 1 local) is in Q2 only. With no query, at 05:30Z the default period is Q4 2026; at 06:30Z it is Q1 2027. Test in Task 6.
3. **Surcharges and refunds.** Expected: a $753.11 credit-card payment with $18.07 surcharge and a $300.00 refund returning $7.20 of surcharge give payments $904.98, surcharges $10.87, charged $915.85; no tax row names a surcharge; suggested line 101 = net subtotals $617.25 + $10.87 = $628.12. The refunded invoice reopens at $300.00 in the aging list, and GST does not move (no credit note). Test in Tasks 2 and 6.
4. **Every total ties.** Expected: opening receivables $753.11 + documents $648.12 − payments $904.98 = closing $496.25 = aging buckets (current $196.25 + 91+ $300.00); Σ subtotals + Σ tax = Σ totals; Σ tax rows = Σ document tax. A closing balance 1¢ off makes `rollForward` and `aging` false and the PDF says "DOES NOT TIE". Test in Tasks 2, 4, 6.
5. **A customer named `=HYPERLINK("http://example.com")`.** Expected: in every CSV the cell starts with `'` (the helper's guard) and no line has a cell starting with `=`; a negative amount stays `-753.11` (a number, not `'-753.11`). Test in Tasks 3 and 6.
6. **A manual payment dated before its invoice was issued.** Expected: `400 receivedOn` ("Not before the invoice date …"), nothing written; this is what keeps the roll-forward exact (a payment can never sit in a period before its invoice exists). Test in Task 5.
7. **A PO receive replayed, raced, corrected or stale.** Expected (SYNTHETIC hinge, on hand 1, reorder at 2): receive 3 of 4 → on hand 4; the same receive again → 4; two concurrent identical receives → 4; correcting the line to 2 → 3; a changed receive with a stale `version` → `409 CONFLICT` and on hand unchanged; a glass line, a hardware line without a catalogue SKU and a cut-to-length hardware line never touch stock. Test in Task 7.
8. **"Used on job" double-clicked, raced, or edited in a stale tab.** Expected: the same `Idempotency-Key` twice → one decrement and the same `201` body; the same key with a different body → `422 IDEMPOTENCY_KEY_REUSED`; five concurrent uses of 1 with different keys → on hand drops by exactly 5; a receive of +3 racing a use of 1 → net +2; the hardware edit form opened before a use → `409 CONFLICT` on save. Test in Task 8.
9. **The low-stock card.** Expected: an item with `on_hand <= reorder_point` is listed (`On hand 1 · reorder at 2`), equal counts too, a negative count too; an item without a reorder point never; the card can be hidden and reordered like the others. Test in Task 9.

---

## Research (cited)

Official CRA (canada.ca) sources, read 2026-12-23. This section explains what the export suggests; **it is not tax advice, and the accountant decides** (questions at the end). The page and the PDF carry the same sentence.

| Rule                                                                                                                                                                                                                                                                                                                        | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | What the export does                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GST/HST is payable (and collectible) on the **earlier** of the day the customer pays and the day payment is due; the CRA "usually" treats payment as due on the invoice date (ETA s. 168(1), 152(1)). Partial and progress payments each follow the same rule.                                                              | [Instructions for preparing a GST/HST return](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/instructions-preparing-return.html); [GST Memorandum 300-6-7, Partial payments](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/g300-6-7/partial-payments-gst-300-6-7.html); [RC4052 (progress payments)](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4052/rc4052-gst-hst-information-home-construction-industry.html)        | GST counts in the period of the document's `issued_on`. OpenGlazier takes payments only against an issued invoice, and Task 5 refuses a manual payment dated before it, so "earlier of" is always the invoice date here.   |
| Line 101: total revenue **including zero-rated and exempt supplies**, excluding GST/HST and PST, rounded to the dollar. Line 103: GST/HST collected or collectible. Electronic returns since 2024-05-13 also have line 104 (adjustments added) and 107 (adjustments deducted).                                              | [Instructions for preparing a GST/HST return](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/instructions-preparing-return.html); [Calculate the net GST/HST](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/calculate-net-gst-hst.html)                                                                                                                                                                                       | Suggested line 101 = Σ document subtotals (credit notes negative) + net card surcharges (exempt). Suggested line 103 = Σ GST/HST on the period's invoices. Shown in cents; the accountant rounds.                          |
| A credit note that refunds or credits GST lets the supplier **deduct** that GST in the reporting period **in which the credit note is issued** (ETA s. 232); the note must say it is a credit note and show the supplier's name and BN, the customer's name, the date and the tax credited (or the rate and totals).        | [RC4022, General Information for GST/HST Registrants (credit notes, returned goods)](https://www.canada.ca/content/dam/cra-arc/formspubs/pub/rc4022/rc4022-24e.pdf); line 107 for such deductions: [GST/HST Info Sheet on psychotherapy, §63](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/25-3/application-of-gst-hst-to-psychotherapy-counselling-therapy-services.html), [GST111 Part G ("GST/HST part of credit notes issued" → line 107)](https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/gst111/gst111-fill-13e.pdf) | Credit notes count by their own `issued_on`. Their GST is shown separately as **suggested line 107**, and also netted per code, because many bookkeepers net it into line 103 instead. The accountant picks (question A1). |
| A credit-card surcharge shown and charged separately is consideration for an **exempt financial service**: no GST/HST.                                                                                                                                                                                                      | [GST/HST Info Sheet GI-200](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-200/application-gst-hst-credit-card-surcharges.html)                                                                                                                                                                                                                                                                                                                                                                                                   | Never in a tax row (Phase 9 put it on the payment row); summed separately; part of suggested line 101, not 103.                                                                                                            |
| A refund or price reduction without a credit note changes nothing on the return; with one, the GST deduction follows the note.                                                                                                                                                                                              | [RC4022](https://www.canada.ca/content/dam/cra-arc/formspubs/pub/rc4022/rc4022-24e.pdf) ("If you do not adjust, refund, or credit the amount of the GST/HST … you do not have to adjust your net tax")                                                                                                                                                                                                                                                                                                                                                                 | Refunds are cash rows in the payments section only. The PDF notes: "A refund changes GST only when a credit note is issued with it."                                                                                       |
| Quick Method filers enter **GST-included** revenue from eligible taxable supplies on line 101 and exclude exempt and zero-rated supplies; the remittance rate for a service business with a permanent establishment in a non-participating province (Alberta) is 3.6%; eligibility ends above $400,000 of taxable supplies. | [RC4058, Quick Method of Accounting](https://www.canada.ca/content/dam/cra-arc/formspubs/pub/rc4058/rc4058-25e.pdf); [Streamlined Accounting (GST/HST) Regulations s. 15(5)](https://laws-lois.justice.gc.ca/eng/regulations/SOR-91-51/FullText.html)                                                                                                                                                                                                                                                                                                                  | `gst.quickMethodBase` = Σ document totals (GST included, credit notes negative, surcharges excluded). The export never applies a remittance rate: that is the accountant's call (question A2).                             |
| Keep GST/HST records **six years** after the end of the year they relate to; electronic records must stay in an electronically readable, usable format, and a hard copy does not replace them.                                                                                                                              | [GST/HST records to keep](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/gst-hst-records-keep.html); [GST/HST Memorandum 15-2, Electronic Records](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/15-2/electronic-records.html) (s. 286(3), (3.1))                                                                                                                                                                                                               | Issued documents and payments are immutable in the database and backed up (Phase 13); the export is regenerated on demand and CSV is a common interchange format. Archiving each filed period's files is question A6.      |

Flagged for the accountant (each is in "Questions for the accountant" with a safe default): line 107 vs netting credit notes into 103; Quick Method or regular; GST on **deposit** invoices at issue (OpenGlazier invoices deposits as partial payments, so GST is charged when the deposit invoice is issued, RC4052 "progress payments"); Stripe fees and input tax credits (line 106) are **not** in OpenGlazier (sales side only); whether a filed period should be locked against backdated manual payments (payments and aging can move, GST cannot).

## Decisions this plan makes (one line each)

- The export lives in `modules/reporting/accountant.{ts,routes.ts}` (spec §2.3 puts CSV export in `reporting`); it reads billing only through `billing/index.ts`, adds no tables and no views.
- One JSON route builds the export; the five CSV routes and the PDF route render the same object, so the page, the files and the PDF cannot disagree.
- Five CSV files (`gst-summary`, `invoices`, `credit-notes`, `payments`, `aging`), one link each; no zip (no new dependency). Amounts are dollars with two decimals (`-753.11`), dates ISO `YYYY-MM-DD`, data rows only (totals and ties are in the PDF and the page).
- The GST summary groups by the code, name and rate **as printed on each document** (`invoice_tax_lines`), so a rate change or a renamed code shows as separate rows rather than being mixed.
- Suggested return lines 101, 103, 107 and the net tax are labelled "suggested"; the Quick Method base is shown beside them; no remittance rate or rounding to dollars is applied.
- Aging is per invoice as of `to`; zero balances are left out; a negative balance (overpaid) is a `Credit owing` row and a separate total, so Σ buckets + credit owing = closing receivables exactly.
- Roll-forward tie: `opening (openBalances(from − 1)) + Σ period document totals − Σ period payments (refunds negative) = closing (openBalances(to))`. To make it exact, Task 5 refuses a manual payment dated before its invoice's issue date (card payments, refunds and credit notes can only be later already).
- The default period is the previous calendar quarter in company time, answered by the api (`GET /accountant-export` with no query), so the browser's zone never decides it.
- `from`/`to` are both required or both omitted; `from ≤ to`; no maximum range (one owner, a year is a few hundred rows).
- No period lock. `shortcut: a manual payment backdated into a filed period changes that period's payments and aging (never its GST), add a lock date if the accountant asks`.
- No archive of generated exports: the rows are immutable and backed up, and the PDF prints its generation time. `shortcut: exports are regenerated, store each filed period's PDF if the accountant wants a frozen copy`.
- Payment `reference` (cheque number) is not in the export: `v_billing_payments` has no such column and adding it needs a migration. `shortcut: no cheque numbers in payments.csv, add reference to the view in a later migration if the accountant reconciles cheques by number`.
- Stock changes only for `hardware` PO lines with a catalogue SKU and **no cut length** (`length_ticks` null): cut-to-length extrusions are not counted in pieces (owner question 4).
- Manually added PO lines gain an optional `sku` (hardware lines only, must be a catalogue SKU), so a stock-only PO with no job can feed stock. `undefined` keeps a line's SKU, so editing a design line never clears its pinned SKU.
- Every received PO counts, with or without a job (spec A8: "receive PO adds"). Hardware received on a job PO is then taken out with "Use from stock" (owner question 3).
- "Use from stock" is a job-page action, `POST /jobs/:id/stock-uses` with an `Idempotency-Key` (24 h, the owner-payment TTL). A negative `qty` puts unused items back. Each use writes a job diary entry; no audit row (G4 audits money and documents only).
- Stock may go negative (a forgotten receive); the low-stock card then shows it (owner question 5).
- No automatic deduction when an install is completed, no locations, no movement table, no stock value in job costing (spec A8; owner question 6).
- The `low-stock` card is appended to `DASHBOARD_CARDS`, so saved orders keep their order and gain it at the end (the settings schema appends missing cards).
- I8: no `AccountingSync` file is written; spec keeps the port and Phase 12 adds it with its adapter.

---

## File structure

| File                                                                                                                                                                      | Responsibility                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `docs/contracts/accountant.md` (v1), `procurement.md` (v1.4), `reporting.md` (+ `low-stock`), `catalog.md` (note)                                                         | the export routes and model; stock use, line `sku`, stock on receive; the card; stock bumps `version` |
| `packages/contracts/src/{accountant,procurement,reporting,index}.ts`, `phase11.test.ts`                                                                                   | zod mirrors                                                                                           |
| `packages/pricing/src/accountant.ts` (+ test)                                                                                                                             | `accountantExport()`, `previousQuarter()` (pure, the ties)                                            |
| `packages/documents/src/accountant.ts` (+ test)                                                                                                                           | `accountantCsv(export, file)`, `accountantHtml(branding, export)`                                     |
| `apps/api/src/modules/billing/application/payments.ts` (+ `payments.test.ts`)                                                                                             | manual payment not before the invoice date                                                            |
| `apps/api/src/modules/reporting/{accountant,accountant.routes}.ts`, `accountant.test.ts`                                                                                  | load the ledger in one snapshot, JSON/CSV/PDF routes                                                  |
| `apps/api/src/modules/procurement/domain/purchase-order.ts` (+ test)                                                                                                      | `stockMoves()` (pure)                                                                                 |
| `apps/api/src/modules/procurement/application/{stock,purchase-orders}.ts`, `interface/routes.ts`, `stock.test.ts`                                                         | `addToStock`, `createStockService` (use on job), `lowStock`; receive and line `sku` hooks; the route  |
| `apps/api/src/modules/reporting/service.ts` (+ `dashboard.test.ts`)                                                                                                       | the `low-stock` card                                                                                  |
| `apps/web/src/features/accountant/{api.ts,AccountantExportPage.tsx,accountant.test.tsx}`                                                                                  | the export page                                                                                       |
| `apps/web/src/features/jobs/StockUsePanel.tsx`, `features/catalog/HardwarePage.tsx`, `features/procurement/PurchaseOrderPage.tsx`, `features/dashboard/DashboardPage.tsx` | use from stock, stock edit, SKU on hardware lines, card kind                                          |
| `apps/web/src/mocks/accountant-handlers.ts`, `procurement-handlers.ts`, `workflow-handlers.ts`                                                                            | MSW                                                                                                   |
| `apps/web/e2e/accountant-stock.spec.ts`, `apps/web/e2e-real/phase11.spec.ts`, `apps/api/src/shared/pdf/accountant-pdf.test.ts`                                            | mock and real e2e, real-Chromium PDF                                                                  |

## Parallel lanes

Lanes touch disjoint files except the registration points under Global Constraints. A task starts when the tasks in "Needs" are merged into the lane's branch (or cherry-picked). Dispatch **one child per lane**, chaining its tasks in order and pushing after each. **At most 4 heavy children on the dev box at once.**

| Lane          | Tasks        | Files                                                                                                                       | Needs                                         | Agent-h |
| ------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------- |
| 0: contracts  | 1            | `docs/contracts/*`, `packages/contracts/src/*`, `docs/spec.md` rows                                                         | —                                             | 0.3     |
| A: pure       | 2 → 3 → 4    | `packages/pricing/src/accountant.ts`, `packages/documents/src/accountant.ts` (+ `csv.ts` only if Phase 10 has none)         | 2: Task 1                                     | 0.7     |
| B: api export | 5 → 6        | `modules/billing/application/payments.ts`, `modules/reporting/accountant*.ts`, `app.ts` (one register)                      | 5: —; 6: Tasks 2 (JSON), 3–4 (CSV, PDF)       | 0.6     |
| C: api stock  | 7 → 8 → 9    | `modules/procurement/**`, `modules/reporting/service.ts`, `app.ts` (`stock` dep)                                            | 7: Task 1                                     | 0.5     |
| D: web        | 10 → 11 → 12 | `apps/web/src/features/{accountant,jobs/StockUsePanel,catalog/HardwarePage,procurement,dashboard}`, `mocks/*`, `router.tsx` | 10: Tasks 1, 2 (mock builds with the pure fn) | 0.6     |
| —             | 13           | e2e (mock + real), real-Chromium PDF, exit check, roadmap, README, spec                                                     | all                                           | 0.3     |

**Wave 1:** Tasks 1, 5. **Wave 2:** 2, 7, (6 waits). **Wave 3:** 3, 8, 10. **Wave 4:** 4, 9, 11. **Wave 5:** 6, 12. **Wave 6:** 13. Never more than 4 children at once (lane 0 finishes in wave 1). **Total ≈ 3.0 agent-h** (roadmap Phase 11: 3). Critical path: 1 → 2 → 3 → 4 → 6 → 13 (about 1.8 h).

Cross-lane hand-offs: lane 0 pushes Task 1 early as `docs(contract): accountant v1, procurement v1.4, low-stock card (Task 1)` for every lane. Lane A pushes Task 2 as `feat(pricing): accountant export and its ties (Task 2)` for lanes B and D, and Tasks 3–4 as `feat(documents): accountant CSV and PDF (Tasks 3–4)` for lane B. Consumers poll `git fetch` for up to ~20 min, else build against the interfaces below.

---

## SYNTHETIC ledger (hand-computed; used by Tasks 2, 3, 4 and 6)

Company zone `America/Regina`. Customer A (`SYNTHETIC Customer A`) and customer B (`=HYPERLINK("http://example.com")`, the injection probe) both have `termsDays = 0` (due on issue). Each job's accepted quote is Phase 5's Option A: $1,234.50 + 2 × $100.00 = $1,434.50 + GST 5% $71.73 = $1,506.23 (one code `GST`, `rateBp '500'`). Amounts in cents.

| #   | Local date (instant)             | What                                                      | Number     | Subtotal | GST   | Total  | Payment / surcharge |
| --- | -------------------------------- | --------------------------------------------------------- | ---------- | -------- | ----- | ------ | ------------------- |
| 1   | 2026-12-15                       | A deposit 50%                                             | INV-000001 | 71725    | 3586  | 75311  |                     |
| 2   | 2027-01-10                       | Visa **credit** card on INV-000001, 2.40% surcharge       |            |          |       |        | 75311 / 1807        |
| 3   | 2027-02-01                       | A progress 30%                                            | INV-000002 | 43035    | 2152  | 45187  |                     |
| 4   | 2027-02-10                       | B deposit 50%                                             | INV-000003 | 71725    | 3586  | 75311  |                     |
| 5   | 2027-02-12                       | **Void** of INV-000003 (full credit note)                 | CN-000001  | −71725   | −3586 | −75311 |                     |
| 6   | 2027-03-10                       | e-Transfer on INV-000002                                  |            |          |       |        | 45187 / 0           |
| 7   | 2027-03-25                       | Refund $300.00 of payment 2 (prorated surcharge, Phase 9) |            |          |       |        | −30000 / −720       |
| 8   | 2027-03-31 (05:30Z on Apr 1)     | A final: 143450 − 71725 − 43035                           | INV-000004 | 28690    | 1435  | 30125  |                     |
| 9   | 2027-03-31 (05:45Z on Apr 1)     | $100.00 + GST goodwill credit on INV-000004               | CN-000002  | −10000   | −500  | −10500 |                     |
| 10  | **2027-04-01** (06:30Z on Apr 1) | Visa **debit** card on INV-000004, no surcharge           |            |          |       |        | 19625 / 0           |

**Q1 2027 (2027-01-01 → 2027-03-31), expected:**

- Invoices INV-000002, INV-000003, INV-000004: subtotal 43035 + 71725 + 28690 = **143450**, GST 2152 + 3586 + 1435 = **7173**, total **150623**.
- Credit notes CN-000001 (credits INV-000003), CN-000002 (credits INV-000004): subtotal **−81725**, GST **−4086**, total **−85811**.
- GST `GST 5.00%`: invoices taxable 143450 / tax 7173; credit notes −81725 / −4086; net 61725 / **3087**.
- Suggested: line 103 **7173** ($71.73); line 107 **4086** ($40.86); net tax **3087** ($30.87); surcharges 1807 − 720 = **1087**; line 101 = 143450 − 81725 + 1087 = **62812** ($628.12); Quick Method base = 150623 − 85811 = **64812** ($648.12).
- Payments (rows 2, 6, 7): amount 75311 + 45187 − 30000 = **90498**, surcharge **1087**, charged **91585**; by method card 45311 / 1087, etransfer 45187 / 0. Row 10 is not in Q1.
- Opening receivables (balances on 2026-12-31): INV-000001 75311 → **75311**.
- Closing (2027-03-31): INV-000001 75311 − 75311 + 30000 = 30000 (due 2026-12-15, 106 days → `91+`); INV-000002 0; INV-000003 75311 − 75311 = 0; INV-000004 30125 − 10500 = 19625 (due 2027-03-31 → `current`). Closing **49625**; aging current 19625, 91+ 30000, credit owing 0.
- Ties: 75311 + 64812 − 90498 = **49625** = closing ✓; 143450 − 81725 + 7173 − 4086 = 64812 ✓; Σ tax rows 3087 = Σ document tax 3087 ✓; 19625 + 30000 + 0 = 49625 ✓.

**Q2 2027 (2027-04-01 → 2027-06-30):** no documents; payment 10 only (19625); opening 49625, closing 30000 (INV-000001, `91+`); 49625 + 0 − 19625 = 30000 ✓.
**December 2026:** invoices INV-000001 only; opening 0, closing 75311 ✓. **February 2027:** INV-000002, INV-000003, CN-000001; net GST 2152 + 3586 − 3586 = 2152.

---

## Lane 0: contracts

### Task 1: Contracts (accountant v1, procurement v1.4, the low-stock card), spec rows

**Files:**

- Create: `docs/contracts/accountant.md`, `packages/contracts/src/accountant.ts`, `packages/contracts/src/phase11.test.ts`
- Modify: `packages/contracts/src/{procurement,reporting,index}.ts`, `docs/contracts/{procurement,reporting,catalog,billing}.md`, `docs/spec.md` (rows I13, A8); exhaustiveness placeholders only in `apps/api/src/modules/reporting/service.ts` (`TITLES`, `items`) and `apps/web/src/features/dashboard/DashboardPage.tsx` (`SINCE`)

**Interfaces:**

```ts
// packages/contracts/src/accountant.ts
import { z } from 'zod';
import {
  AGING_BUCKETS,
  LedgerDocumentRowSchema,
  LedgerPaymentRowSchema,
  PAYMENT_METHODS,
} from './billing.js';
import { BpSchema, MoneySchema } from './catalog.js';

/** Zod mirror of docs/contracts/accountant.md v1: the accountant export (I13). Routes are relative to `/api`. */

const DateOnly = z.iso.date();

/** The CSV files, as their route names. */
export const ACCOUNTANT_FILES = [
  'gst-summary.csv',
  'invoices.csv',
  'credit-notes.csv',
  'payments.csv',
  'aging.csv',
] as const;
export const AccountantFileParamsSchema = z.object({ file: z.enum(ACCOUNTANT_FILES) });

/** Both dates or neither (then the api answers the previous calendar quarter in company time). */
export const AccountantQuerySchema = z
  .object({ from: DateOnly.optional(), to: DateOnly.optional() })
  .refine((q) => (q.from === undefined) === (q.to === undefined), {
    path: ['to'],
    message: 'Send both from and to, or neither',
  })
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, {
    path: ['to'],
    message: 'On or after the start date',
  });

const Totals = z.object({ subtotal: MoneySchema, tax: MoneySchema, total: MoneySchema });
const TaxPair = z.object({ taxable: MoneySchema, tax: MoneySchema });
export const AGING_ROW_BUCKETS = [...AGING_BUCKETS, 'credit'] as const;

export const GstCodeRowSchema = z.object({
  code: z.string(),
  name: z.string(),
  rateBp: BpSchema,
  invoices: TaxPair,
  creditNotes: TaxPair,
  net: TaxPair,
});

export const AgingRowSchema = z.object({
  invoiceId: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  issuedOn: DateOnly,
  dueOn: DateOnly,
  bucket: z.enum(AGING_ROW_BUCKETS),
  balance: MoneySchema,
});

export const AccountantExportSchema = z.object({
  from: DateOnly,
  to: DateOnly,
  timezone: z.string(),
  generatedAt: z.iso.datetime(),
  gst: z.object({
    codes: z.array(GstCodeRowSchema),
    /** Suggestions for a regular-method return; the accountant decides (accountant.md). */
    line101: MoneySchema,
    line103: MoneySchema,
    line107: MoneySchema,
    netTax: MoneySchema,
    /** Σ GST-included document totals, for a Quick Method filer. */
    quickMethodBase: MoneySchema,
    /** Net card surcharges (payments − refunds): exempt, never taxed (CRA GI-200). */
    surcharges: MoneySchema,
  }),
  invoices: z.object({ rows: z.array(LedgerDocumentRowSchema), totals: Totals }),
  creditNotes: z.object({ rows: z.array(LedgerDocumentRowSchema), totals: Totals }),
  payments: z.object({
    rows: z.array(LedgerPaymentRowSchema),
    totals: z.object({ amount: MoneySchema, surcharge: MoneySchema, charged: MoneySchema }),
    byMethod: z.array(
      z.object({ method: z.enum(PAYMENT_METHODS), amount: MoneySchema, surcharge: MoneySchema }),
    ),
  }),
  aging: z.object({
    asOf: DateOnly,
    rows: z.array(AgingRowSchema),
    totals: z.record(z.enum(AGING_BUCKETS), MoneySchema),
    creditOwing: MoneySchema,
  }),
  ties: z.object({
    openingAr: MoneySchema,
    documents: MoneySchema,
    payments: MoneySchema,
    closingAr: MoneySchema,
    rollForward: z.boolean(),
    documentTotals: z.boolean(),
    taxLines: z.boolean(),
    aging: z.boolean(),
  }),
});

export type AccountantFile = (typeof ACCOUNTANT_FILES)[number];
export type AccountantQuery = z.infer<typeof AccountantQuerySchema>;
export type AccountantExport = z.infer<typeof AccountantExportSchema>;
export type AgingRowBucket = (typeof AGING_ROW_BUCKETS)[number];
```

```ts
// packages/contracts/src/procurement.ts (changes)
export const PoLineInputSchema = z.object({
  kind: PoLineKindSchema,
  description: Name.max(500),
  qty: z.int().min(1).max(10_000),
  unitCost: MoneySchema,
  jobItemId: Id.nullable().default(null),
  /** Hardware lines only: a catalogue SKU, so receiving adds to its stock. Omitted = keep the line's SKU. */
  sku: z.string().min(1).max(100).nullable().optional(),
});
// PoLineSchema keeps its own `sku: z.string().nullable()` from `.extend(...)`.

export const StockUseSchema = z.object({
  hardwareItemId: Id,
  /** Positive takes from stock for this job; negative puts unused items back. */
  qty: z
    .int()
    .min(-10_000)
    .max(10_000)
    .refine((n) => n !== 0, 'Not zero'),
});
export type StockUse = z.infer<typeof StockUseSchema>;
```

```ts
// packages/contracts/src/reporting.ts (changes): appended, so saved orders keep theirs
export const DASHBOARD_CARDS = [
  'quotes-follow-up',
  'install-ready',
  'awaiting-delivery',
  'overdue-pos',
  'ready-to-invoice',
  'overdue-invoices',
  'tasks-due',
  'low-stock',
] as const;
// DashboardItemSchema.kind: z.enum(['job', 'quote', 'po', 'task', 'hardware'])
```

**`docs/contracts/accountant.md` v1** (write it in full, in the style of `billing.md`): owner `modules/reporting` (Phase 11); units and dates as billing.md; the Model table (`AccountantQuery`, `AccountantExport` and each part, the five files with their column lists exactly as Task 3); the rules from Global Constraints (periods are company-local dates; documents by `issued_on`, payments by `received_on`, refunds by `refunded_on`; aging as of `to`; voids are full credit notes and each document appears once; surcharges exempt and outside every tax row; refunds change GST only with a credit note; the four ties and "DOES NOT TIE"); the "suggested lines" sentence and that it is not tax advice; the Research links. Routes:

| Route                                    | Request           | Response                                                                                                                                                          |
| ---------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /accountant-export?from=&to=`       | `AccountantQuery` | `200 AccountantExport` (no query: the previous calendar quarter in company time) · `400 to` (only one date, or `to` before `from`) · `400 from`/`to` (not a date) |
| `GET /accountant-export/:file?from=&to=` | `AccountantQuery` | `200 text/csv; charset=utf-8`, `attachment; filename="accountant-<from>-<to>-<file>"` · `400 file` (not one of the five) · the same `400`s                        |
| `GET /accountant-export.pdf?from=&to=`   | `AccountantQuery` | `200 application/pdf` (`accountant-<from>-<to>.pdf`) · the same `400`s · `503 EXTERNAL_SERVICE_ERROR` (Chromium down)                                             |

**`procurement.md` v1.4** (changelog line): `PoLineInput.sku` (hardware lines only; `400 sku` when not a catalogue SKU or on a non-hardware line; omitted keeps it); **stock on receive** ("receiving changes a hardware line's catalogue item by the change in its received quantity, only for a line with a SKU and no cut length; a replay changes nothing; lowering a received quantity subtracts"); `StockUse` and the route `POST /jobs/:id/stock-uses` (`StockUse` + `Idempotency-Key` → `201 HardwareItem` · `400` missing key · `400 qty` · `404` job or item · `422 IDEMPOTENCY_KEY_REUSED`; a diary entry "Used from stock: 2 × SYN-HINGE SYNTHETIC hinge (3 left)" or "Returned to stock: …"; stock may go negative). **`reporting.md`** (next minor after Phase 10's): card `low-stock` "Low stock", item `kind: 'hardware'`, label `<sku> · <name>`, sub `On hand <n> · reorder at <m>`, `since: null`, items with `reorder_point` set and `on_hand <= reorder_point`, fewest-above-reorder first. **`catalog.md` v1.4** (one note): `onHand` also changes through receiving and stock use, which bump the item's `version`, so a form opened before them gets `409 CONFLICT`. **`billing.md`** (no wire change, changelog note): `ManualPayment.receivedOn` must not be before the invoice's `issuedOn` (`400 receivedOn`).

**`docs/spec.md`:** I13 note → "CSV + PDF, totals tie to the ledger (roll-forward, aging); replaces I8 before go-live. [accountant.md](contracts/accountant.md)"; A8 note → "Shrunk: `hardware_items.on_hand` + `reorder_point`. Receiving a PO line with a catalogue SKU adds, "Use from stock" on the job subtracts (idempotent), one dashboard card. No locations, no movement ledger (the job diary has each use)".

- [ ] **Step 1: Write the failing test** `packages/contracts/src/phase11.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import {
  AccountantFileParamsSchema,
  AccountantQuerySchema,
  DASHBOARD_CARDS,
  DashboardSettingsSchema,
  PoLineInputSchema,
  StockUseSchema,
} from './index.js';

describe('phase 11 contracts', () => {
  it('the export query: both dates or neither, to on or after from', () => {
    expect(AccountantQuerySchema.parse({})).toEqual({});
    expect(AccountantQuerySchema.safeParse({ from: '2027-01-01', to: '2027-03-31' }).success).toBe(
      true,
    );
    expect(AccountantQuerySchema.safeParse({ from: '2027-01-01', to: '2027-01-01' }).success).toBe(
      true,
    );
    for (const bad of [
      { from: '2027-01-01' },
      { from: '2027-03-31', to: '2027-01-01' },
      { from: 'soon', to: '2027-01-01' },
    ]) {
      expect(AccountantQuerySchema.safeParse(bad).success).toBe(false);
    }
    expect(AccountantFileParamsSchema.safeParse({ file: 'ledger.csv' }).success).toBe(false);
  });

  it('stock use: non-zero, at most 10 000 either way; a PO line sku is optional', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(StockUseSchema.safeParse({ hardwareItemId: id, qty: -3 }).success).toBe(true);
    for (const qty of [0, 10_001, 1.5])
      expect(StockUseSchema.safeParse({ hardwareItemId: id, qty }).success).toBe(false);
    const line = {
      kind: 'hardware',
      description: 'SYNTHETIC hinge',
      qty: 4,
      unitCost: { cents: '1250' },
    };
    expect(PoLineInputSchema.parse(line)).not.toHaveProperty('sku');
    expect(PoLineInputSchema.parse({ ...line, sku: 'SYN-HINGE' }).sku).toBe('SYN-HINGE');
  });

  it('low-stock is appended: an old saved order keeps its order and gains it last', () => {
    expect(DASHBOARD_CARDS.at(-1)).toBe('low-stock');
    expect(DashboardSettingsSchema.parse({ order: ['tasks-due'], hidden: [] }).order.at(-1)).toBe(
      'low-stock',
    );
  });
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/contracts exec vitest run src/phase11.test.ts` → FAIL (`AccountantQuerySchema` is not exported).
- [ ] **Step 3: Implement** the schemas above, `export * from './accountant.js';` in `index.ts`, and the five doc edits.
- [ ] **Step 4: Run** the same command → PASS; then the gate (web and api still typecheck: `DashboardPage.SINCE` and the dashboard service's `TITLES`/`items` records are exhaustive, so add `hardware: ''` to `SINCE`, `'low-stock': 'Low stock'` to `TITLES` and `'low-stock': []` to `items` here, as placeholders Task 9 and Task 12 fill; mark both `TODO(Task 9)` / `TODO(Task 12)`).
- [ ] **Step 5: Commit and push early** — `git commit -m "docs(contract): accountant v1, procurement v1.4, low-stock card (Task 1)"`

---

## Lane A: pure

### Task 2: `accountantExport()` and `previousQuarter()` (`packages/pricing`)

**Files:**

- Create: `packages/pricing/src/accountant.ts`, `packages/pricing/src/accountant.test.ts`
- Modify: `packages/pricing/src/index.ts`

**Interfaces:**

```ts
// packages/pricing/src/accountant.ts
import {
  AGING_BUCKETS,
  PAYMENT_METHODS,
  addDays,
  type AccountantExport,
  type AgingBucket,
  type LedgerDocumentRow,
  type LedgerPaymentRow,
  type LedgerTaxRow,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { agingBucket } from './billing.js';

/** An issued invoice's balance on the export's last day, with what the aging list prints. */
export interface ClosingBalance {
  readonly invoiceId: string;
  readonly number: string;
  readonly customerName: string;
  readonly issuedOn: string;
  readonly dueOn: string;
  readonly balance: Money;
}

export interface AccountantInput {
  readonly from: string;
  readonly to: string;
  readonly timezone: string;
  readonly generatedAt: string;
  /** Issued invoices and credit notes with `issued_on` in [from, to], in ledger order. */
  readonly documents: readonly LedgerDocumentRow[];
  readonly taxLines: readonly LedgerTaxRow[];
  /** Payments and refunds (negative) dated in [from, to]. */
  readonly payments: readonly LedgerPaymentRow[];
  /** Σ balances of the issued invoices on the day before `from`. */
  readonly openingAr: Money;
  /** Every issued invoice's balance on `to` (zero and negative included). */
  readonly closing: readonly ClosingBalance[];
}

const m = (x: { readonly cents: string }): Money => Money.cents(BigInt(x.cents));
const sum = <T>(xs: readonly T[], f: (x: T) => Money): Money =>
  xs.reduce((s, x) => s.add(f(x)), Money.zero());

/** The calendar quarter before the one `today` (company-local YYYY-MM-DD) falls in. */
export function previousQuarter(today: string): { from: string; to: string } {
  const year = Number(today.slice(0, 4));
  const start = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  const [y, mo] = start === 1 ? [year - 1, 10] : [year, start - 3];
  return {
    from: `${String(y)}-${pad(mo)}-01`,
    to: addDays(`${String(year)}-${pad(start)}-01`, -1),
  };
}

/** The period's export and its four ties. Sums stored cents only: nothing is re-rounded. */
export function accountantExport(i: AccountantInput): AccountantExport {
  const invoices = i.documents.filter((d) => d.kind !== 'credit');
  const credits = i.documents.filter((d) => d.kind === 'credit');
  const creditIds = new Set(credits.map((d) => d.id));
  const isCredit = (t: LedgerTaxRow) => creditIds.has(t.documentId);
  const totals = (ds: readonly LedgerDocumentRow[]) => ({
    subtotal: sum(ds, (d) => m(d.subtotal)).toJSON(),
    tax: sum(ds, (d) => m(d.tax)).toJSON(),
    total: sum(ds, (d) => m(d.total)).toJSON(),
  });
  const pair = (ts: readonly LedgerTaxRow[]) => ({
    taxable: sum(ts, (t) => m(t.taxable)).toJSON(),
    tax: sum(ts, (t) => m(t.tax)).toJSON(),
  });

  // One row per code, rate and name as printed on the documents: a rate change is two rows.
  const groups = new Map<
    string,
    { code: string; name: string; rateBp: string; rows: LedgerTaxRow[] }
  >();
  for (const t of i.taxLines) {
    const k = [t.taxCode, t.rateBp, t.name].join('\u0000');
    const g = groups.get(k) ?? { code: t.taxCode, name: t.name, rateBp: t.rateBp, rows: [] };
    g.rows.push(t);
    groups.set(k, g);
  }
  const codes = [...groups.values()]
    .sort((a, b) => a.code.localeCompare(b.code) || Number(a.rateBp) - Number(b.rateBp))
    .map(({ rows, ...g }) => ({
      ...g,
      invoices: pair(rows.filter((t) => !isCredit(t))),
      creditNotes: pair(rows.filter(isCredit)),
      net: pair(rows),
    }));

  const invoiceTax = sum(
    i.taxLines.filter((t) => !isCredit(t)),
    (t) => m(t.tax),
  );
  const creditTax = sum(i.taxLines.filter(isCredit), (t) => m(t.tax)); // ≤ 0
  const documentTax = sum(i.documents, (d) => m(d.tax));
  const subtotal = sum(i.documents, (d) => m(d.subtotal));
  const documents = sum(i.documents, (d) => m(d.total));
  const paid = sum(i.payments, (p) => m(p.amount));
  const surcharges = sum(i.payments, (p) => m(p.surcharge));

  const buckets = Object.fromEntries(AGING_BUCKETS.map((b) => [b, Money.zero()])) as Record<
    AgingBucket,
    Money
  >;
  const open = i.closing.filter((c) => !c.balance.isZero());
  const rows = open.map((c) => {
    const bucket = c.balance.isNegative() ? ('credit' as const) : agingBucket(c.dueOn, i.to);
    if (bucket !== 'credit') buckets[bucket] = buckets[bucket].add(c.balance);
    const { balance, ...rest } = c;
    return { ...rest, bucket, balance: balance.toJSON() };
  });
  const creditOwing = sum(
    open.filter((c) => c.balance.isNegative()),
    (c) => c.balance,
  );
  const closingAr = sum(i.closing, (c) => c.balance);

  return {
    from: i.from,
    to: i.to,
    timezone: i.timezone,
    generatedAt: i.generatedAt,
    gst: {
      codes,
      line101: subtotal.add(surcharges).toJSON(),
      line103: invoiceTax.toJSON(),
      line107: creditTax.neg().toJSON(),
      netTax: invoiceTax.add(creditTax).toJSON(),
      quickMethodBase: documents.toJSON(),
      surcharges: surcharges.toJSON(),
    },
    invoices: { rows: invoices, totals: totals(invoices) },
    creditNotes: { rows: credits, totals: totals(credits) },
    payments: {
      rows: [...i.payments],
      totals: {
        amount: paid.toJSON(),
        surcharge: surcharges.toJSON(),
        charged: paid.add(surcharges).toJSON(),
      },
      byMethod: PAYMENT_METHODS.flatMap((method) => {
        const ps = i.payments.filter((p) => p.method === method);
        return ps.length === 0
          ? []
          : [
              {
                method,
                amount: sum(ps, (p) => m(p.amount)).toJSON(),
                surcharge: sum(ps, (p) => m(p.surcharge)).toJSON(),
              },
            ];
      }),
    },
    aging: {
      asOf: i.to,
      rows,
      totals: Object.fromEntries(
        AGING_BUCKETS.map((b) => [b, buckets[b].toJSON()]),
      ) as AccountantExport['aging']['totals'],
      creditOwing: creditOwing.toJSON(),
    },
    ties: {
      openingAr: i.openingAr.toJSON(),
      documents: documents.toJSON(),
      payments: paid.toJSON(),
      closingAr: closingAr.toJSON(),
      rollForward: i.openingAr.add(documents).sub(paid).equals(closingAr),
      documentTotals: subtotal.add(documentTax).equals(documents),
      taxLines: invoiceTax.add(creditTax).equals(documentTax),
      aging: AGING_BUCKETS.reduce((s, b) => s.add(buckets[b]), creditOwing).equals(closingAr),
    },
  };
}
```

- [ ] **Step 1: Write the failing test** `packages/pricing/src/accountant.test.ts` (the SYNTHETIC ledger above, as rows)

```ts
import type { LedgerDocumentRow, LedgerPaymentRow, LedgerTaxRow } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { accountantExport, previousQuarter, type AccountantInput } from './accountant.js';

/** SYNTHETIC: the hand-computed ledger in docs/plans/phase-11-accountant-export-and-stock.md. */
const c = (n: number) => ({ cents: String(n) });
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String((seq += 1)).padStart(12, '0')}`;
const A = { jobNumber: 'J-000001', customerName: 'SYNTHETIC Customer A' };
const B = { jobNumber: 'J-000002', customerName: '=HYPERLINK("http://example.com")' };
const doc = (
  number: string,
  kind: LedgerDocumentRow['kind'],
  issuedOn: string,
  sub: number,
  tax: number,
  who: typeof A,
  creditedNumber: string | null = null,
): LedgerDocumentRow => ({
  id: id(),
  number,
  kind,
  issuedOn,
  dueOn: kind === 'credit' ? null : issuedOn,
  ...who,
  creditedNumber,
  subtotal: c(sub),
  tax: c(tax),
  total: c(sub + tax),
});
const taxOf = (d: LedgerDocumentRow): LedgerTaxRow => ({
  documentId: d.id,
  number: d.number,
  issuedOn: d.issuedOn,
  taxCode: 'GST',
  name: 'GST',
  rateBp: '500',
  taxable: d.subtotal,
  tax: d.tax,
});
const pay = (
  kind: LedgerPaymentRow['kind'],
  on: string,
  invoiceNumber: string,
  method: LedgerPaymentRow['method'],
  amount: number,
  surcharge: number,
): LedgerPaymentRow => ({
  id: id(),
  kind,
  on,
  invoiceNumber,
  customerName: A.customerName,
  method,
  amount: c(amount),
  surcharge: c(surcharge),
  providerRef: null,
});

const Q1_DOCS = [
  doc('INV-000002', 'progress', '2027-02-01', 43035, 2152, A),
  doc('INV-000003', 'deposit', '2027-02-10', 71725, 3586, B),
  doc('CN-000001', 'credit', '2027-02-12', -71725, -3586, B, 'INV-000003'),
  doc('INV-000004', 'final', '2027-03-31', 28690, 1435, A),
  doc('CN-000002', 'credit', '2027-03-31', -10000, -500, A, 'INV-000004'),
];
const Q1_PAYMENTS = [
  pay('payment', '2027-01-10', 'INV-000001', 'card', 75311, 1807),
  pay('payment', '2027-03-10', 'INV-000002', 'etransfer', 45187, 0),
  pay('refund', '2027-03-25', 'INV-000001', 'card', -30000, -720),
];
const bal = (number: string, issuedOn: string, cents: number) => ({
  invoiceId: id(),
  number,
  customerName: A.customerName,
  issuedOn,
  dueOn: issuedOn,
  balance: Money.cents(BigInt(cents)),
});
const Q1: AccountantInput = {
  from: '2027-01-01',
  to: '2027-03-31',
  timezone: 'America/Regina',
  generatedAt: '2027-04-02T15:00:00.000Z',
  documents: Q1_DOCS,
  taxLines: Q1_DOCS.map(taxOf),
  payments: Q1_PAYMENTS,
  openingAr: Money.cents(75311n),
  closing: [
    bal('INV-000001', '2026-12-15', 30000),
    bal('INV-000002', '2027-02-01', 0),
    bal('INV-000003', '2027-02-10', 0),
    bal('INV-000004', '2027-03-31', 19625),
  ],
};

describe('accountantExport (SYNTHETIC Q1 2027)', () => {
  const e = accountantExport(Q1);

  it('invoices and credit notes: each document once, with hand-computed totals (Review Focus 1)', () => {
    expect(e.invoices.rows.map((d) => d.number)).toEqual([
      'INV-000002',
      'INV-000003',
      'INV-000004',
    ]);
    expect(e.invoices.totals).toEqual({ subtotal: c(143450), tax: c(7173), total: c(150623) });
    expect(e.creditNotes.rows.map((d) => [d.number, d.creditedNumber])).toEqual([
      ['CN-000001', 'INV-000003'],
      ['CN-000002', 'INV-000004'],
    ]);
    expect(e.creditNotes.totals).toEqual({ subtotal: c(-81725), tax: c(-4086), total: c(-85811) });
  });

  it('GST by code and the suggested return lines; surcharges are exempt and outside every tax row (Review Focus 3)', () => {
    expect(e.gst.codes).toEqual([
      {
        code: 'GST',
        name: 'GST',
        rateBp: '500',
        invoices: { taxable: c(143450), tax: c(7173) },
        creditNotes: { taxable: c(-81725), tax: c(-4086) },
        net: { taxable: c(61725), tax: c(3087) },
      },
    ]);
    expect(e.gst).toMatchObject({
      line101: c(62812),
      line103: c(7173),
      line107: c(4086),
      netTax: c(3087),
      quickMethodBase: c(64812),
      surcharges: c(1087),
    });
  });

  it('payments and refunds, net, by method', () => {
    expect(e.payments.totals).toEqual({ amount: c(90498), surcharge: c(1087), charged: c(91585) });
    expect(e.payments.byMethod).toEqual([
      { method: 'card', amount: c(45311), surcharge: c(1087) },
      { method: 'etransfer', amount: c(45187), surcharge: c(0) },
    ]);
  });

  it('aging on the last day: zero balances left out; every tie holds (Review Focus 4)', () => {
    expect(e.aging.rows.map((r) => [r.number, r.bucket, r.balance.cents])).toEqual([
      ['INV-000001', '91+', '30000'],
      ['INV-000004', 'current', '19625'],
    ]);
    expect(e.aging.totals).toEqual({
      current: c(19625),
      '1-30': c(0),
      '31-60': c(0),
      '61-90': c(0),
      '91+': c(30000),
    });
    expect(e.ties).toEqual({
      openingAr: c(75311),
      documents: c(64812),
      payments: c(90498),
      closingAr: c(49625),
      rollForward: true,
      documentTotals: true,
      taxLines: true,
      aging: true,
    });
  });

  it('a closing balance 1¢ off fails the roll-forward but not the aging sum', () => {
    const off = accountantExport({
      ...Q1,
      closing: [...Q1.closing, bal('INV-000009', '2027-03-01', 1)],
    });
    expect([off.ties.rollForward, off.ties.aging]).toEqual([false, true]);
  });

  it('an overpaid invoice is a credit-owing row, outside the buckets, inside the tie', () => {
    const owing = accountantExport({
      ...Q1,
      openingAr: Money.cents(74811n),
      closing: [...Q1.closing, bal('INV-000005', '2027-03-01', -500)],
    });
    expect(owing.aging.rows.at(-1)).toMatchObject({
      number: 'INV-000005',
      bucket: 'credit',
      balance: c(-500),
    });
    expect([owing.aging.creditOwing, owing.ties.aging, owing.ties.rollForward]).toEqual([
      c(-500),
      true,
      true,
    ]);
  });

  it('two rates of one code (a rate change) are two rows', () => {
    const t = Q1.taxLines.map((x, n) => (n === 0 ? { ...x, rateBp: '600' } : x));
    expect(accountantExport({ ...Q1, taxLines: t }).gst.codes.map((g) => g.rateBp)).toEqual([
      '500',
      '600',
    ]);
  });

  it('an empty period: zeros, and the ties still hold', () => {
    const none = accountantExport({
      ...Q1,
      documents: [],
      taxLines: [],
      payments: [],
      openingAr: Money.cents(49625n),
    });
    expect([
      none.gst.codes,
      none.gst.netTax,
      none.payments.byMethod,
      none.ties.rollForward,
    ]).toEqual([[], c(0), [], true]);
  });
});

describe('previousQuarter', () => {
  it.each([
    ['2027-04-01', '2027-01-01', '2027-03-31'],
    ['2027-03-31', '2026-10-01', '2026-12-31'],
    ['2027-01-01', '2026-10-01', '2026-12-31'],
    ['2027-12-31', '2027-07-01', '2027-09-30'],
    ['2028-05-15', '2028-01-01', '2028-03-31'],
  ])('%s → %s … %s', (today, from, to) => {
    expect(previousQuarter(today)).toEqual({ from, to });
  });
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/pricing exec vitest run src/accountant.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** the interface above; export `accountantExport`, `previousQuarter`, `type AccountantInput`, `type ClosingBalance` from `index.ts`.
- [ ] **Step 4: Run** the same command → PASS; `pnpm --filter @openglazier/pricing test -- --coverage` stays ≥ 90%; then the gate.
- [ ] **Step 5: Commit and push early** — `git commit -m "feat(pricing): accountant export and its ties (Task 2)"`

### Task 3: The five CSV files (`packages/documents`)

**Files:**

- Create: `packages/documents/src/accountant.ts`, `packages/documents/src/accountant.test.ts`
- Modify: `packages/documents/src/index.ts`; `packages/documents/src/csv.ts` (+ test) **only** if Phase 10 shipped no CSV helper (then exactly the assumed interface, as a Deviation)

**Interfaces:**

```ts
// packages/documents/src/accountant.ts (CSV half)
import type {
  AccountantExport,
  AccountantFile,
  InvoiceKind,
  PaymentMethod,
} from '@openglazier/contracts';
import { toCsv } from './csv.js';

const KIND: Readonly<Record<InvoiceKind, string>> = {
  deposit: 'Deposit',
  progress: 'Progress',
  final: 'Final',
  credit: 'Credit note',
};
const METHOD: Readonly<Record<PaymentMethod, string>> = {
  card: 'Card',
  cash: 'Cash',
  cheque: 'Cheque',
  etransfer: 'Interac e-Transfer',
  other: 'Other',
};
/** Basis points as a percentage: '500' → '5.00'. */
const pct = (bp: string): string => {
  const n = Number(bp);
  return `${String(Math.trunc(n / 100))}.${String(n % 100).padStart(2, '0')}`;
};
const plus = (a: { cents: string }, b: { cents: string }) => ({
  cents: (BigInt(a.cents) + BigInt(b.cents)).toString(),
});

/** One CSV file of the export: data rows only (the PDF has the totals and the ties). */
export function accountantCsv(e: AccountantExport, file: AccountantFile): string {
  switch (file) {
    case 'gst-summary.csv':
      return toCsv(
        [
          'Code',
          'Name',
          'Rate %',
          'Invoices taxable',
          'Invoices tax',
          'Credit notes taxable',
          'Credit notes tax',
          'Net taxable',
          'Net tax',
        ],
        e.gst.codes.map((g) => [
          g.code,
          g.name,
          pct(g.rateBp),
          g.invoices.taxable,
          g.invoices.tax,
          g.creditNotes.taxable,
          g.creditNotes.tax,
          g.net.taxable,
          g.net.tax,
        ]),
      );
    case 'invoices.csv':
      return toCsv(
        ['Number', 'Kind', 'Issued', 'Due', 'Job', 'Customer', 'Subtotal', 'Tax', 'Total'],
        e.invoices.rows.map((d) => [
          d.number,
          KIND[d.kind],
          d.issuedOn,
          d.dueOn,
          d.jobNumber,
          d.customerName,
          d.subtotal,
          d.tax,
          d.total,
        ]),
      );
    case 'credit-notes.csv':
      return toCsv(
        ['Number', 'Issued', 'Credits invoice', 'Job', 'Customer', 'Subtotal', 'Tax', 'Total'],
        e.creditNotes.rows.map((d) => [
          d.number,
          d.issuedOn,
          d.creditedNumber,
          d.jobNumber,
          d.customerName,
          d.subtotal,
          d.tax,
          d.total,
        ]),
      );
    case 'payments.csv':
      return toCsv(
        [
          'Date',
          'Type',
          'Invoice',
          'Customer',
          'Method',
          'Amount',
          'Card surcharge',
          'Total charged',
          'Processor reference',
        ],
        e.payments.rows.map((p) => [
          p.on,
          p.kind === 'payment' ? 'Payment' : 'Refund',
          p.invoiceNumber,
          p.customerName,
          METHOD[p.method],
          p.amount,
          p.surcharge,
          plus(p.amount, p.surcharge),
          p.providerRef,
        ]),
      );
    case 'aging.csv':
      return toCsv(
        ['Invoice', 'Customer', 'Issued', 'Due', `Bucket on ${e.aging.asOf}`, 'Balance'],
        e.aging.rows.map((r) => [
          r.number,
          r.customerName,
          r.issuedOn,
          r.dueOn,
          r.bucket === 'credit' ? 'Credit owing' : r.bucket,
          r.balance,
        ]),
      );
  }
}
```

- [ ] **Step 1: Write the failing test** `packages/documents/src/accountant.test.ts`. `documents` may not import `pricing` (dependency-cruiser `onlyImports`), so the fixture is the **complete Q1 2027 export written out as a literal**, `Q1_EXPORT = AccountantExportSchema.parse({...})`, in `packages/documents/src/accountant.fixture.test-support.ts` (Task 4 reuses it): every row and total of "SYNTHETIC ledger" above, customer A `SYNTHETIC Customer A`, customer B `=HYPERLINK("http://example.com")`, `providerRef: null` on every payment, all four ties `true`. It must equal what Task 2's `accountantExport(Q1)` returns; Task 2's test can paste its own result to check.

```ts
import { describe, expect, it } from 'vitest';
import { accountantCsv } from './accountant.js';
import { Q1_EXPORT } from './accountant.fixture.test-support.js';

const lines = (s: string) =>
  s
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter((l) => l !== '');

describe('accountantCsv (SYNTHETIC Q1 2027)', () => {
  it('invoices: header, one row per invoice, dollars with two decimals', () => {
    const [head, inv2] = lines(accountantCsv(Q1_EXPORT, 'invoices.csv'));
    expect(head).toBe('Number,Kind,Issued,Due,Job,Customer,Subtotal,Tax,Total');
    expect(inv2).toBe(
      'INV-000002,Progress,2027-02-01,2027-02-01,J-000001,SYNTHETIC Customer A,430.35,21.52,451.87',
    );
  });

  it('a formula-looking customer name is defused; a negative amount stays a number (Review Focus 5)', () => {
    for (const file of ['invoices.csv', 'credit-notes.csv'] as const) {
      const csv = accountantCsv(Q1_EXPORT, file);
      expect(csv).toContain("'=HYPERLINK");
      expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    }
    expect(accountantCsv(Q1_EXPORT, 'credit-notes.csv')).toContain(',-717.25,-35.86,-753.11');
  });

  it('payments: refunds negative with their surcharge share; total charged = amount + surcharge', () => {
    const rows = lines(accountantCsv(Q1_EXPORT, 'payments.csv')).slice(1);
    expect(rows).toEqual([
      '2027-01-10,Payment,INV-000001,SYNTHETIC Customer A,Card,753.11,18.07,771.18,',
      '2027-03-10,Payment,INV-000002,SYNTHETIC Customer A,Interac e-Transfer,451.87,0.00,451.87,',
      '2027-03-25,Refund,INV-000001,SYNTHETIC Customer A,Card,-300.00,-7.20,-307.20,',
    ]);
  });

  it('gst summary and aging', () => {
    expect(lines(accountantCsv(Q1_EXPORT, 'gst-summary.csv'))[1]).toBe(
      'GST,GST,5.00,1434.50,71.73,-817.25,-40.86,617.25,30.87',
    );
    expect(lines(accountantCsv(Q1_EXPORT, 'aging.csv'))).toEqual([
      'Invoice,Customer,Issued,Due,Bucket on 2027-03-31,Balance',
      'INV-000001,SYNTHETIC Customer A,2026-12-15,2026-12-15,91+,300.00',
      'INV-000004,SYNTHETIC Customer A,2027-03-31,2027-03-31,current,196.25',
    ]);
  });
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/documents exec vitest run src/accountant.test.ts` → FAIL.
- [ ] **Step 3: Implement** the CSV half above; export `accountantCsv` from `index.ts`. If Phase 10's `toCsv` differs (name, money cell, BOM), adapt the calls and the `lines()` helper only, and record it under Deviations.
- [ ] **Step 4: Run** → PASS; gate.
- [ ] **Step 5: Commit** — `git commit -m "feat(documents): accountant CSV files (Task 3)"`

### Task 4: The printable export (`accountantHtml`)

**Files:**

- Modify: `packages/documents/src/accountant.ts`, `accountant.test.ts`, `index.ts`

**Interfaces:**

```ts
import { Money } from '@openglazier/core/units';
import { calendarDate, layout, type Branding } from './layout.js';
import { esc } from './escape.js';

/** The whole export as one document for the PdfRenderer: summary, ties, then the four lists. */
export function accountantHtml(branding: Branding, e: AccountantExport): string;
```

Body, in order (plain tables with the shared `layout` CSS; amounts right-aligned with `class="num"` through `Money.cents(BigInt(x.cents)).format()`; dates through `calendarDate`; every text through `esc`):

1. `h1`-level title "Accountant export", subtitle "<from long date> to <to long date> · amounts in CAD · dates in <timezone>"; "Generated <generatedAt as a long date-time in timezone>".
2. **"GST/HST summary"**: the per-code table (code, rate, invoices taxable/tax, credit notes taxable/tax, net); then "Suggested return lines (regular method)": Line 101 sales and other revenue (incl. exempt card surcharges $x), Line 103 GST/HST collected or collectible, Line 107 GST/HST on credit notes issued, Net tax; then "Quick Method base (GST included, surcharges excluded)". Then one muted paragraph: "Suggestions only, not tax advice: your accountant decides how to file. GST counts on the date each invoice or credit note was issued. Card surcharges are exempt (CRA GI-200) and never carry GST. A refund changes GST only when a credit note is issued with it."
3. **"Ties to the ledger"**: four lines with ✓ or ✗: "Opening receivables $753.11 + documents $648.12 − payments $904.98 = closing receivables $496.25", "Subtotals + tax = totals", "Tax rows = document tax", "Aging = closing receivables". If any is false, a bold first line **"DOES NOT TIE: do not file from this export. Report it as a bug."**
4. **"Invoices"**, **"Credit notes"** (with the credited number), **"Payments and refunds"** (with the surcharge and total charged columns, then a by-method table), **"Receivables aging on <to>"** (rows, then the bucket totals and credit owing); each list with a `tfoot` totals row. An empty list prints "None in this period."

- [ ] **Step 1: Write the failing tests** (append to `accountant.test.ts`)

```ts
import { accountantHtml } from './accountant.js';
const BRAND = {
  name: 'SYNTHETIC Glass Co',
  address: null,
  phone: null,
  email: null,
  gstNumber: '123456789RT0001',
  logoDataUrl: null,
  timezone: 'America/Regina',
};

describe('accountantHtml', () => {
  it('prints every section, the suggested lines and the ties', () => {
    const html = accountantHtml(BRAND, Q1_EXPORT);
    for (const h of [
      'GST/HST summary',
      'Ties to the ledger',
      'Invoices',
      'Credit notes',
      'Payments and refunds',
      'Receivables aging on',
    ])
      expect(html).toContain(h);
    for (const n of [150623n, -85811n, 62812n, 7173n, 4086n, 3087n, 49625n])
      expect(html).toContain(Money.cents(n).format());
    expect(html).not.toContain('DOES NOT TIE');
    expect(html).toContain('=HYPERLINK(&quot;http://example.com&quot;)');
    expect(html).not.toContain('<script');
  });

  it('says so when a tie fails', () => {
    const bad = { ...Q1_EXPORT, ties: { ...Q1_EXPORT.ties, rollForward: false } };
    expect(accountantHtml(BRAND, bad)).toContain('DOES NOT TIE');
  });
});
```

(The PDF needs no formula guard: HTML-escaping is the defence there; the test checks the name prints escaped.)

- [ ] **Step 2: Run** `pnpm --filter @openglazier/documents exec vitest run src/accountant.test.ts` → FAIL.
- [ ] **Step 3: Implement**; export `accountantHtml`.
- [ ] **Step 4: Run** → PASS; gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(documents): accountant export PDF layout (Task 4)"`

---

## Lane B: api export

### Task 5: A manual payment is never dated before its invoice

**Files:**

- Modify: `apps/api/src/modules/billing/application/payments.ts` (`lockedInvoice`, `recordManual`), `apps/api/src/modules/billing/payments.test.ts`

**Why:** the roll-forward tie (and the CRA "earlier of paid or invoiced" reading) needs every payment on or after its invoice's `issued_on`. Card payments and refunds already are; credit notes are issued "today". Only a manual `receivedOn` can be earlier today.

- [ ] **Step 1: Write the failing test** (in `payments.test.ts`, beside the existing `400 receivedOn` "after today" case)

```ts
it('a manual payment dated before the invoice was issued is 400 receivedOn and writes nothing (Phase 11 Review Focus 6)', async () => {
  const { invoice } = await issueNew(api, (await acceptedJob(t, api)).job.id, {
    kind: 'deposit',
    percentBp: 5000,
  });
  const before = await t.deps.prisma.payment.count();
  const r = await api.raw(
    'POST',
    `/api/invoices/${invoice.id}/payments`,
    {
      method: 'cheque',
      amount: { cents: '100' },
      receivedOn: addDays(invoice.issuedOn ?? '', -1),
      reference: '',
    },
    { 'idempotency-key': randomUUID() },
  );
  expect([r.statusCode, r.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
    400,
    'receivedOn',
  ]);
  expect(await t.deps.prisma.payment.count()).toBe(before);
  const same = await api.raw(
    'POST',
    `/api/invoices/${invoice.id}/payments`,
    { method: 'cheque', amount: { cents: '100' }, receivedOn: invoice.issuedOn, reference: '' },
    { 'idempotency-key': randomUUID() },
  );
  expect(same.statusCode).toBe(201);
});
```

(`addDays` from `@openglazier/contracts`; reuse the file's existing `t`, `api`, `acceptedJob`, `issueNew` and `randomUUID` imports.)

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/billing/payments.test.ts -t "before the invoice"` → FAIL (201).
- [ ] **Step 3: Implement:** add `issued_on: Date | null` to `lockedInvoice`'s row type and `SELECT … issued_on …`; in `recordManual`, after the "Not after today" check:

```ts
const issuedOn = inv.issued_on === null ? null : dateOnly(inv.issued_on);
// Keeps the accountant export's roll-forward exact: no payment before its invoice exists.
if (issuedOn !== null && body.receivedOn < issuedOn)
  throw fieldError('receivedOn', `Not before the invoice date (${issuedOn})`);
```

Mirror it in `apps/web/src/mocks/billing-handlers.ts` (the mock refuses what the api refuses) with one test line in the existing billing mock test.

- [ ] **Step 4: Run** the file → PASS; gate.
- [ ] **Step 5: Commit** — `git commit -m "fix(billing): a manual payment is not dated before its invoice (Task 5)"`

### Task 6: The export service and routes (JSON, CSV, PDF)

**Files:**

- Create: `apps/api/src/modules/reporting/accountant.ts`, `apps/api/src/modules/reporting/accountant.routes.ts`, `apps/api/src/modules/reporting/accountant.test.ts`
- Modify: `apps/api/src/app.ts` (one `register` after `reportingRoutes`), `apps/api/src/contract.test.ts` (`describe('accountant contract v1')`)

**Interfaces:**

```ts
// apps/api/src/modules/reporting/accountant.ts
import type { AccountantExport, AccountantFile, AccountantQuery } from '@openglazier/contracts';
import { addDays } from '@openglazier/contracts';
import { accountantCsv, accountantHtml } from '@openglazier/documents';
import { accountantExport, previousQuarter } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import type { PdfRenderer } from '../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { todayIn } from '../../shared/today.js';
import { ledgerDocuments, ledgerPayments, ledgerTaxLines, openBalances } from '../billing/index.js';
import { companyBranding } from '../sales/index.js';

/** Before any document: the closing list needs every issued invoice's number and name. */
const EPOCH = '1900-01-01';

export interface AccountantService {
  get(q: AccountantQuery): Promise<AccountantExport>;
  csv(q: AccountantQuery, file: AccountantFile): Promise<{ text: string; filename: string }>;
  pdf(q: AccountantQuery): Promise<{ bytes: Uint8Array; filename: string }>;
}

export function createAccountantService(deps: {
  prisma: PrismaClient;
  storage: ObjectStorage;
  pdf: PdfRenderer;
  clock: () => Date;
}): AccountantService {
  const { prisma, clock } = deps;
  async function get({ from, to }: AccountantQuery): Promise<AccountantExport> {
    const now = clock();
    const timezone =
      (await prisma.companyProfile.findFirst({ select: { timezone: true } }))?.timezone ??
      'America/Edmonton';
    const period =
      from !== undefined && to !== undefined
        ? { from, to }
        : previousQuarter(todayIn(timezone, now));
    // One snapshot, so a payment committed mid-export cannot break a tie.
    return prisma.$transaction(
      async (tx) => {
        const documents = await ledgerDocuments(tx, period.from, period.to);
        const taxLines = await ledgerTaxLines(tx, period.from, period.to);
        const payments = await ledgerPayments(tx, period.from, period.to);
        const opening = await openBalances(tx, addDays(period.from, -1));
        const closing = await openBalances(tx, period.to);
        // shortcut: loads every document up to `to` for numbers and names, page it if exports get slow.
        const names = new Map((await ledgerDocuments(tx, EPOCH, period.to)).map((d) => [d.id, d]));
        return accountantExport({
          ...period,
          timezone,
          generatedAt: now.toISOString(),
          documents,
          taxLines,
          payments,
          openingAr: opening.reduce((s, o) => s.add(o.balance), Money.zero()),
          closing: closing.map((o) => {
            const d = names.get(o.invoiceId);
            // Every invoice issued on or before `to` is in `names`; a miss is a bug, not data.
            if (d === undefined)
              throw new Error(`ledger: no document row for invoice ${o.invoiceId}`);
            return {
              invoiceId: o.invoiceId,
              number: d.number,
              customerName: d.customerName,
              issuedOn: d.issuedOn,
              dueOn: o.dueOn,
              balance: o.balance,
            };
          }),
        });
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  const name = (e: AccountantExport) => `accountant-${e.from}-${e.to}`;
  return {
    get,
    async csv(q, file) {
      const e = await get(q);
      return { text: accountantCsv(e, file), filename: `${name(e)}-${file}` };
    },
    async pdf(q) {
      const e = await get(q);
      const html = accountantHtml(await companyBranding(prisma, deps.storage), e);
      return { bytes: await deps.pdf.render(html), filename: `${name(e)}.pdf` };
    },
  };
}
```

(`Money` from `@openglazier/core/units`. If `companyBranding` returns a different shape than `Branding`, follow how `billing/application/invoices.ts` passes it to `invoiceHtml`.)

```ts
// apps/api/src/modules/reporting/accountant.routes.ts
import { AccountantFileParamsSchema, AccountantQuerySchema } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { sendPdf } from '../sales/index.js';
import type { AccountantService } from './accountant.js';

/** docs/contracts/accountant.md v1. */
export function accountantRoutes(
  app: FastifyInstance,
  { accountant }: { accountant: AccountantService },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/api/accountant-export', { schema: { querystring: AccountantQuerySchema } }, (req) =>
    accountant.get(req.query),
  );
  r.get(
    '/api/accountant-export.pdf',
    { schema: { querystring: AccountantQuerySchema } },
    async (req, reply) => {
      const { bytes, filename } = await accountant.pdf(req.query);
      return sendPdf(reply, bytes, filename);
    },
  );
  r.get(
    '/api/accountant-export/:file',
    { schema: { params: AccountantFileParamsSchema, querystring: AccountantQuerySchema } },
    async (req, reply) => {
      const { text, filename } = await accountant.csv(req.query, req.params.file);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${filename}"`)
        .header('cache-control', 'private, no-store')
        .send(text);
    },
  );
}
```

```ts
// apps/api/src/app.ts, after the reporting register
void app.register(accountantRoutes, {
  accountant: createAccountantService({ prisma, storage, pdf: deps.pdf, clock }),
});
```

- [ ] **Step 1: Write the failing tests** `apps/api/src/modules/reporting/accountant.test.ts` (builds the SYNTHETIC ledger through the real app with a movable clock)

```ts
import type { AccountantExport, CardFunding, Invoice } from '@openglazier/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import {
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type DbTestApp,
} from '../../test-app.js';
import { acceptedJob, issue, issueNew, ownerClient } from '../billing/billing.test-support.js';
import { applyPayment } from '../billing/index.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
let now = new Date('2026-12-15T18:00:00Z');
const at = (iso: string) => {
  now = new Date(iso);
};
const c = (n: number) => ({ cents: String(n) });
const exportOf = (from: string, to: string) =>
  api.get<AccountantExport>(`/api/accountant-export?from=${from}&to=${to}`);
const card = (
  invoiceId: string,
  paymentRef: string,
  amount: bigint,
  surcharge: bigint,
  funding: CardFunding,
) =>
  db.prisma.$transaction((tx) =>
    applyPayment(tx, createRecordingJobQueue(), {
      paymentRef,
      invoiceId,
      amountCents: amount,
      surchargeCents: surcharge,
      funding,
      brand: 'visa',
      last4: '4242',
      receivedAt: now,
    }),
  );

/** SYNTHETIC: the ledger table in the Phase 11 plan, row by row. */
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => now });
  api = ownerClient(t, await completeSetup(t));
  // The clock jumps months: keep the one owner session alive (test only).
  await db.prisma.session.updateMany({ data: { expiresAt: new Date('2999-01-01T00:00:00Z') } });
  await db.prisma.companyProfile.updateMany({ data: { timezone: 'America/Regina' } }); // UTC−6 all year
  const gst = await db.prisma.taxCode.findFirstOrThrow({ where: { code: 'GST' } });
  const a = await acceptedJob(t, api, { name: 'SYNTHETIC Customer A', termsDays: 0 });
  const dep = (await issueNew(api, a.job.id, { kind: 'deposit', percentBp: 5000 })).invoice; // 1
  at('2027-01-10T18:00:00Z');
  await card(dep.id, 'pi_synthetic_1', 75311n, 1807n, 'credit'); // 2
  at('2027-02-01T18:00:00Z');
  const prog = (await issueNew(api, a.job.id, { kind: 'progress', percentBp: 3000 })).invoice; // 3
  at('2027-02-10T18:00:00Z');
  const b = await acceptedJob(t, api, { name: '=HYPERLINK("http://example.com")', termsDays: 0 });
  const bDep = (await issueNew(api, b.job.id, { kind: 'deposit', percentBp: 5000 })).invoice; // 4
  at('2027-02-12T18:00:00Z');
  await issue(
    api,
    await api.post<Invoice>(`/api/invoices/${bDep.id}/credit-notes`, { mode: 'full' }),
  ); // 5
  at('2027-03-10T18:00:00Z');
  const etr = await api.raw(
    'POST',
    `/api/invoices/${prog.id}/payments`,
    { method: 'etransfer', amount: c(45187), receivedOn: '2027-03-10', reference: '' },
    { 'idempotency-key': randomUUID() },
  );
  expect(etr.statusCode).toBe(201); // 6
  at('2027-03-25T18:00:00Z');
  const p1 = await db.prisma.payment.findUniqueOrThrow({
    where: { providerRef: 'pi_synthetic_1' },
  });
  // Refund row as the Stripe webhook writes it (prorated surcharge 720, Phase 9 Review Focus 8). 7
  await db.prisma.refund.create({
    data: {
      paymentId: p1.id,
      providerRef: 're_synthetic_1',
      amountCents: 30000n,
      surchargeCents: 720n,
      refundedAt: now,
      refundedOn: new Date('2027-03-25T00:00:00Z'),
      reason: 'SYNTHETIC',
    },
  });
  at('2027-04-01T05:30:00Z'); // 23:30 on March 31 in Regina
  const fin = (await issueNew(api, a.job.id, { kind: 'final' })).invoice; // 8
  at('2027-04-01T05:45:00Z');
  const cn = await api.post<Invoice>(`/api/invoices/${fin.id}/credit-notes`, {
    mode: 'lines',
    lines: [
      { description: 'SYNTHETIC goodwill', qty: 1, unitPrice: c(10000), taxCodeIds: [gst.id] },
    ],
  });
  await issue(api, cn); // 9
  at('2027-04-01T06:30:00Z'); // 00:30 on April 1 in Regina
  await card(fin.id, 'pi_synthetic_2', 19625n, 0n, 'debit'); // 10
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('accountant export (I13)', () => {
  it('Q1 2027 gives the hand-computed SYNTHETIC totals and every tie holds (Review Focus 1, 3, 4)', async () => {
    const e = await exportOf('2027-01-01', '2027-03-31');
    expect(e.invoices.rows.map((d) => [d.number, d.issuedOn])).toEqual([
      ['INV-000002', '2027-02-01'],
      ['INV-000003', '2027-02-10'],
      ['INV-000004', '2027-03-31'],
    ]);
    expect(e.invoices.totals).toEqual({ subtotal: c(143450), tax: c(7173), total: c(150623) });
    expect(e.creditNotes.rows.map((d) => [d.number, d.creditedNumber, d.total.cents])).toEqual([
      ['CN-000001', 'INV-000003', '-75311'],
      ['CN-000002', 'INV-000004', '-10500'],
    ]);
    expect(e.gst).toMatchObject({
      line101: c(62812),
      line103: c(7173),
      line107: c(4086),
      netTax: c(3087),
      quickMethodBase: c(64812),
      surcharges: c(1087),
    });
    expect(e.gst.codes.map((g) => [g.code, g.rateBp, g.net.tax.cents])).toEqual([
      ['GST', '500', '3087'],
    ]);
    expect(e.payments.totals).toEqual({ amount: c(90498), surcharge: c(1087), charged: c(91585) });
    expect(e.aging.rows.map((r) => [r.number, r.bucket, r.balance.cents])).toEqual([
      ['INV-000001', '91+', '30000'],
      ['INV-000004', 'current', '19625'],
    ]);
    expect(e.ties).toEqual({
      openingAr: c(75311),
      documents: c(64812),
      payments: c(90498),
      closingAr: c(49625),
      rollForward: true,
      documentTotals: true,
      taxLines: true,
      aging: true,
    });
  });

  it('the period edge is company time: 23:30 on March 31 is Q1, 00:30 on April 1 is Q2 (Review Focus 2)', async () => {
    const q2 = await exportOf('2027-04-01', '2027-06-30');
    expect([q2.invoices.rows, q2.creditNotes.rows]).toEqual([[], []]);
    expect(q2.payments.rows.map((p) => [p.on, p.invoiceNumber, p.amount.cents])).toEqual([
      ['2027-04-01', 'INV-000004', '19625'],
    ]);
    expect(q2.ties).toMatchObject({
      openingAr: c(49625),
      closingAr: c(30000),
      rollForward: true,
      aging: true,
    });
  });

  it('a void is reflected once: the original in its own period, the credit note in its own (Review Focus 1)', async () => {
    const dec = await exportOf('2026-12-01', '2026-12-31');
    expect([
      dec.invoices.rows.map((d) => d.number),
      dec.creditNotes.rows,
      dec.ties.closingAr,
      dec.ties.rollForward,
    ]).toEqual([['INV-000001'], [], c(75311), true]);
    const feb = await exportOf('2027-02-01', '2027-02-28');
    expect(feb.creditNotes.rows.map((d) => d.number)).toEqual(['CN-000001']);
    expect(feb.gst.netTax).toEqual(c(2152));
    const all = await exportOf('2026-01-01', '2027-12-31');
    expect(all.invoices.rows.filter((d) => d.number === 'INV-000003')).toHaveLength(1);
    expect(all.ties.rollForward).toBe(true);
  });

  it('CSV: attachment per file; formula cells defused; negative money stays a number (Review Focus 5)', async () => {
    const r = await api.raw(
      'GET',
      '/api/accountant-export/credit-notes.csv?from=2027-01-01&to=2027-03-31',
    );
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/csv/);
    expect(r.headers['content-disposition']).toBe(
      'attachment; filename="accountant-2027-01-01-2027-03-31-credit-notes.csv"',
    );
    expect(r.body).toContain("'=HYPERLINK");
    expect(r.body).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(r.body).toContain(',-753.11');
    expect(
      (await api.raw('GET', '/api/accountant-export/ledger.csv?from=2027-01-01&to=2027-03-31'))
        .statusCode,
    ).toBe(400);
  });

  it('PDF: every section, and it ties', async () => {
    const r = await api.raw('GET', '/api/accountant-export.pdf?from=2027-01-01&to=2027-03-31');
    expect([r.statusCode, r.headers['content-type']]).toEqual([200, 'application/pdf']);
    for (const h of [
      'GST/HST summary',
      'Ties to the ledger',
      'Credit notes',
      'Payments and refunds',
      'Receivables aging on',
    ])
      expect(r.body).toContain(h);
    expect(r.body).not.toContain('DOES NOT TIE');
  });

  it('400s; with no query, the previous quarter in company time (Review Focus 2)', async () => {
    for (const q of [
      '?from=2027-03-31&to=2027-01-01',
      '?from=2027-01-01',
      '?from=soon&to=2027-01-01',
    ]) {
      expect((await api.raw('GET', `/api/accountant-export${q}`)).statusCode).toBe(400);
    }
    at('2027-04-01T05:30:00Z'); // still March 31 in Regina
    expect(await api.get<AccountantExport>('/api/accountant-export')).toMatchObject({
      from: '2026-10-01',
      to: '2026-12-31',
    });
    at('2027-04-01T06:30:00Z');
    expect(await api.get<AccountantExport>('/api/accountant-export')).toMatchObject({
      from: '2027-01-01',
      to: '2027-03-31',
    });
  });
});
```

Also `contract.test.ts`, `describe('accountant contract v1')`: `GET /api/accountant-export?from=…&to=…` parses with `AccountantExportSchema`; each of the five files answers `200 text/csv`; `.pdf` answers `200 application/pdf`; `?from=2027-03-31&to=2027-01-01` is `problem(…, 400, 'VALIDATION_FAILED')`; an unauthenticated call is `401`.

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/reporting/accountant.test.ts` → FAIL (404 on the route).
- [ ] **Step 3: Implement** the service, the routes and the registration. If `acceptedJob`'s customer overrides do not take `termsDays`/`name` as written, set them with one `customer.update` after it (Deviation).
- [ ] **Step 4: Run** the file and `src/contract.test.ts` → PASS; gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(reporting): accountant export as JSON, CSV and PDF, tied to the ledger (Task 6)"`

---

## Lane C: api stock

### Task 7: Stock follows receiving; PO lines take a catalogue SKU

**Files:**

- Create: `apps/api/src/modules/procurement/application/stock.ts`, `apps/api/src/modules/procurement/stock.test.ts`
- Modify: `apps/api/src/modules/procurement/domain/purchase-order.ts` (+ `purchase-order.test.ts`), `apps/api/src/modules/procurement/application/purchase-orders.ts` (`receive`, `typed`, `addLine`/`updateLine` SKU check), `apps/api/src/modules/procurement/index.ts`

**Interfaces:**

```ts
// procurement/domain/purchase-order.ts
export interface StockLine {
  readonly id: string;
  readonly kind: string;
  readonly sku: string | null;
  readonly lengthTicks: number | null;
  readonly receivedQty: number;
}
/**
 * Stock moves by the change in received quantity of hardware lines with a SKU and no cut length.
 * A replay (same quantities) moves nothing. Sorted by SKU so two receives lock rows in one order.
 */
export function stockMoves(
  lines: readonly StockLine[],
  next: ReadonlyMap<string, number>,
): { sku: string; delta: number }[] {
  return lines
    .flatMap((l) => {
      const delta = (next.get(l.id) ?? l.receivedQty) - l.receivedQty;
      return l.kind === 'hardware' && l.sku !== null && l.lengthTicks === null && delta !== 0
        ? [{ sku: l.sku, delta }]
        : [];
    })
    .sort((a, b) => a.sku.localeCompare(b.sku));
}

// procurement/application/stock.ts
/** Atomic `on_hand = on_hand + delta` per SKU; bumps `version` so a stale catalogue edit is a 409. An unknown SKU is not stocked. */
export async function addToStock(
  tx: Tx,
  moves: readonly { sku: string; delta: number }[],
): Promise<void> {
  for (const { sku, delta } of moves) {
    await tx.hardwareItem.updateMany({
      where: { sku },
      data: { onHand: { increment: delta }, version: { increment: 1 } },
    });
  }
}
```

In `receive`, right after the `for (… of changed) tx.poLine.update(…)` loop (the `qty` map already holds every line's final quantity):

```ts
await addToStock(tx, stockMoves(po.lines, qty));
```

Line SKU: `typed()` gains `...(sku === undefined ? {} : { sku })`. `addLine` and `updateLine` check, inside their `write(...)` transaction and before the write: a non-null `sku` on a non-`hardware` line, or one with no `hardware_items` row, throws `fieldError('sku', 'Choose a hardware SKU from the catalogue')` (400).

- [ ] **Step 1: Write the failing tests.** `purchase-order.test.ts` (pure):

```ts
describe('stockMoves', () => {
  const line = (id: string, over: Partial<StockLine> = {}): StockLine => ({
    id,
    kind: 'hardware',
    sku: `SYN-${id}`,
    lengthTicks: null,
    receivedQty: 1,
    ...over,
  });
  it('only hardware lines with a SKU and no cut length move, by the change, sorted by SKU', () => {
    const lines = [
      line('b'),
      line('a'),
      line('g', { kind: 'glass' }),
      line('n', { sku: null }),
      line('l', { lengthTicks: 609_600 }),
      line('r'),
    ];
    const next = new Map([
      ['b', 4],
      ['a', 0],
      ['g', 2],
      ['n', 2],
      ['l', 2],
      ['r', 1],
    ]);
    expect(stockMoves(lines, next)).toEqual([
      { sku: 'SYN-a', delta: -1 },
      { sku: 'SYN-b', delta: 3 },
    ]);
  });
  it('a replay moves nothing', () => {
    expect(stockMoves([line('a')], new Map([['a', 1]]))).toEqual([]);
  });
});
```

`stock.test.ts` (Testcontainers, `procurementApp()`):

```ts
import type { PurchaseOrder } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, first, procurementApp, TICKED } from './procurement.test-support.js';

const ctx = procurementApp();
beforeAll(ctx.start);
afterAll(ctx.stop);
/** SYNTHETIC: a hinge on hand 1, reorder at 2. */
const hinge = (sku: string) =>
  ctx.db.prisma.hardwareItem.create({
    data: { sku, name: 'SYNTHETIC hinge', onHand: 1, reorderPoint: 2 },
  });
const onHand = async (sku: string) =>
  (await ctx.db.prisma.hardwareItem.findUniqueOrThrow({ where: { sku } })).onHand;
/** An ad-hoc (stock) PO with one hardware line of `qty`, sent. */
async function stockPo(sku: string | null, qty = 4): Promise<PurchaseOrder> {
  const po = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
    supplierId: await ctx.supplier('SYNTHETIC hardware supplier'),
  });
  const withLine = await ctx.api.post<PurchaseOrder>(`/api/purchase-orders/${po.id}/lines`, {
    version: po.version,
    kind: 'hardware',
    description: 'SYNTHETIC hinge',
    qty,
    unitCost: { cents: '1250' },
    jobItemId: null,
    ...(sku === null ? {} : { sku }),
  });
  const checked = await ctx.api.put<PurchaseOrder>(`/api/purchase-orders/${po.id}/self-check`, {
    ...TICKED,
    version: withLine.version,
  });
  return (
    await ctx.api.post<{ po: PurchaseOrder }>(`/api/purchase-orders/${po.id}/send`, {
      version: checked.version,
    })
  ).po;
}
const receive = (po: PurchaseOrder, receivedQty: number, version = po.version) =>
  ctx.api.raw('POST', `/api/purchase-orders/${po.id}/receive`, {
    version,
    lines: [{ lineId: first(po.lines).id, receivedQty }],
  });

describe('stock on receive (A8)', () => {
  it('receive adds the change; a replay adds nothing; a correction subtracts (Review Focus 7)', async () => {
    await hinge('SYN-H1');
    const po = await stockPo('SYN-H1');
    const three = (await receive(po, 3)).json<PurchaseOrder>();
    expect(await onHand('SYN-H1')).toBe(4);
    expect((await receive(po, 3)).statusCode).toBe(200);
    expect(await onHand('SYN-H1')).toBe(4);
    expect((await receive(three, 2)).statusCode).toBe(200);
    expect(await onHand('SYN-H1')).toBe(3);
  });

  it('two concurrent identical receives add once; a stale changed receive is 409 and adds nothing', async () => {
    await hinge('SYN-H2');
    const po = await stockPo('SYN-H2');
    await Promise.all([receive(po, 4), receive(po, 4)]);
    expect(await onHand('SYN-H2')).toBe(5);
    await hinge('SYN-H3');
    const other = await stockPo('SYN-H3');
    const one = (await receive(other, 1)).json<PurchaseOrder>();
    const stale = await receive(one, 2, other.version);
    expect([stale.statusCode, codeOf(stale), await onHand('SYN-H3')]).toEqual([409, 'CONFLICT', 2]);
  });

  it('a line SKU must be a catalogue hardware SKU on a hardware line; a line without one never moves stock', async () => {
    const po = await ctx.api.post<PurchaseOrder>('/api/purchase-orders', {
      supplierId: await ctx.supplier('SYNTHETIC hardware supplier'),
    });
    const bad = await ctx.api.raw('POST', `/api/purchase-orders/${po.id}/lines`, {
      version: po.version,
      kind: 'hardware',
      description: 'x',
      qty: 1,
      unitCost: { cents: '1' },
      jobItemId: null,
      sku: 'NOT-IN-CATALOGUE',
    });
    const glass = await ctx.api.raw('POST', `/api/purchase-orders/${po.id}/lines`, {
      version: po.version,
      kind: 'glass',
      description: 'x',
      qty: 1,
      unitCost: { cents: '1' },
      jobItemId: null,
      sku: 'SYN-H1',
    });
    expect([bad.statusCode, glass.statusCode]).toEqual([400, 400]);
    const before = await ctx.db.prisma.hardwareItem.aggregate({ _sum: { onHand: true } });
    await receive(await stockPo(null), 4);
    expect(
      (await ctx.db.prisma.hardwareItem.aggregate({ _sum: { onHand: true } }))._sum.onHand,
    ).toBe(before._sum.onHand);
  });

  it('a catalogue edit opened before a receive is 409 CONFLICT, not a silent overwrite (Review Focus 8)', async () => {
    const item = await hinge('SYN-H4');
    await receive(await stockPo('SYN-H4'), 4);
    const put = await ctx.api.raw('PUT', `/api/catalog/hardware/${item.id}`, {
      version: item.version,
      sku: 'SYN-H4',
      name: 'SYNTHETIC hinge',
      onHand: 0,
      reorderPoint: 2,
    });
    expect([put.statusCode, await onHand('SYN-H4')]).toEqual([409, 5]);
  });
});
```

(If `ctx.supplier(name)` returns an object rather than an id, or `ctx.api.put` is not on the client, follow `receive.test.ts`'s use and note it.)

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/procurement/domain/purchase-order.test.ts src/modules/procurement/stock.test.ts` → FAIL.
- [ ] **Step 3: Implement** `stockMoves`, `addToStock`, the receive hook, the line `sku`. Mirror the `sku` rule in `apps/web/src/mocks/procurement-handlers.ts` (400 for an unknown or non-hardware SKU) and make the mock receive add to `db.hardware[].onHand` the same way (Task 10 tests it).
- [ ] **Step 4: Run** → PASS; also `receive.test.ts`, `drafts.test.ts` and `contract.test.ts` unchanged → PASS; gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(procurement): receiving moves stock by the change, PO lines take a catalogue SKU (Task 7)"`

### Task 8: "Use from stock" on a job

**Files:**

- Modify: `apps/api/src/modules/procurement/application/stock.ts`, `apps/api/src/modules/procurement/interface/routes.ts`, `apps/api/src/modules/procurement/index.ts`, `apps/api/src/app.ts` (`stock: createStockService({ prisma, clock })` into `procurementRoutes`), `apps/api/src/modules/procurement/stock.test.ts`, `apps/api/src/contract.test.ts` (procurement describe: one `it`)

**Interfaces:**

```ts
// procurement/application/stock.ts
export interface StockService {
  /** `qty` > 0 takes from stock for the job, < 0 puts back. Idempotent on the key (24 h). */
  use(
    jobId: string,
    body: StockUse,
    key: string | undefined,
  ): Promise<{ status: number; body: HardwareItem }>;
}
export function createStockService({
  prisma,
  clock,
}: {
  prisma: PrismaClient;
  clock: () => Date;
}): StockService {
  return {
    use: (jobId, body, key) =>
      idempotent(
        prisma,
        { scope: 'owner:stock-use', key, request: { jobId, body }, now: clock(), ttlDays: 1 },
        async (tx) => {
          if ((await tx.job.count({ where: { id: jobId } })) === 0)
            throw new NotFoundError('Job', jobId);
          // Atomic, so concurrent uses and receives add up instead of overwriting each other.
          const { count } = await tx.hardwareItem.updateMany({
            where: { id: body.hardwareItemId },
            data: { onHand: { decrement: body.qty }, version: { increment: 1 } },
          });
          if (count === 0) throw new NotFoundError('Hardware item', body.hardwareItemId);
          const item = await tx.hardwareItem.findUniqueOrThrow({
            where: { id: body.hardwareItemId },
          });
          const n = Math.abs(body.qty);
          await addEntry(tx, {
            jobId,
            kind: 'system',
            body: `${body.qty > 0 ? 'Used from stock' : 'Returned to stock'}: ${String(n)} × ${item.sku} ${item.name} (${String(item.onHand)} left)`,
          });
          return { status: 201, body: toHardwareItem(item) };
        },
      ),
  };
}
```

`toHardwareItem` is whatever `catalog/service.ts` uses to turn a row into the `HardwareItem` DTO (`parser(HardwareItemSchema)`); if it is not exported, parse with `HardwareItemSchema` the same way (one line, a Deviation). Route, in `procurementRoutes`:

```ts
r.post(
  '/api/jobs/:id/stock-uses',
  { schema: { params, body: StockUseSchema } },
  async (req, reply) => {
    const key = req.headers[IDEMPOTENCY_HEADER];
    const res = await stock.use(req.params.id, req.body, typeof key === 'string' ? key : undefined);
    return reply.code(res.status).send(res.body);
  },
);
```

- [ ] **Step 1: Write the failing tests** (append to `stock.test.ts`)

```ts
import { randomUUID } from 'node:crypto';
import { seedJob } from './procurement.test-support.js';

const use = (
  jobId: string,
  hardwareItemId: string,
  qty: number,
  key: string | null = randomUUID(),
) =>
  ctx.api.raw(
    'POST',
    `/api/jobs/${jobId}/stock-uses`,
    { hardwareItemId, qty },
    key === null ? {} : { 'idempotency-key': key },
  );

describe('use from stock (A8)', () => {
  it('subtracts once per key, writes a diary entry, puts back with a negative qty (Review Focus 8)', async () => {
    const item = await hinge('SYN-U1');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    const key = randomUUID();
    const a = await use(job.id, item.id, 2, key);
    const b = await use(job.id, item.id, 2, key);
    expect([a.statusCode, b.statusCode, b.json(), await onHand('SYN-U1')]).toEqual([
      201,
      201,
      a.json(),
      -1,
    ]);
    const reused = await use(job.id, item.id, 3, key);
    expect([reused.statusCode, codeOf(reused)]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    await use(job.id, item.id, -1);
    expect(await onHand('SYN-U1')).toBe(0);
    const diary = await ctx.db.prisma.diaryEntry.findMany({
      where: { jobId: job.id, body: { contains: 'SYN-U1' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(diary.map((d) => d.body)).toEqual([
      'Used from stock: 2 × SYN-U1 SYNTHETIC hinge (-1 left)',
      'Returned to stock: 1 × SYN-U1 SYNTHETIC hinge (0 left)',
    ]);
  });

  it('400 without a key or with qty 0; 404 for an unknown job or item', async () => {
    const item = await hinge('SYN-U2');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    expect((await use(job.id, item.id, 1, null)).statusCode).toBe(400);
    expect((await use(job.id, item.id, 0)).statusCode).toBe(400);
    expect((await use(randomUUID(), item.id, 1)).statusCode).toBe(404);
    expect((await use(job.id, randomUUID(), 1)).statusCode).toBe(404);
  });

  it('five concurrent uses drop stock by exactly five; a receive racing a use nets out', async () => {
    const item = await hinge('SYN-U3');
    const { job } = await seedJob(ctx.api, ctx.db.prisma);
    await Promise.all(Array.from({ length: 5 }, () => use(job.id, item.id, 1)));
    expect(await onHand('SYN-U3')).toBe(-4);
    const po = await stockPo('SYN-U3');
    await Promise.all([receive(po, 3), use(job.id, item.id, 1)]);
    expect(await onHand('SYN-U3')).toBe(-2);
  });
});
```

(Use `seedJob`'s real signature from `procurement.test-support.ts`; it returns the job.)

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/procurement/stock.test.ts` → FAIL (404 route).
- [ ] **Step 3: Implement**; add the contract `it` (201 `HardwareItemSchema`, 400 without the key).
- [ ] **Step 4: Run** the file + contract → PASS; gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(procurement): use from stock on a job, idempotent and atomic (Task 8)"`

### Task 9: The low-stock dashboard card

**Files:**

- Modify: `apps/api/src/modules/procurement/application/stock.ts` (+ `index.ts` export), `apps/api/src/modules/reporting/service.ts`, `apps/api/src/modules/reporting/dashboard.test.ts`

**Interfaces:**

```ts
// procurement/application/stock.ts
/** Items at or below their reorder point (a null point never), fewest-above-reorder first. */
export async function lowStock(db: Tx | PrismaClient) {
  const rows = await db.hardwareItem.findMany({
    where: { onHand: { lte: db.hardwareItem.fields.reorderPoint } },
    select: { id: true, sku: true, name: true, onHand: true, reorderPoint: true },
  });
  return rows.toSorted(
    (a, b) =>
      a.onHand - (a.reorderPoint ?? 0) - (b.onHand - (b.reorderPoint ?? 0)) ||
      a.sku.localeCompare(b.sku),
  );
}
```

In `reporting/service.ts`: `TITLES['low-stock'] = 'Low stock'`; add `lowStock(prisma)` to the `Promise.all`; replace the Task 1 placeholder:

```ts
'low-stock': low.map((h) => ({
  kind: 'hardware',
  id: h.id,
  label: `${h.sku} · ${h.name}`,
  sub: `On hand ${String(h.onHand)} · reorder at ${String(h.reorderPoint ?? 0)}`,
  since: null,
  href: '/catalog?tab=hardware',
})),
```

and keep the stock order instead of `bySince` for this card (`id === 'low-stock' ? items[id] : items[id].toSorted(bySince)`). If `RouterAnchor` cannot take a search string in `to`, use `/catalog` and note it.

- [ ] **Step 1: Write the failing test** (append to `dashboard.test.ts`, using its app and client)

```ts
it('low stock lists items at or below their reorder point, worst first; never one without a point (Review Focus 9)', async () => {
  const mk = (sku: string, onHand: number, reorderPoint: number | null) =>
    db.prisma.hardwareItem.create({ data: { sku, name: 'SYNTHETIC part', onHand, reorderPoint } });
  await mk('SYN-L1', 1, 2);
  await mk('SYN-L2', 2, 2);
  await mk('SYN-L3', -1, 0);
  await mk('SYN-L4', 3, 2);
  await mk('SYN-L5', 0, null);
  const card = (await api.get<Dashboard>('/api/dashboard')).cards.find((c) => c.id === 'low-stock');
  expect(card?.items.map((i) => [i.label, i.sub])).toEqual([
    ['SYN-L1 · SYNTHETIC part', 'On hand 1 · reorder at 2'],
    ['SYN-L3 · SYNTHETIC part', 'On hand -1 · reorder at 0'],
    ['SYN-L2 · SYNTHETIC part', 'On hand 2 · reorder at 2'],
  ]);
  await api.put('/api/settings/dashboard', { order: [], hidden: ['low-stock'] });
  expect((await api.get<Dashboard>('/api/dashboard')).cards.some((c) => c.id === 'low-stock')).toBe(
    false,
  );
});
```

(Adjust the client names to the file's own; SYN-L1 and SYN-L3 are both 1 below, so SKU order breaks the tie.)

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/reporting/dashboard.test.ts` → FAIL.
- [ ] **Step 3: Implement**; remove the `TODO(Task 9)` placeholder.
- [ ] **Step 4: Run** → PASS; contract test (the reporting describe still parses `DashboardSchema`); gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(reporting): low-stock dashboard card (Task 9)"`

---

## Lane D: web

### Task 10: Data layer and MSW mocks

**Files:**

- Create: `apps/web/src/features/accountant/api.ts`, `apps/web/src/mocks/accountant-handlers.ts`, `apps/web/src/mocks/accountant-handlers.test.ts`
- Modify: `apps/web/src/features/procurement/api.ts` (`useStock`), `apps/web/src/mocks/{procurement,workflow}-handlers.ts`, `apps/web/src/mocks/browser.ts`, `apps/web/src/test/server.ts`

**Interfaces:**

```ts
// features/accountant/api.ts
export const accountantQuery = (q: AccountantQuery) =>
  queryOptions({ queryKey: ['accountant-export', q.from ?? null, q.to ?? null], queryFn: () => apiFetch('/api/accountant-export' + search(q), { schema: AccountantExportSchema }) });
/** Plain links: the browser downloads the files itself (cookies go along, same origin). */
export const csvUrl = (file: AccountantFile, from: string, to: string) => `/api/accountant-export/${file}?from=${from}&to=${to}`;
export const pdfUrl = (from: string, to: string) => `/api/accountant-export.pdf?from=${from}&to=${to}`;

// features/procurement/api.ts
useStock: (jobId: string, body: StockUse, key: string) =>
  apiFetch(`/api/jobs/${jobId}/stock-uses`, { method: 'POST', body, headers: { [IDEMPOTENCY_HEADER]: key }, schema: HardwareItemSchema }),
```

(Match `apiFetch`'s real option names from `api/client.ts`.)

Mocks: `accountant-handlers.ts` validates the query with `AccountantQuerySchema` (400 problem on failure, like the api) and answers `accountantExport()` (from `@openglazier/pricing`) over a small SYNTHETIC ledger kept in the file (the Q1 rows; mock-only, labelled SYNTHETIC); the CSV routes answer `accountantCsv(...)` with the same headers; the PDF answers 503 (the mock convention for PDFs). `procurement-handlers.ts`: `POST /api/jobs/:id/stock-uses` (400 without the header or for qty 0, 404, replay by key through the existing `replayable()`), the receive delta on `db.hardware`, the line `sku` rule. `workflow-handlers.ts`: the `low-stock` card from `db.hardware` with the api's rule and order.

- [ ] **Step 1: Write the failing test** `mocks/accountant-handlers.test.ts`: `accountantQuery({})` resolves with `ties.rollForward === true`; `{ from: '2027-03-31', to: '2027-01-01' }` rejects with an `ApiError` of status 400; `useStock` twice with one key returns the same item and lowers `onHand` once; the dashboard mock lists an item set below its reorder point.
- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/mocks/accountant-handlers.test.ts` → FAIL.
- [ ] **Step 3: Implement**; register the handler list in `browser.ts` and `test/server.ts`.
- [ ] **Step 4: Run** → PASS; gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): accountant export and stock data layer and mocks (Task 10)"`

### Task 11: The accountant export page

**Files:**

- Create: `apps/web/src/features/accountant/AccountantExportPage.tsx`, `apps/web/src/features/accountant/accountant.test.tsx`
- Modify: `apps/web/src/router.tsx` (lazy route `accountant-export`), `apps/web/src/features/billing/InvoicesPage.tsx` (an "Accountant export" button beside the title, `RouterAnchor` to `/accountant-export`)

The page: title "Accountant export"; two native date inputs (`TextInput type="date"`, labels "From" and "To") filled from the first answer (the api's previous quarter), a "Show" button that refetches with the chosen dates; field errors from a 400 land on "To" (`applyFieldErrors`). Below: a ties banner (green "Ties to the ledger" or red "DOES NOT TIE: do not file from this export" with the four checks); a "Suggested return lines" table (101, 103, 107, net tax, Quick Method base, surcharges) with the not-tax-advice sentence; counts and totals for invoices, credit notes, payments and aging; then six links: the five CSV files (`download`) and "PDF" (`target="_blank"`). Phone layout: one column, links as full-width buttons.

- [ ] **Step 1: Write the failing test** `accountant.test.tsx` (MSW): the page shows the mock's from/to; "Ties to the ledger" is visible; the invoices CSV link's `href` is `/api/accountant-export/invoices.csv?from=…&to=…`; entering To before From and pressing Show puts the server's message under "To"; the Invoices page has an "Accountant export" link.
- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/accountant/accountant.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; gate (the build's lazy-three and Stripe bundle checks still pass: the page imports no 3D and no Stripe).
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): accountant export page (Task 11)"`

### Task 12: Stock in the UI: hardware counts, use from stock, SKU on PO lines, the card

**Files:**

- Create: `apps/web/src/features/jobs/StockUsePanel.tsx`
- Modify: `apps/web/src/features/catalog/HardwarePage.tsx`, `apps/web/src/features/jobs/JobPage.tsx` (render the panel), `apps/web/src/features/procurement/PurchaseOrderPage.tsx` (SKU select on hardware lines), `apps/web/src/features/dashboard/DashboardPage.tsx` (`SINCE.hardware = ''`, drop the `TODO(Task 12)`), their tests (`features/catalog/*.test.tsx`, `jobs.test.tsx`, `procurement.test.tsx`, `dashboard.test.tsx`)

- **Hardware page:** columns SKU, Name, Finish, On hand, Reorder at (blank when null); a "Stock" button per row opens a modal with "On hand" and "Reorder at" (`NumberInput`, reorder blank = none) and saves with `PUT /catalog/hardware/:id` (the row's full input + `version`). A `409` says "Changed on another device (stock was received or used). Reload and try again." and refetches.
- **Use from stock (job page):** a small card "Use from stock": item `Select` (catalogue hardware, label `SKU · name (on hand n)`), quantity `NumberInput` (default 1), "Use" and "Put back" buttons. One `Idempotency-Key` per dialog submit from `features/field/uuid.ts`, kept until the request settles, so a double click replays. On success the job's diary query and the hardware query refetch.
- **PO line form:** when the kind is `hardware`, an optional "Catalogue SKU" `Select` (catalogue hardware); the line table shows the SKU.
- jsdom note: query Mantine select options with `[role="option"]` after opening the input by its label (they never become visible in jsdom).

- [ ] **Step 1: Write the failing tests:** saving stock sends the row's version and shows the new count; a mocked 409 shows the reload message; "Use" twice quickly sends one key and the count drops once; "Put back" sends a negative qty; a hardware PO line can pick a SKU and a glass line has no SKU field; the dashboard renders the Low stock card's item linking to the catalogue.
- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/catalog src/features/jobs src/features/procurement src/features/dashboard` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; mock e2e `apps/web/e2e/accountant-stock.spec.ts` (desktop + phone): open Invoices → Accountant export → the ties banner and six links (screenshot `accountant-export`); Dashboard shows Low stock → catalogue → Stock → set reorder point → job → Use from stock → the diary line (screenshot `use-from-stock`). Run with `pnpm --filter @openglazier/web e2e:docker e2e/accountant-stock.spec.ts` (args straight after the script name, no `--`; `mkdir -p` the `OG_SHOTS` dir first). Then the gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): hardware stock counts, use from stock, SKU on PO lines, low-stock card (Task 12)"`

---

## Task 13: End-to-end on the real stack and the phase exit check

**Files:**

- Create: `apps/web/e2e-real/phase11.spec.ts`, `apps/api/src/shared/pdf/accountant-pdf.test.ts`
- Modify: `docs/roadmap.md` (Phase 11 exit ticks), `README.md` (✅ accountant export and stock, test counts), this plan (Deviations)

- [ ] **Step 1: Real-Chromium PDF** `accountant-pdf.test.ts` (runs only when `CHROMIUM_PATH` is set, like `work-order-pdf.test.ts`): `accountantHtml` of the documents fixture through the real `PdfRenderer` gives a PDF that starts with `%PDF-` and is under 1 MB; run with `pnpm --filter @openglazier/api test:pdf`.
- [ ] **Step 2: Real e2e** `e2e-real/phase11.spec.ts` (real api, Postgres, Caddy, Chromium; setup through the api with the CSRF header, as `phase9.spec.ts` does):
  1. Catalogue: create hardware `SYN-E2E-HINGE` (on hand 1), set its reorder point to 2 through the Stock dialog → the dashboard's Low stock card lists it.
  2. An ad-hoc PO to a SYNTHETIC supplier with one hardware line for 4 × `SYN-E2E-HINGE` (SKU picked in the form), self-check, send, receive all → the catalogue shows 5 and the card no longer lists it; receiving again (reload, Receive with the same quantities) leaves 5.
  3. A job: Use from stock 4 → on hand 1, a diary line "Used from stock: 4 × SYN-E2E-HINGE …", the card lists it again.
  4. An accepted quote → deposit invoice issued → manual e-Transfer for the whole deposit dated today. Accountant export page with From = To = today (company time): the ties banner is green; the invoice number is in the invoices list; fetch `invoices.csv` and `payments.csv` from their links' `href` with `page.request` and check the number and the amount; fetch the PDF link's `href` the same way (headless Chromium downloads an inline PDF from a popup) → `application/pdf`, starts with `%PDF-`.
  5. A manual payment dated the day before the invoice → the dialog shows "Not before the invoice date".
- [ ] **Step 3: Fix what the e2e finds** in the task that owns the code; record it under a Deviations heading in this plan.
- [ ] **Step 4: Phase exit** (below), then `ponytail:ponytail-audit` of `modules/reporting/accountant*`, `modules/procurement/application/stock.ts` and `packages/{pricing,documents}/src/accountant.ts`; fix Must/Should findings.
- [ ] **Step 5: Docs:** tick the roadmap's Phase 11 exit criteria with the test names; README ✅ for "Accountant export" and "Stock", the new test counts; spec rows I13 and A8 stay B and point at the contracts. Commit — `git commit -m "test(e2e): phase 11 on the real stack; docs: exit (Task 13)"` — and push.

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
pnpm --filter @openglazier/api test:pdf && pnpm e2e:real
```

Expected: exit 0, `packages/pricing` coverage ≥ 90%. Then run `ponytail:ponytail-audit` for the phase and push.

## Open questions for the owner (none block the build)

1. **How do you file GST?** Regular method or the Quick Method, and monthly, quarterly or yearly? Default: the page opens on the previous calendar quarter and shows both the regular-method lines and the Quick Method base.
2. **A payment that arrives before its invoice** (an e-Transfer deposit before you issue the deposit invoice). Default: OpenGlazier refuses a payment dated before the invoice, so you issue the invoice first, then record the payment on its real date if that is the same day or later.
3. **Stock from job POs:** should hardware received on a job's PO count into stock (and then you "Use from stock" on that job), or should only stock POs (no job) count? Default: every received PO line with a catalogue SKU counts.
4. **Cut-to-length hardware** (channel, base shoe, cap rail): do you keep those in stock as whole lengths you want counted? Default: not counted; only "each" items (hinges, clamps, handles) are.
5. **Stock below zero:** fine to allow it (it shows on the Low stock card) when you used parts you never received in the app? Default: allowed.
6. **Automatic "used on job":** do you want the job's hardware taken from stock automatically when an install is completed, instead of pressing "Use from stock"? Default: manual only.
7. **Reorder points:** which hardware do you keep on the shelf, and at what count do you reorder? They are blank (no warnings) until you set them in Catalogue → Hardware → Stock.

## Questions for the accountant (the owner forwards them; safe default in brackets)

1. **Credit notes:** deduct the GST on credit notes issued in the period on **line 107**, or net it into **line 103**? [The export shows both: line 107 suggested, net per code beside it.]
2. **Quick Method:** is the owner on it, and is the base "GST-included document totals, card surcharges excluded" what you want? [Shown, no remittance rate applied.]
3. **Card surcharges:** agree they are exempt financial services (CRA GI-200) to include in line 101 and not in line 103? [Yes, as shown.]
4. **Deposits:** OpenGlazier invoices deposits and progress payments as partial payments, so their GST is reported in the period the deposit invoice is issued. Is that how you want it reported? [Yes.]
5. **Refunds without a credit note** leave GST unchanged (RC4022). Should the owner always issue a credit note with a refund that is a price reduction? [The PDF reminds him; the app does not force it.]
6. **Records:** is regenerating an export on demand enough, or do you want each filed period's PDF and CSVs kept as frozen copies (and the period locked against backdated payments)? [Regenerate; no lock; the six-year retention is covered by the immutable ledger and the backups.]
7. **Out of scope, confirm you get them elsewhere:** Stripe processing fees and payouts (Stripe statements), purchases and input tax credits (line 106, from supplier invoices), and cheque numbers (not in `payments.csv` yet). [Not in the export.]
8. **Format:** one CSV per section, dollars with two decimals, ISO dates, comma-separated: does it import into your software as is? [Yes.]

## Deviations (Lanes A and B, Tasks 2–6)

- Task 3: Phase 10 shipped `toCsv(columns, rows)` (`{ header, value }` columns, a UTF-8 BOM, money cells `{ cents }`) in `packages/contracts/src/csv.ts`; `accountantCsv` declares one column list per file instead of header + cell arrays. `documents` may import `contracts`, so no `csv.ts` was added. The tests' `lines()` already strips the BOM.
- Task 3: dependency-cruiser does allow `documents → pricing`, but the Q1 fixture stays a hand-written literal (`accountant.fixture.test-support.ts`), so the pricing maths and the documents fixture are two independent checks of the same hand-computed ledger.
- Task 4: "DOES NOT TIE: do not file from this export. Report it as a bug." prints at the top of the document, above the GST summary, not inside the ties section; each failed tie is also ✗, and a failed roll-forward prints `≠`. The aging list's footer is the sum of its rows (not `closingAr`), so an aging mismatch shows in the list itself.
- Task 4: the return lines read "Suggested line 101/103/107" and "Suggested net tax", and the note says "have your accountant confirm every line before you file".
- Task 6: the company time zone is read inside the `REPEATABLE READ` transaction; the CSV reply also sends `x-content-type-options: nosniff`, like `sendPdf`.

## Deviations (Lane D and Task 13, Tasks 10–13)

- Task 10: the web client function is `procurementApi.stockUse`, not `useStock`: a `use…` name reads as a React hook to `react-hooks/rules-of-hooks`.
- Task 10: the stock-use mock is its own handler list, `mocks/stock-handlers.ts` (registered next to `accountantHandlers`): importing `replayable` from `field-handlers.ts` into `procurement-handlers.ts` is an import cycle that depcheck refuses.
- Task 10: the accountant mock answers the SYNTHETIC ledger's own quarter (2027 Q1) when no dates are sent, not the previous quarter of today, so the page has rows to show (`shortcut:` in the file); with dates it computes any period, including opening and closing balances, from the ten ledger rows. Its CSV routes call the real `accountantCsv`, so `apps/web` now depends on `@openglazier/documents` (mock only; the production bundle does not import it).
- Task 11: a 400 that names no field (a network error, say) lands on "To" too; the period and time zone print under the form; the page lists the period's invoice numbers so the e2e can find its own.
- Task 12: the PO page had no way to add a line by hand, so it gains an "Add line" row on drafts (kind, catalogue SKU on hardware lines, description filled from the SKU, qty, unit cost, required as `parseMoneyCell` refuses zero); the Purchase orders page gains "New stock order" (supplier → an empty PO with no job), because nothing in the UI created a PO without a job.
- Task 12: the Low stock card's items link to `/catalog?tab=hardware` on the client (the api's `href` stays `/catalog`), because a router link cannot carry a query string in its path.
- Task 13: the replayed receive in `e2e-real/phase11.spec.ts` goes through the api with the PO's previous version: a fully received PO no longer shows Receive.
- Task 13 (known gap, documented, not fixed): PO lines hold the SKU text, so renaming a catalogue item's SKU leaves older lines on the old SKU and receiving them adds no stock. The app has no rename screen (only `PUT /catalog/hardware/:id`), and the fix crosses the catalogue and procurement contexts (follow the rename in open PO lines, but not in design lines, whose SKU also matches the price book) or needs a migration (lines keyed by item id), so it is a `shortcut:` in `procurement/application/stock.ts` and a sentence in procurement.md.
