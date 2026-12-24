# Reporting API contract (v1.2): the dashboard and the reports

Owner: the reporting context (`apps/api/src/modules/reporting`, Phase 6 Task 8; reports Phase 10). Zod mirror: `packages/contracts/src/reporting.ts`. Every route is under `/api`, needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

## Model

| Schema              | Fields                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DashboardCardId`   | `quotes-follow-up`, `install-ready`, `awaiting-delivery`, `overdue-pos`, `ready-to-invoice`, `overdue-invoices`, `tasks-due`, `low-stock`                                                                                                                                                                                                                  |
| `DashboardSettings` | `order: DashboardCardId[]` (duplicates dropped, missing cards appended, so it is always a permutation), `hidden: DashboardCardId[]`. Stored in `instance_settings.dashboard`; the default is every card in the order above, none hidden.                                                                                                                   |
| `Dashboard`         | `cards: { id, title, count, items: { kind: job \| quote \| po \| task \| hardware, id, label, sub, since: string \| null, href }[] (≤ 20), groups?: { label, count }[] }[]`, in `order` without the hidden cards. `groups` only on `overdue-pos` (by supplier). `since` is a timestamp, or a `YYYY-MM-DD` date for due and expected dates.                 |
| `ReportPeriod`      | `from`, `to`: company-local `YYYY-MM-DD` dates, `from ≤ to`, at most 1,096 days. Errors name `to` (a malformed date names its own field).                                                                                                                                                                                                                  |
| `JobReportQuery`    | `ReportPeriod` + `dateBy: accepted \| installed \| invoiced \| paid` (default `accepted`): the `v_job_progress` milestone that must fall in the period.                                                                                                                                                                                                    |
| `CashFlowQuery`     | `asOf?: date` (default the company's today), `weeks?: 1–26` (default 13).                                                                                                                                                                                                                                                                                  |
| `SourceKey`         | a `LeadSource` (`walk_in`, `phone`, `email`, `web_form`) or `none`.                                                                                                                                                                                                                                                                                        |
| `CostSplit`         | `glass, hardware, labour, other, total: Money` (`total` = the sum of the four).                                                                                                                                                                                                                                                                            |
| `JobPnl`            | `jobId, number, title, customerId, customerName, jobType, source: SourceKey, status: JobAutoStatus, on: date` (the `dateBy` milestone), `quoted: { sell, cost: CostSplit, minutes, marginBp \| null }`, `invoiced: Money`, `actual: { cost: CostSplit, minutes, marginBp \| null }`.                                                                       |
| `PnlGroup`          | `key, label, jobs, marginJobs, quotedSell, quotedCost, quotedMarginBp \| null, invoiced, actualCost, actualMarginBp \| null, quotedMinutes, actualMinutes`.                                                                                                                                                                                                |
| `JobReport`         | `jobs: JobPnl[]` (by number), `byType`, `byCustomer`, `bySource: PnlGroup[]` (by label), `totals: PnlGroup` (key `total`).                                                                                                                                                                                                                                 |
| `QuoteReportRow`    | `quoteId, number, jobId, jobNumber, customerName, jobType, source, status: QuoteStatus, sentOn, acceptedOn \| null, value: Money, lostReason \| null, enquiryToSentDays \| null, sentToAcceptedDays \| null`.                                                                                                                                              |
| `QuoteOutcome`      | `key, label, sent, won, lost, expired, cancelled, open, wonValue, lostValue` (lost + expired), `openValue, winRateBp \| null`.                                                                                                                                                                                                                             |
| `QuoteReport`       | `quotes: QuoteReportRow[]` (by sent date), `summary: QuoteOutcome & { medianEnquiryToSentDays, medianSentToAcceptedDays }`, `byType`, `bySource: QuoteOutcome[]`, `months: { month: YYYY-MM, quotesSent, quotedValue, won, wonValue, invoiced, received, surcharges }[]`, `forecast: { asOf, backlog, openPipeline, winRateBp, weightedPipeline, total }`. |
| `CashFlow`          | `asOf, overdue, weeks: { start (a Monday), invoices, accepted, total }[], later, unscheduled, total, items: { kind: invoice \| accepted, id, label, jobNumber, customerName, expectedOn \| null, amount, overdue }[]`.                                                                                                                                     |
| `CustomerReport`    | `customers: { customerId, name, type, jobs, invoicedJobs, kind: repeat \| one-off \| prospect, firstJobOn, lastJobOn, lifetimeValue, invoiced, paid, balance, overdue, paidInvoices, paidOnTime, onTimeBp, medianDaysToPay }[]` (by name), `summary: { repeat, oneOff, prospects }`.                                                                       |
| `SupplierReport`    | `suppliers: { supplierId, name, kind, leadDays, pos, received, open, overdueOpen, onTime, onTimeBp, medianLeadDays, ordered, receivedCost, variance, reworks: { supplier, me, site_condition } }[]` (by name).                                                                                                                                             |
| `VisitReport`       | `visits: { visitId, jobId, jobNumber, kind, startsOn, crew, bookedMinutes, loggedMinutes, varianceMinutes, reschedules }[]` (by start), `totals: { visits, bookedMinutes, loggedMinutes, varianceMinutes, reschedules, rescheduledVisits }`.                                                                                                               |

**`low-stock`** ("Low stock"): hardware items with a `reorder_point` and `on_hand <= reorder_point` (negative counts too), fewest-above-reorder first, then by SKU. Item `kind: hardware`, `label` `<sku> · <name>`, `sub` `On hand <n> · reorder at <m>`, `since: null`.

## Rules (reports)

- **Period:** `[from, to]` are local dates of the company time zone; the api turns them into the instant range `[from 00:00, to + 1 day 00:00)` and SQL compares instants only. Date columns (`issued_on`, `due_on`, `expected_at`, payment dates) are compared as dates. Days between two moments are whole local calendar days.
- **Revenue** is accrual and pre-tax: the `subtotal` of the job's issued invoices and credit notes (credit notes are negative), by issue date. GST is never revenue.
- **Cash** (cash flow, monthly `received`, customer `invoiced`, `paid`, `balance`) is tax-inclusive. A refund lowers cash and reopens a balance but never changes revenue. A card surcharge is never revenue or `paid`; it appears only as the month's `surcharges`.
- **Cost:** received PO lines at their actual unit cost, else their unit cost (an actual of 0 is zero, not missing), of sent, acknowledged, partial and received POs only; plus labour. **Labour** minutes are closed time logs, each floored to a whole minute; cost = rate × minutes ÷ 60, half-up, once per job, at the current labour rate. Group and total rows add the job amounts and never re-round.
- **Actual margin** is `null` until something is received or time is logged; a group's actual margin is over its jobs that have one (`marginJobs`).
- **Quoted split:** the accepted option's lines' frozen `costByKind` (glass incl. processing, hardware, labour) and `labourMinutes`; `other` = cost − the three, so manual lines are all `other`.
- **Job type** = the items' design module or item category when they all agree, `mixed` when they differ, `none` without items. **Source** = the job's earliest lead's, else `none`. **Enquiry** = that lead's time, else the job's creation.
- **Win rate** = won ÷ (won + lost + expired) of quotes sent in the period; cancelled quotes are left out, open ones (sent or viewed) count as open. A quote's **value** is its accepted option's subtotal, else the first option of its latest sent revision. Enquiry → sent is shown only for the job's first sent quote.
- **Medians** are lower medians (an integer, never an average). **Rates** are basis points, half-up, and `null` when the denominator is 0.
- **Forecast** (as of `to`): backlog (accepted sell not yet invoiced on non-credit invoices, never below 0, closed jobs excluded) + open pipeline (sent or viewed, not expired) × the period's win rate.
- **Cash-flow buckets:** issued invoices' balances as of `asOf` on their due date (past due → `overdue`), and accepted work not yet invoiced (accepted total − issued non-credit totals) on the earliest open install work order's date + the customer's terms (else `unscheduled`), in Monday-start weeks from `asOf`'s week, then `later`. Inflows only.
- **Customers** are lifetime: `invoicedJobs` ≥ 2 → repeat, 1 → one-off, 0 → prospect. On time and days to pay count invoices whose balance is ≤ 0 now (last payment date ≤ due date).
- **Suppliers** by PO sent date: on time = local received date ≤ expected date; lead days = sent → received; variance = Σ received qty × (actual − unit) where an actual is set; reworks by fault on the POs' lines.
- **Visits:** done visits that start in the period; booked = (end − start) × max(1, crew).
- **CSV:** there are no CSV routes. The web exports the rows it shows with `toCsv` (`packages/contracts/src/csv.ts`): RFC 4180, UTF-8 BOM, `\r\n`, money as plain decimals, and text that a spreadsheet would read as a formula prefixed with `'`.

## Routes

| Route                     | Request / query         | Response                                          |
| ------------------------- | ----------------------- | ------------------------------------------------- |
| `GET /dashboard`          |                         | `200 Dashboard`                                   |
| `GET /settings/dashboard` |                         | `200 DashboardSettings`                           |
| `PUT /settings/dashboard` | `DashboardSettings`     | `200 DashboardSettings` · `400` (unknown card id) |
| `GET /reports/jobs`       | `from`, `to`, `dateBy?` | `200 JobReport` · `400` (period, dateBy)          |
| `GET /reports/quotes`     | `from`, `to`            | `200 QuoteReport` · `400`                         |
| `GET /reports/cash-flow`  | `asOf?`, `weeks?`       | `200 CashFlow` · `400`                            |
| `GET /reports/customers`  |                         | `200 CustomerReport`                              |
| `GET /reports/suppliers`  | `from`, `to`            | `200 SupplierReport` · `400`                      |
| `GET /reports/visits`     | `from`, `to`            | `200 VisitReport` · `400`                         |

## Changelog

- v1 (Phase 6): first version.
- v1.1 (Phase 10): the six reports; CSV export is client-side through `toCsv` (`packages/contracts`).
- v1.2 (Phase 11): card `low-stock`, item `kind: hardware` (appended, so a saved order gains it last).
