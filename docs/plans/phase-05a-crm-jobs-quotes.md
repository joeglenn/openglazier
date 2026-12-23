# Phase 5a: CRM, Jobs, Quotes, Portal and Diary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** design → quote → send → the customer views and accepts online through a tokenised link, with every step in the job diary and a print-ready PDF from the in-app Chromium pool.

**Architecture:** Three new api contexts follow the house patterns. `crm` (customers, contacts, sites, leads, public enquiry form) and `diary` are CRUD (`routes.ts` + `service.ts` with Prisma), like `catalog`. `sales` (jobs, job items, quotes, revisions, options, lines, acceptances, portal tokens) has full layering, like `design`. Quote money comes from `priceDesign` (design lines) plus manual lines, totals from a new pure `quoteOptionTotals` over `computeTax`. Sending freezes a customer-facing snapshot. PDFs are HTML from a new pure `packages/documents`, printed by a `PdfRenderer` port whose adapter is a `puppeteer-core` page pool over a system Chromium (ADR-012). The customer portal is public routes keyed by a hashed, expiring, revocable token.

**Tech Stack:** Fastify 5 + zod 4, Prisma 6 + Postgres 16, pg-boss (`JobQueue.send(tx, …)`), `puppeteer-core` (new), `sharp` (new), `@fastify/rate-limit` (new), `uqr` (new, QR SVG, in `packages/documents`), `pdfjs-dist` (installed, tests read PDF text), React 19 + TanStack Router/Query + Mantine 9, MSW, Playwright.

**Spec:** [`../spec.md`](../spec.md): §0.2 (single user), §1.2 rows Q7–Q12, §1.3 rows J1, J4 (quote), J8, §1.6 rows G1–G5, §1.1 row D20, §1.10 row A9, §2.3 (`crm`, `sales`, `diary`), §2.4 (ports, unit of work, state machine, optimistic `version`), §2.5 (money, tax), §3 (crm, sales, diary tables), §4 (queues), §5, §6 items 5 and 8, §7. Roadmap: [`../roadmap.md`](../roadmap.md), Phase 5. ADR: [`../adr/012-single-container.md`](../adr/012-single-container.md). **Sibling plan:** [`phase-05b-flat-glass-and-dxf-import.md`](phase-05b-flat-glass-and-dxf-import.md) covers D1, D3, D8, D17 (flat-glass 3D) and O11; nothing here touches `packages/core/src/design-modules` or `packages/render`.

## Starting state

`main` at or after `6a5107d`. Check before Task 1:

- `next(tx, 'JOB' | 'QUOTE')` (`modules/account/numbering.ts`), `audit(tx, …)` (`shared/audit.ts`), `JobQueue.send(tx, …)` (`shared/jobs/job-queue.ts`), `ObjectStorage.signedUrl` and `GET /api/files/:key`, `QUOTE_FLOW` + `transition()` (`modules/sales/domain/quote-status.ts`), `computeTax` and `priceDesign`/`compareVendors` (`@openglazier/pricing`), `ReadySchema` with `pdf` (contract auth-setup v1.3).
- **Not on main yet:** `toPricingInput(r: DesignResult): PricingInput` (phase-03 Task 12, pricing half) and the `shower` module (phase-04 Task 9). Task 10 consumes `toPricingInput` exactly as phase-03 Task 12 specifies it. If it is still missing when Task 10 starts, the integrator first runs phase-03 Task 12's `packages/pricing/src/from-design.ts` + its test (pure, about 0.2 h); the UI half of that task is not needed here.

## Global Constraints

- Single user (spec §0.2): no roles, assignees, teams, reviewers or customer accounts. Customers reach a quote only through a portal link.
- Money is `Money` (integer cents, CAD only), half-up on the magnitude. JSON is `{ "cents": "<integer string>" }`. Basis points are integer strings. No `number` arithmetic on money (lint rule).
- Lengths are integer ticks (1/8128"). Cut sizes print with `formatCut` (down), never `formatMeasured`.
- Every editable aggregate carries `version`; a stale write is `409 CONFLICT` "changed on another device". For a quote, **every** write (header, option, line, send, revise, lose, cancel) sends the quote's `version`.
- A **sent revision is immutable**: app guard (`409 REVISION_LOCKED`) plus a DB trigger on `quote_revisions`. The customer, the portal and the PDF see only the frozen `snapshot`, which never contains cost or margin.
- Portal tokens: 32 random bytes, base64url (43 chars) in the link, only the sha256 hex stored, 90-day expiry, revocable, one quote each. A malformed, unknown, expired or revoked token gets the **same** `404 NOT_FOUND`, with no customer data (spec §6 item 5).
- Tokens never reach a log line: the request URL is masked to `/api/portal/[token]` (spec §5 item 9).
- Audit (G4): `quote.send`, `quote.revise`, `quote.accept`, `quote.lose`, `quote.cancel`. Everything else is a diary entry.
- Diary entries are append-only: only `pinned` may change after insert (DB trigger).
- Uploads: magic-byte sniffing (PNG, JPEG, WebP, PDF), 25 MiB per file, images re-encoded by `sharp`, which drops all EXIF including GPS (spec §6 item 8).
- Public routes (portal, enquiry) are rate-limited per client IP (`clientOf(req, config).ip`) and answer `429 TOO_MANY_ATTEMPTS` problem+json with `Retry-After`.
- Chromium: JavaScript disabled, every network request except `data:` aborted, 1–2 reused pages (`PDF_PAGES`, default 2), 30 s timeout, restart after a crash or every 200 renders.
- Contract first: each new area gets `docs/contracts/<area>.md` v1 and zod in `packages/contracts` (Task 1) before any route. `contract.test.ts` must hit every route; MSW mocks refuse what the api refuses.
- New migration is `0005_crm_sales` (05b takes `0006_*`). Postgres in tests comes from Testcontainers; at most 8 test workers.
- SYNTHETIC defaults (quoting settings, item-category fields) are labelled and editable; `TODO(real-data)` where the owner's numbers go.
- Never commit IPs, LAN or tailnet names, hostnames or the owner's name; use `example.com`. Gate after every task: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck`.

## Review Focus

1. **The customer double-clicks Accept, or accepts in two tabs:** exactly one acceptance row, one diary entry and one `email.send` job; the second request gets `409 ILLEGAL_TRANSITION` (Task 12).
2. **The link is opened after `expires_at` but before the hourly expiry sweep:** accept is refused with `409 QUOTE_EXPIRED` and the page says the quote has expired; nothing is written (Task 12).
3. **The owner edits a line from a stale tab after sending:** `409 CONFLICT` (stale version) or `409 REVISION_LOCKED`, and the sent snapshot, portal view and PDF are unchanged (Task 11).
4. **A customer or job name with `&`, `<`, quotes or an emoji** ("Smith & Sons <Ltd>", "O'Brien 🪟"): printed literally in the PDF and the portal, never as markup (Task 4, Task 17).
5. **A design is edited, or a price book re-committed, after its line was added:** the line keeps its pinned `resultHash`, price and book version; the draft editor flags it `stale`, and a sent quote never moves (Task 10).

## Decisions this plan makes (spec deviations, one line each)

- PDFs render in the request (owner download and portal download), not through a `pdf` queue; branding is read at render time (Q8), so nothing is cached. `shortcut: renders per download, add the pdf queue when invoices are emailed in bulk (Phase 9)`.
- Images are normalised by `sharp` in the request, not in a `media` queue. `shortcut: inline sharp, move to the media queue if uploads time out`.
- `quotes.current_revision_id` is dropped: the current revision is the highest `rev_no`.
- Adds a `contacts` table (J1 and §2.3 list contacts; §3 has no table) and `line_items.tax_code_ids uuid[]` (§3 has one `tax_code`; GST + PST needs two).
- A customer question is a **pinned** diary note tagged `customer-question` (G2: visible until actioned); §3's diary kinds have no "question".
- "Email" in Q10/Q12 for this phase is a `mailto:` link plus a queued `email.send` job whose handler logs only. `shortcut: log-only email handler, MailTransport arrives in Phase 9 (A5)`.
- Portal tokens live 90 days from issue, independent of quote expiry, so a customer can still read an expired quote and ask a question. Each "Copy link" and each owner PDF download of a sent quote mints a new token (the raw token is never stored).
- Customer acceptance is a typed name (no drawn signature): `acceptances.signature_key` is not created.
- Quote line `qty` is a positive integer. `shortcut: whole quantities, add milli-units when a line needs 2.5 h`.

---

## Parallel lanes

Tasks in one lane run in order; lanes touch disjoint files except the shared registration points listed below, which the integrator merges by keeping both sides.

| Lane | Owns                                                                       | Tasks                  | Starts after                                  | Agent-h |
| ---- | -------------------------------------------------------------------------- | ---------------------- | --------------------------------------------- | ------- |
| 0    | contracts, schema, foundation wiring                                       | 1 → 2                  | —                                             | 0.8     |
| A    | `apps/api/src/modules/{crm,diary}`                                         | 6 → 7 → 8              | Task 2 (Task 7 convert: Task 9)               | 1.1     |
| B    | `packages/pricing/src/quote-totals.ts`, `packages/documents`, `shared/pdf` | 3 → 4 → 5              | Task 1 (Task 5: Task 2)                       | 1.0     |
| C    | `apps/api/src/modules/sales`, `catalog` (item categories, `index.ts`)      | 9 → 10 → 11 → 12       | Task 2 (Task 10: Task 3; Task 11: Tasks 4, 8) | 2.0     |
| D    | `apps/web`                                                                 | 13 → 14 → 15 → 16 → 17 | Tasks 1 and 3 (mocks only)                    | 1.8     |
| —    | e2e (mock + real), exit check                                              | 18                     | all                                           | 0.35    |

**Total: 7 agent-hours** (05b: 5 h; Phase 5 = 12 h). Critical path: 1 → 2 → 9 → 10 → 11 → 12 → 18 (about 3.2 h).

**Shared registration points** (each lane adds its own lines; the integrator keeps both sides on merge): `apps/api/src/app.ts` (route registration), `shared/http/auth-hook.ts` (`PUBLIC_ROUTES`), `src/contract.test.ts` (one `describe` per area, inserted before `covers every route`), `main.ts` (workers). **Integrator-owned root files touched:** `.dependency-cruiser.cjs` (Task 4: `onlyImports('documents', ['core', 'pricing', 'render', 'contracts'])`, spec §2.1), `.github/workflows/ci.yml` (Task 5: `CHROMIUM_PATH` on the Test step).

---

## File structure

```
docs/contracts/crm.md                          # v1: customers, contacts, sites, leads, enquiries
docs/contracts/sales.md                        # v1: jobs, items, quotes, quoting settings, portal (public)
docs/contracts/diary.md                        # v1: entries, pins, files, search
docs/contracts/catalog.md                      # v1.1: + item categories (D20)
packages/contracts/src/{crm,sales,diary}.ts    # zod mirrors; catalog.ts exports withRow/Name/BpSchema + item categories
packages/contracts/src/phase5.test.ts
packages/pricing/src/quote-totals.ts           # quoteOptionTotals()
packages/documents/                            # NEW pure package: escape.ts, layout.ts, quote.ts, index.ts
apps/api/prisma/schema.prisma                  # crm, sales, diary blocks
apps/api/prisma/migrations/0005_crm_sales/migration.sql
apps/api/src/shared/media/{sniff,images}.ts    # magic bytes (moved from settings.routes), sharp normalise
apps/api/src/shared/pdf/pdf-renderer.ts        # PdfRenderer port + fake + unavailable
apps/api/src/shared/pdf/chromium.ts            # puppeteer-core page pool
apps/api/src/shared/pdf/pdf-text.test-support.ts
apps/api/src/shared/http/rate-limit.ts         # @fastify/rate-limit with our key and 429 problem
apps/api/src/shared/log.ts                     # createLogger(): redaction + portal-token masking
apps/api/src/modules/crm/{routes,service,leads.routes,leads.service,turnstile,index}.ts
apps/api/src/modules/diary/{routes,service,index}.ts
apps/api/src/modules/catalog/index.ts          # activePriceBooks() for sales
apps/api/src/modules/sales/
  domain/quote.ts                              # types, errors, assertDraft, quoteFlags
  domain/snapshot.ts                           # buildSnapshot() — customer-facing, no cost
  application/jobs.ts                          # jobs + job items
  application/quotes.ts                        # drafts, options, lines, send, revise, duplicate, lose, cancel, links, pdf
  application/portal.ts                        # view, accept, decline, question, pdf
  infrastructure/quote.repo.ts                 # Prisma reads → domain views
  interface/{routes,portal.routes}.ts
  index.ts                                     # createJob() for crm; services for app.ts
apps/web/src/mocks/{work-db,crm-handlers,sales-handlers,diary-handlers}.ts
apps/web/src/features/crm/{api.ts,CustomersPage,CustomerPage,LeadsPage,EnquiryPage}.tsx
apps/web/src/features/jobs/{api.ts,JobsPage,JobPage,Diary,DiarySearchPage}.tsx
apps/web/src/features/quotes/{api.ts,QuotesPage,QuotePage,LinesTable,SendDialog,QuotingSettings}.tsx
apps/web/src/features/catalog/ItemCategoriesPage.tsx
apps/web/src/features/portal/PortalPage.tsx
apps/web/src/Shortcuts.tsx
apps/web/e2e/{crm,quote-flow}.spec.ts, apps/web/e2e-real/phase5.spec.ts
infra/compose/e2e-real.yml                     # CHROMIUM_PATH for the app container
```

---

### Task 1: Contracts v1 (crm, sales + portal, diary; catalog v1.1)

**Files:**

- Create: `docs/contracts/{crm,sales,diary}.md`, `packages/contracts/src/{crm,sales,diary}.ts`
- Modify: `docs/contracts/catalog.md` (v1.1), `packages/contracts/src/catalog.ts` (export `withRow`, `Name`, `BpSchema`; add item categories), `packages/contracts/src/index.ts`
- Test: `packages/contracts/src/phase5.test.ts`

**Interfaces:**

- Consumes: `MoneySchema`, `withRow`, `updateOf` (catalog.ts).
- Produces (names every later task uses; each `…Schema` has its `z.infer` type without the suffix):
  - crm.ts: `CustomerTypeSchema = z.enum(['residential','commercial','builder'])`, `ProvinceSchema` (13 codes, default `'AB'`), `PhoneE164Schema` (`/^\+[1-9]\d{6,14}$/`), `CustomerInputSchema { name, type, email: email|null=null, phone: PhoneE164|null=null, billingAddress='', province='AB', termsDays: int≥0 = 0, creditLimit: Money|null=null, priceLevelBp: Bp|null=null (−5000…5000), notes='' }`, `CustomerSchema = withRow(…)`, `CustomerDetailSchema = Customer & { contacts: Contact[], sites: Site[] }`, `ContactInputSchema { name, role='', email|null, phone|null }`, `SiteInputSchema { address, accessNotes='', lat: number|null=null, lng: number|null=null }`, `LeadSourceSchema = z.enum(['walk_in','phone','email','web_form'])`, `LeadStatusSchema = z.enum(['new','converted','dismissed'])`, `LeadInputSchema { source: Exclude<…,'web_form'>, name, email|null, phone|null, jobType, roughSize='', message='', address='' }`, `LeadSchema` (+ `id, version, status, customerId|null, jobId|null, photos: { url }[], createdAt`), `LeadConvertSchema { version, customerId?: uuid, jobTitle }`, `LeadConvertResultSchema { customerId, jobId }`, `EnquiryConfigSchema { turnstileSiteKey: string|null, jobTypes: string[] }`, `ENQUIRY_MAX_PHOTOS = 5`, `UPLOAD_MAX_BYTES = 25 * 1024 * 1024`.
  - catalog.ts: `ItemFieldSchema { key: slug, label, type: z.enum(['length','text','number']) }`, `ItemCategoryInputSchema { name, fields: ItemField[] = [] }`, `ItemCategorySchema = withRow(…) & { imageUrl: string|null }`.
  - sales.ts: `JobInputSchema { customerId, siteId: uuid|null=null, title, location: string|null=null }`, `JobSchema { id, version, number, customerId, customerName, siteId, siteAddress: string|null, title, location, createdAt, closedAt|null }`, `JobItemInputSchema { description, qty: int≥1 = 1, designId: uuid|null=null, categoryId: uuid|null=null, fields: Record<string, string|number> = {} }`, `JobItemSchema = withRow(…) & { jobId, designHash: string|null }`, `JobDetailSchema = Job & { items: JobItem[], quotes: QuoteSummary[] }`, `QuotingSettingsSchema { markupBp: Bp, minMarginBp: Bp, labourRatePerHour: Money, validDays: 1…365, followUpDays: 1…60, overdueForSendingDays: 1…60, defaultTaxCodes: string[] }`, `QUOTE_STATUSES` (same 7 as the api), `QuoteStatusSchema`, `QuoteFlagSchema = z.enum(['overdue-for-sending','follow-up-due'])`, `PresentationSchema { mode: 'itemised'|'summary' = 'itemised', showDimensions = true, showTerms = true }`, `LineInputSchema = discriminatedUnion('kind', [ { kind:'item', jobItemId, qty?: int≥1, unitPrice?: Money, taxCodeIds?: uuid[] }, { kind:'manual', description, qty: int≥1, unitPrice: Money, cost: Money = 0, taxCodeIds?: uuid[] } ])`, `LineSchema { id, kind, description, qty, unitPrice, amount, cost, taxCodeIds, jobItemId|null, design: { designId, resultHash, priceBookId, priceBookVersion, panels: { widthTicks, heightTicks, glassKey }[] }|null, warnings: string[], stale: 'design-changed'|'price-book-changed'|null }`, `OptionTotalsSchema { subtotal, taxes: { taxCodeId, code, name, rateBp, amount }[], total, cost, marginBp: Bp, warnings: 'MARGIN_BELOW_MIN'[] }`, `OptionSchema { id, label, lines, totals }`, `RevisionSchema { id, revNo, sentAt|null, coverNote, terms, presentation, validDays, options }`, `AcceptanceSchema { optionId, name, acceptedAt, ip, userAgent, notes }`, `QuoteSchema { id, version, number, jobId, jobNumber, customerName, status, flags, sentAt|null, viewedAt|null, expiresAt|null, lostReason|null, acceptance|null, revision: Revision, revisions: { revNo, sentAt|null }[] }`, `QuoteSummarySchema { id, number, jobId, jobTitle, customerName, status, flags, total: Money|null, updatedAt }`, bodies `VersionSchema { version }`, `QuoteHeaderUpdateSchema { version, coverNote, terms, presentation, validDays }`, `OptionWriteSchema { version, label }`, `LineCreateSchema { version, line: LineInput }`, `LineUpdateSchema { version, qty, description?, unitPrice?, taxCodeIds? }`, `QuoteLoseSchema { version, reason }`, `SendResultSchema { quote: Quote, portalUrl }`, `PortalLinkSchema { url, expiresAt }`, `QuoteSnapshotSchema { number, revNo, issuedAt, expiresAt, units, customer: { name, email|null, phone|null, billingAddress }, site: { address }|null, jobTitle, coverNote, terms, presentation, options: { id, label, lines: { description, qty, unitPrice, amount, dimensions: { widthTicks, heightTicks }[] }[], subtotal, taxes: { code, name, rateBp, amount }[], total }[] }` (`.strict()` at every level, so a `cost` key fails parsing), `PortalQuoteSchema { company: { name|null, logoUrl|null, phone|null, email|null, address|null, gstNumber|null }, quote: QuoteSnapshot, status, canAccept, acceptedOptionId|null, acceptedName|null }`, `PortalAcceptSchema { optionId, name: trim 2…200, notes: ≤2000 = '' }`, `PortalDeclineSchema { reason: ≤2000 = '' }`, `PortalQuestionSchema { message: 1…2000, name: ≤200 = '' }`.
  - diary.ts: `DiaryKindSchema = z.enum(['note','photo','file','email','sms','system','acceptance','payment'])`, `AttachmentTagSchema = z.enum(['before','after','measurement','show_customer'])`, `AttachmentSchema { id, mime, bytes, tags, url }`, `DiaryEntrySchema { id, jobId, jobNumber, kind, body, pinned, tags: string[], createdAt, attachments }`, `NoteInputSchema { body: 1…10000, pinned = false, tags: string[] = [] }`, `PinSchema { pinned }`, `DiarySearchQuerySchema { q?: string, kind?: DiaryKind, jobId?: uuid }`.

Each `.md` follows `design.md`/`catalog.md`: owner, zod mirror path, units, a model table, a route table with every status and code, and a changelog line. The route tables are the ones Tasks 6–12 implement:

- crm.md: `GET/POST /customers` (`?q=` matches name, email or phone), `GET/PUT/DELETE /customers/:id` (DELETE `409` once a job uses it), `POST /customers/:id/contacts`, `PUT/DELETE /contacts/:id`, `POST /customers/:id/sites`, `PUT/DELETE /sites/:id`, `GET /leads?status=`, `POST /leads`, `POST /leads/:id/convert`, `POST /leads/:id/dismiss` (`{ version }`), public `GET /enquiries/config`, public `POST /enquiries` (multipart: the `LeadInput` text fields minus `source`, `website` honeypot, `cf-turnstile-response`, up to 5 `photo` files) → `201 { received: true }` · `400` · `413` · `429`.
- sales.md: `GET/POST /jobs` (`?q=`, `?customerId=`), `GET/PUT /jobs/:id`, `POST /jobs/:id/items`, `PUT/DELETE /job-items/:id` (DELETE `409` once a quote line uses it), `POST /jobs/:id/quotes` → `201 Quote`, `GET /quotes?status=&flag=`, `GET /quotes/:id`, `PUT /quotes/:id/revision`, `POST /quotes/:id/options`, `PUT/DELETE /quote-options/:id` (body/query `version`), `POST /quote-options/:id/lines`, `PUT/DELETE /quote-lines/:id`, `POST /quotes/:id/{send,revise,duplicate,lose,cancel}`, `POST /quotes/:id/links` → `201 PortalLink`, `POST /quotes/:id/links/revoke` → `204`, `GET /quotes/:id/revisions/:revNo` → `200 QuoteSnapshot` (sent only), `GET /quotes/:id/pdf?rev=` → `application/pdf`, `GET/PUT /settings/quoting`; portal (public): `GET /portal/:token`, `GET /portal/:token/pdf`, `POST /portal/:token/{accept,decline,question}`. Codes: `409 CONFLICT`, `409 REVISION_LOCKED`, `409 ILLEGAL_TRANSITION`, `409 QUOTE_EXPIRED`, `422 QUOTE_EMPTY`, `422 DESIGN_HAS_ERRORS`, `503 EXTERNAL_SERVICE` (Chromium down).
- diary.md: `GET /jobs/:id/diary?kind=` (pinned first, then newest), `POST /jobs/:id/diary` (note), `POST /jobs/:id/diary/files` (multipart `file`, `body`, `tags`, `attachmentTags`), `PUT /diary/:id/pin`, `GET /diary/search?q=&kind=&jobId=` (Postgres full text, max 50, newest first).

- [ ] **Step 1: Write the failing test**

```ts
// packages/contracts/src/phase5.test.ts
it('a snapshot with a cost anywhere fails to parse', () => {
  const s = SYNTHETIC_SNAPSHOT; // one option, one line, GST
  expect(QuoteSnapshotSchema.parse(s)).toEqual(s);
  const leaky = structuredClone(s) as Record<string, any>;
  leaky.options[0].lines[0].cost = { cents: '100' };
  expect(QuoteSnapshotSchema.safeParse(leaky).success).toBe(false);
});
it('LineInput needs a unit price for a manual line', () => {
  expect(
    LineInputSchema.safeParse({ kind: 'manual', description: 'Install', qty: 1 }).success,
  ).toBe(false);
});
it('phone must be E.164 and province defaults to AB', () => {
  expect(CustomerInputSchema.parse({ name: 'A', type: 'residential' }).province).toBe('AB');
  expect(
    CustomerInputSchema.safeParse({ name: 'A', type: 'residential', phone: '403-555-0100' })
      .success,
  ).toBe(false);
});
it('portal accept trims the typed name and needs two characters', () => {
  expect(PortalAcceptSchema.safeParse({ optionId: UUID, name: ' J ' }).success).toBe(false);
  expect(PortalAcceptSchema.parse({ optionId: UUID, name: ' Jo Smith ' }).name).toBe('Jo Smith');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run packages/contracts/src/phase5.test.ts`
Expected: FAIL (`QuoteSnapshotSchema` is not exported).

- [ ] **Step 3: Write the contract docs and the zod files** with exactly the names above. `SYNTHETIC_SNAPSHOT` lives in `packages/contracts/src/fixtures.test-support.ts` (exclude `*.test-support.ts` in `packages/contracts/tsconfig.build.json`), and Tasks 4 and 5 reuse it: customer `Smith & Sons <Ltd>`, one line `$1,234.50 × 1` and one `$100.00 × 2`, GST 5% → subtotal `143450`, GST `7173`, total `150623`.

- [ ] **Step 4: Run test to verify it passes**

Run: the same command. Expected: PASS (4 tests), then the gate.

- [ ] **Step 5: Commit**

```bash
git add docs/contracts packages/contracts && git commit -m "docs(contract): crm, sales (+portal), diary v1; catalog v1.1 item categories; zod mirrors"
```

**Deviations (as built):**

- crm.ts also exports `ContactSchema` and `SiteSchema` (`withRow(…)` + `customerId`), which `CustomerDetailSchema` needs.
- Public text is capped at the trust boundary: lead `name` ≤ 200, `jobType` ≤ 100, `roughSize` ≤ 200, `message` ≤ 5000, `address` ≤ 500; diary tags 1–50 characters, at most 20; `QuoteHeaderUpdate.coverNote` ≤ 10 000 and `terms` ≤ 20 000.
- The snapshot's money objects are strict too (`MoneySchema.strict()`), so `{ cents, cost }` also fails; the test checks a `cost` key at the line, option and top level.
- The Chromium-down code is the existing `EXTERNAL_SERVICE_ERROR` (from `ExternalServiceError`), not `EXTERNAL_SERVICE`.
- `PUT /settings/quoting` takes `QuotingSettings` without a `version`, like `PUT /settings/company`.
- The Turnstile failure path is `turnstile` (Task 7), not `cf-turnstile-response`.
- catalog.md v1.1 also lists Task 9's `PUT /catalog/item-categories/:id/image`.

---

### Task 2: Schema `0005_crm_sales` and foundation wiring

**Files:**

- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/{app.ts,main.ts,test-app.ts}`, `shared/audit.ts`, `shared/jobs/{queues,job-queue}.ts`, `modules/account/settings.routes.ts` (import the moved `sniffImage`), `apps/api/package.json` (`sharp`, `@fastify/rate-limit`)
- Create: `prisma/migrations/0005_crm_sales/migration.sql`, `shared/media/{sniff,images}.ts`, `shared/pdf/pdf-renderer.ts`, `shared/http/rate-limit.ts`, `modules/diary/{service,index}.ts`
- Test: `shared/db/schema.test.ts` (extend), `shared/media/images.test.ts`, `shared/http/rate-limit.test.ts`

**Interfaces:**

- Consumes: `Tx`, `audit`, `JobQueue`, `clientOf`, `TooManyAttemptsError`, `ObjectStorage`.
- Produces:
  - Tables (spec §3 names, std columns `id uuid v7, created_at, updated_at, version, created_by`): `customers`, `contacts` (FK cascade), `sites` (FK restrict), `leads` (`source lead_source`, `status lead_status default 'new'`, `customer_id?`, `job_id?`, `payload jsonb`), `item_categories` (`name uniq`, `fields jsonb default '[]'`, `image_key?`; migration seeds SYNTHETIC rows `Framed shower`, `Window / door glass`, `Cabinet glass`, `Framed storefront`, `Security screen`, each with fields `width (length)`, `height (length)`, `notes (text)`), `jobs` (`number uniq`, `customer_id`, `site_id?`, `title`, `location?`, `closed_at?`), `job_items` (`job_id`, `design_id?`, `category_id?`, `description`, `qty int`, `fields jsonb`, `sort int`), `quotes` (`job_id`, `number uniq`, `status text CHECK in the 7`, `sent_at?`, `viewed_at?`, `expires_at?`, `lost_reason?`), `quote_revisions` (`quote_id`, `rev_no`, `cover_note`, `terms`, `presentation jsonb`, `valid_days int`, `snapshot jsonb?`, `totals jsonb?`, `price_book_versions jsonb?`, `sent_at?`, unique `(quote_id, rev_no)`), `quote_options` (`revision_id` cascade, `label`, `sort`), `line_items` (`option_id` cascade, `kind text CHECK in ('item','manual')`, `job_item_id?`, `description`, `qty int CHECK > 0`, `unit_price_cents bigint`, `cost_cents bigint`, `tax_code_ids uuid[]`, `design_id?`, `design_result_hash?`, `design_summary jsonb?`, `price_book_id?`, `price_book_version int?`, `warnings text[]`, `sort`), `acceptances` (`quote_revision_id`, `option_id`, `name`, `ip`, `user_agent`, `accepted_at`, `notes`), `portal_tokens` (`token_hash uniq`, `subject_kind text`, `subject_id uuid`, `expires_at`, `revoked_at?`, `last_viewed_at?`), `diary_entries` (`job_id`, `kind diary_kind`, `body`, `pinned`, `tags text[]`, `tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', body)) STORED` + GIN index), `attachments` (`diary_entry_id`, `object_key`, `mime`, `bytes int`, `tags attachment_tag[]`); `instance_settings.quoting jsonb NOT NULL DEFAULT '{}'`. Prisma: `tsv Unsupported("tsvector")?`.
  - Triggers: `quote_revisions` BEFORE UPDATE OR DELETE raises when `OLD.sent_at IS NOT NULL`; `diary_entries` BEFORE UPDATE raises when `body`, `kind`, `job_id` or `tags` change, and BEFORE DELETE always raises.
  - `AppDeps` gains `readonly jobs: JobQueue; readonly pdf: PdfRenderer`. `main.ts` passes `createJobQueue(boss)` and `unavailablePdf` (Task 5 swaps it). `buildDbTestApp` defaults: `jobs: createRecordingJobQueue()` (in `test-app.ts`: records `{ queue, data }[]`, ignores `tx`) and `pdf: createFakePdfRenderer()`.
  - `shared/pdf/pdf-renderer.ts`: `export interface PdfRenderer { render(html: string): Promise<Uint8Array>; ping(): Promise<void>; close(): Promise<void> }`, `createFakePdfRenderer(): PdfRenderer` (returns the bytes of `'%PDF-FAKE\n' + html`), `unavailablePdf: PdfRenderer` (render throws `ExternalServiceError('chromium', false)`, ping rejects).
  - `JobData` adds `'email.send': { readonly template: 'quote.accepted' | 'quote.declined' | 'quote.question'; readonly quoteId: string }` (`retryLimit: 5`) and `'sales.expire-quotes': Record<string, never>`.
  - `AuditAction` adds `'quote.send' | 'quote.revise' | 'quote.accept' | 'quote.lose' | 'quote.cancel'`.
  - `shared/media/sniff.ts`: `sniffImage(bytes): 'image/png' | 'image/jpeg' | undefined` (moved unchanged) and `sniffUpload(bytes): 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | undefined`.
  - `shared/media/images.ts`: `normaliseImage(bytes: Uint8Array): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' }>` — `sharp(bytes).rotate()`, PNG stays PNG, everything else becomes JPEG q85, max 4096 px on the long side; output carries no metadata.
  - `shared/http/rate-limit.ts`: `registerRateLimit(app, config): Promise<void>` (`global: false`, `keyGenerator: (req) => clientOf(req, config).ip`, errors become `TooManyAttemptsError` with `Retry-After`). Routes opt in with `config: { rateLimit: { max, timeWindow } }`.
  - `modules/diary/index.ts`: `export async function addEntry(tx: Tx, e: { jobId: string; kind: DiaryKind; body: string; pinned?: boolean; tags?: readonly string[]; attachments?: readonly { key: string; mime: string; bytes: number; tags?: readonly AttachmentTag[] }[] }): Promise<string>` (returns the entry id).

- [ ] **Step 1: Write the failing tests**

```ts
// shared/db/schema.test.ts (additions)
it('a sent revision cannot be updated or deleted', async () => {
  const rev = await seedSentRevision(db.prisma); // helper in the test: customer → job → quote → revision with sent_at
  await expect(
    db.prisma.quoteRevision.update({ where: { id: rev.id }, data: { coverNote: 'x' } }),
  ).rejects.toThrow(/immutable/);
  await expect(db.prisma.quoteRevision.delete({ where: { id: rev.id } })).rejects.toThrow(
    /immutable/,
  );
});
it('a diary entry keeps its body; only pinned changes', async () => {
  const e = await seedEntry(db.prisma, 'first');
  await db.prisma.diaryEntry.update({ where: { id: e.id }, data: { pinned: true } });
  await expect(
    db.prisma.diaryEntry.update({ where: { id: e.id }, data: { body: 'edited' } }),
  ).rejects.toThrow(/append-only/);
});
it('full-text search finds "tempered" in "Tempered glass arrived"', async () => {
  const rows = await db.prisma.$queryRaw<
    { n: bigint }[]
  >`SELECT count(*) n FROM diary_entries WHERE tsv @@ websearch_to_tsquery('english', 'tempered')`;
  expect(rows[0]?.n).toBe(1n);
});
it('seeds 5 item categories and an empty quoting setting', async () => {
  expect(await db.prisma.itemCategory.count()).toBe(5);
});

// shared/media/images.test.ts
it('strips GPS EXIF from a JPEG', async () => {
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 0/1' } })
    .toBuffer();
  expect((await sharp(jpeg).metadata()).exif).toBeDefined();
  const out = await normaliseImage(jpeg);
  expect(out.mime).toBe('image/jpeg');
  expect((await sharp(out.bytes).metadata()).exif).toBeUndefined();
});
it('sniffUpload: a PDF is application/pdf, an SVG is refused', () => {
  expect(sniffUpload(new TextEncoder().encode('%PDF-1.7'))).toBe('application/pdf');
  expect(sniffUpload(new TextEncoder().encode('<svg/>'))).toBeUndefined();
});

// shared/http/rate-limit.test.ts
it('the second call over the limit is a 429 problem with Retry-After', async () => {
  const res = [await hit(), await hit()]; // route config { rateLimit: { max: 1, timeWindow: '1 minute' } }
  expect(res.map((r) => r.statusCode)).toEqual([200, 429]);
  expect(res[1]?.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });
  expect(Number(res[1]?.headers['retry-after'])).toBeGreaterThan(0);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/shared`
Expected: FAIL (no `quote_revisions` table, no `normaliseImage`).

- [ ] **Step 3: Implement** the schema (keep each context's block contiguous, headed `// ── crm (0005_crm_sales)` etc.), the hand-written migration with both triggers (`RAISE EXCEPTION 'quote revision % is sent and immutable'`, `'diary entries are append-only'`), the seeds, and the helpers above. `pnpm add --filter @openglazier/api sharp @fastify/rate-limit`. Register the rate-limit plugin in `buildApp` before any route.

- [ ] **Step 4: Run tests to verify they pass**

Run: the same command, then the gate. Expected: PASS; the contract and route-table tests still pass (no new routes).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): 0005_crm_sales schema with frozen revisions and append-only diary; JobQueue and PdfRenderer in AppDeps; sharp, sniffing, rate limit"
```

**Deviations (as built):**

- `unavailablePdf` throws `new ExternalServiceError('chromium', true, …)`: `retriable: true` is what makes it the contract's `503` (false would be `502`).
- `customers.type` is an enum `customer_type`, like `supplier_kind`. `job_items.qty` gets `CHECK > 0` too. The diary trigger is one `BEFORE UPDATE OR DELETE` trigger.
- Cross-context foreign keys are real Prisma relations, so `Design` gains `jobItems`/`lineItems` and `PriceBook` gains `lineItems` (one back-relation line each, outside the new blocks). Everything else is in three contiguous blocks: `// ── crm`, `// ── sales`, `// ── diary` (`ItemCategory` sits in the crm block, labelled catalog D20).
- The migration's base SQL comes from `prisma migrate diff --from-schema-datamodel <main's schema> --to-schema-datamodel prisma/schema.prisma --script`; the generated `tsv`, GIN index, CHECKs, triggers and seeds are appended by hand.
- `createRecordingJobQueue` (in `test-app.ts`) exposes `sent: { queue, data }[]`.
- The schema test seeds a draft revision and sends it first, so it also proves a draft can still be written.
- `registerRateLimit` keeps counters in process memory (one app process); marked as a shortcut.

---

### Task 3: `quoteOptionTotals` (pure) — lane B

**Files:**

- Create: `packages/pricing/src/quote-totals.ts`
- Modify: `packages/pricing/src/index.ts`
- Test: `packages/pricing/src/quote-totals.test.ts`

**Interfaces:**

- Consumes: `computeTax`, `TaxCode`, `marginBp`, `Money`.
- Produces: `export interface QuoteLineAmounts { readonly qty: number; readonly unitPrice: Money; readonly cost: Money; readonly taxCodes: readonly TaxCode[] }`, `export interface OptionTotals { readonly subtotal: Money; readonly taxes: readonly { readonly taxCodeId: string; readonly amount: Money }[]; readonly total: Money; readonly cost: Money; readonly marginBp: bigint; readonly warnings: readonly 'MARGIN_BELOW_MIN'[] }`, `export function quoteOptionTotals(lines: readonly QuoteLineAmounts[], minMarginBp: bigint): OptionTotals`. Line amount = `unitPrice.mulFrac(BigInt(qty), 1n)`; tax policy `per-invoice`; `taxes` in first-use order; an empty option is all zeros with no warning.

- [ ] **Step 1: Write the failing test**

```ts
const GST = { id: 'gst', name: 'GST', rateBp: 500n };
const PST = { id: 'pst', name: 'PST', rateBp: 700n };
it('GST 5% per invoice, half-up: $1,234.50 + 2 × $100.00 → $1,434.50 + $71.73 = $1,506.23', () => {
  const t = quoteOptionTotals([line(123450n, 1, [GST]), line(10000n, 2, [GST])], 0n);
  expect([t.subtotal.cents, t.taxes.map((x) => x.amount.cents), t.total.cents]).toEqual([
    143450n,
    [7173n],
    150623n,
  ]);
});
it('GST + PST on one line, one exempt line', () => {
  const t = quoteOptionTotals(
    [line(123450n, 1, [GST, PST]), line(10000n, 2, [GST]), line(5000n, 1, [])],
    0n,
  );
  expect(t.taxes.map((x) => [x.taxCodeId, x.amount.cents])).toEqual([
    ['gst', 7173n],
    ['pst', 8642n],
  ]);
  expect(t.total.cents).toBe(148450n + 7173n + 8642n);
});
it('MARGIN_BELOW_MIN below the threshold', () => {
  const t = quoteOptionTotals([{ ...line(143450n, 1, [GST]), cost: Money.cents(100000n) }], 3500n);
  expect([t.marginBp, t.warnings]).toEqual([
    marginBp(Money.cents(100000n), Money.cents(143450n)),
    ['MARGIN_BELOW_MIN'],
  ]);
});
it('property: total = subtotal + Σ taxes, and subtotal = Σ qty × unit price', () => {
  /* fast-check */
});
```

- [ ] **Step 2: Run test to verify it fails** — `pnpm exec vitest run packages/pricing/src/quote-totals.test.ts` → FAIL (no module).
- [ ] **Step 3: Implement `quoteOptionTotals`** in `quote-totals.ts`.
- [ ] **Step 4: Run test to verify it passes** — same command → PASS; `packages/pricing` coverage stays ≥ 90%.
- [ ] **Step 5: Commit** — `git add packages/pricing && git commit -m "feat(pricing): quoteOptionTotals over computeTax, per-invoice, margin warning"`

**Deviations (as built):**

- `QuoteLineAmounts.cost` is per unit, like `unitPrice`; the option cost is Σ qty × cost.

---

### Task 4: `packages/documents`: escaping, layout and the quote template — lane B

**Files:**

- Create: `packages/documents/{package.json,tsconfig.json,tsconfig.build.json}`, `src/{escape,layout,quote,index}.ts`
- Modify: `.dependency-cruiser.cjs` (integrator-owned, one line: `onlyImports('documents', ['core', 'pricing', 'render', 'contracts'])`), `apps/api/package.json` (`"@openglazier/documents": "workspace:*"`)
- Test: `src/quote.test.ts`, `src/escape.test.ts`

**Interfaces:**

- Consumes: `QuoteSnapshot` (contracts), `Money.fromJSON(...).format()`, `formatCut(ticks, 16, units)`, `uqr` `renderSVG(text)`.
- Produces:
  - `export const esc: (s: string) => string;` — escapes `& < > " '`.
  - `export interface Branding { readonly name: string | null; readonly address: string | null; readonly phone: string | null; readonly email: string | null; readonly gstNumber: string | null; readonly logoDataUrl: string | null }`
  - `export function layout(branding: Branding, title: string, body: string): string;` — a full HTML document with inline print CSS (`@page { size: Letter; margin: 0.6in }`), no `<script>`, no external URL.
  - `export function quoteHtml(q: QuoteSnapshot, b: Branding, opts: { readonly portalUrl: string | null; readonly draft: boolean }): string;` — header (logo, company, GST number), quote number `Q-000001-R2`, dates, customer and site, cover note, one section per option (itemised table or a summary row per option, per `presentation.mode`; cut sizes `formatCut` when `showDimensions`), subtotal, one row per tax code, total, terms when `showTerms`, and when `portalUrl` is set a QR code SVG plus the link text "View and accept online". `draft` adds a diagonal "DRAFT — not sent" watermark.
  - Pure: no Node core modules (`no-phantom-deps`). `pnpm add --filter @openglazier/documents uqr`.

- [ ] **Step 1: Write the failing tests**

```ts
it('escapes the customer name and notes (Review Focus 4)', () => {
  const html = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, { portalUrl: null, draft: false });
  expect(html).toContain('Smith &amp; Sons &lt;Ltd&gt;');
  expect(html).not.toContain('<Ltd>');
  expect(html).toContain('O&#39;Brien 🪟'); // coverNote in the fixture
});
it('shows the total and GST once each, and the GST number', () => {
  const html = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, { portalUrl: null, draft: false });
  expect(html.match(/\$1,506\.23/g)).toHaveLength(1);
  expect(html).toContain('GST 5%');
  expect(html).toContain('GST/HST no. 123456789 RT0001');
});
it('has no script, no external URL, and a QR only with a portal link', () => {
  const plain = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, { portalUrl: null, draft: false });
  const linked = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, {
    portalUrl: 'https://glass.example.com/p/abc',
    draft: false,
  });
  expect(plain).not.toMatch(/<script|src="http/i);
  expect([plain.includes('<svg'), linked.includes('<svg')]).toEqual([false, true]);
});
it('summary mode hides line rows; showDimensions prints cut sizes rounded down', () => {
  /* 24 1/16" for 195_580 ticks */
});
it('draft adds the watermark', () => {
  /* … */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm exec vitest run packages/documents` → FAIL.
- [ ] **Step 3: Implement** `esc`, `layout`, `quoteHtml` as template literals; every interpolated string goes through `esc`, Money through `.format()`.
- [ ] **Step 4: Run tests to verify they pass** — same command → PASS; `pnpm -w depcheck` passes with the new rule.
- [ ] **Step 5: Commit** — `git add packages/documents apps/api/package.json .dependency-cruiser.cjs && git commit -m "feat(documents): pure HTML quote template with escaping, QR link and print CSS"`

**Deviations (as built):**

- `Branding` gains `timezone` (the instance setting): issue and expiry dates print in it, not in UTC.
- `layout` embeds the logo only when it is a `data:image/png|jpeg;base64,…` URL; anything else is dropped.
- `BRANDING` (SYNTHETIC) lives in `packages/documents/src/fixtures.test-support.ts`, which re-exports `SYNTHETIC_SNAPSHOT`; tests import both by relative path (no package export for test fixtures).
- `.dependency-cruiser.cjs` also adds `documents` to `PURE_PACKAGES` (no Node core modules), next to the `onlyImports` line.

---

### Task 5: Chromium `PdfRenderer` page pool, `/readyz pdf`, shutdown — lane B

**Files:**

- Create: `apps/api/src/shared/pdf/chromium.ts`, `shared/pdf/pdf-text.test-support.ts`
- Modify: `config.ts` (`CHROMIUM_PATH`, `PDF_PAGES`), `main.ts`, `health.routes.ts`, `shutdown.ts`, `app.ts` (pass `pdf` to health routes), `apps/api/package.json` (`puppeteer-core`; script `test:pdf`), `apps/api/tsconfig.build.json` (exclude `src/**/*.test-support.ts`), `infra/compose/e2e-real.yml`, `.github/workflows/ci.yml` (integrator-owned)
- Test: `shared/pdf/chromium.test.ts`, `shared/pdf/quote-pdf.test.ts`, `health.test.ts`, `shutdown.test.ts`, `config.test.ts`

**Interfaces:**

- Consumes: `PdfRenderer` (Task 2), `quoteHtml` + `SYNTHETIC_SNAPSHOT` (Task 4), `ExternalServiceError`.
- Produces:
  - `Config` gains `readonly chromiumPath: string | null; readonly pdfPages: 1 | 2` (`PDF_PAGES`, default 2; anything else is a `ConfigError`).
  - `export function createChromiumPdfRenderer(o: { executablePath: string; pages: number; restartAfter?: number /* 200 */; timeoutMs?: number /* 30_000 */; log: Pick<Logger, 'warn'> }): PdfRenderer & { pid(): number | undefined }`. The browser launches lazily on first use with `headless: true` and args `--no-sandbox --disable-gpu --disable-dev-shm-usage` (one-line comment: the sandbox needs user namespaces the container doesn't grant; JS is off and only our escaped HTML is loaded). Each page gets `setJavaScriptEnabled(false)` and request interception that aborts every URL not starting with `data:`. `render` waits for a free page (FIFO), `setContent(html, { waitUntil: 'load', timeout })`, `page.pdf({ format: 'Letter', printBackground: true, timeout })`. On `disconnected` or after `restartAfter` renders the browser is closed and relaunched on next use; a render that fails because the browser died is retried once on the new browser. A timeout becomes `ExternalServiceError('chromium', true)`. `ping()` renders `<p>ok</p>`.
  - `main.ts`: `pdf = config.chromiumPath ? createChromiumPdfRenderer({ executablePath: config.chromiumPath, pages: config.pdfPages, log }) : unavailablePdf`. `/readyz` `pdf: await check(() => pdf.ping())`, replacing the `pdf: 'ok'` shortcut. `Stoppable` gains `pdf?: { close(): Promise<void> }`, closed right after `cpu.destroy()`.
  - `pdf-text.test-support.ts`: `export async function pdfText(bytes: Uint8Array): Promise<string>` (pdfjs-dist `getDocument` → every page's `getTextContent` items joined with spaces).

**How the real Chromium tests run** (both files are `describe.skipIf(!process.env['CHROMIUM_PATH'])`, and they need no database):

- **Dev box** (Chromium's system libraries are missing): `pnpm --filter @openglazier/api test:pdf`, which is
  `docker run --rm --ipc=host --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$(cd ../.. && pwd)":/work -w /work mcr.microsoft.com/playwright:v1.66.1-noble sh -c 'CHROMIUM_PATH=$(ls /ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell | head -1) ./node_modules/.bin/vitest run apps/api/src/shared/pdf'`
  (the same image `e2e:docker` uses; pnpm's relative symlinks resolve under `/work`).
- **CI:** the `verify` job's Test step gets `env: { CHROMIUM_PATH: /usr/bin/google-chrome }` (ubuntu-latest ships Chrome), so these tests run in the normal gate.
- **e2e:real:** the `openglazier` service command becomes `sh -c 'export CHROMIUM_PATH=$(ls /ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell | head -1) && ./node_modules/.bin/prisma migrate deploy && exec node dist/main.js'`, so its `/readyz` healthcheck checks the real pool.
- **Everything else** (`pnpm -w test` on the dev box host, `buildDbTestApp`) uses `createFakePdfRenderer()`. A dev stack without `CHROMIUM_PATH` reports `pdf: error` in `/readyz` and answers PDF downloads with `503`; that is the honest state.
- `shortcut: puppeteer-core against the Playwright and Google Chrome builds; Phase 13 pins the image's chromium package and reruns test:pdf there.`

- [ ] **Step 1: Write the failing tests**

```ts
// shared/pdf/chromium.test.ts
const pdf = createChromiumPdfRenderer({
  executablePath: process.env['CHROMIUM_PATH']!,
  pages: 2,
  restartAfter: 3,
  log,
});
afterAll(() => pdf.close());
it('renders a PDF whose text is the HTML text', async () => {
  const out = await pdf.render('<h1>Hello 42</h1>');
  expect(new TextDecoder().decode(out.subarray(0, 5))).toBe('%PDF-');
  expect(await pdfText(out)).toContain('Hello 42');
});
it('JavaScript is off', async () => {
  const t = await pdfText(
    await pdf.render(
      `<p id="x">static</p><script>document.getElementById('x').textContent='ran'</script>`,
    ),
  );
  expect([t.includes('static'), t.includes('ran')]).toEqual([true, false]);
});
it('no network: an <img> to a local server is never fetched', async () => {
  const { url, hits } = await countingServer(); // node:http on 127.0.0.1:0
  await pdf.render(`<img src="${url}/x.png"><p>ok</p>`);
  expect(hits()).toBe(0);
});
it('3 concurrent renders on a 2-page pool all succeed', async () => {
  const out = await Promise.all([1, 2, 3].map((n) => pdf.render(`<p>${n}</p>`)));
  expect(await Promise.all(out.map(pdfText))).toEqual([
    expect.stringContaining('1'),
    expect.stringContaining('2'),
    expect.stringContaining('3'),
  ]);
});
it('restarts after restartAfter renders, and after a crash', async () => {
  const before = pdf.pid();
  for (let i = 0; i < 3; i++) await pdf.render('<p>r</p>');
  expect(pdf.pid()).not.toBe(before);
  process.kill(pdf.pid()!, 'SIGKILL');
  expect(await pdfText(await pdf.render('<p>after crash</p>'))).toContain('after crash');
});

// shared/pdf/quote-pdf.test.ts — roadmap exit: the quote PDF text has the customer name and total
it('quote PDF through the pool contains the customer name and the total', async () => {
  const text = await pdfText(
    await pdf.render(
      quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, {
        portalUrl: 'https://glass.example.com/p/x',
        draft: false,
      }),
    ),
  );
  expect(text).toContain('Smith & Sons <Ltd>');
  expect(text).toContain('$1,506.23');
});

// health.test.ts (always runs: fake + unavailable)
it('/readyz reports pdf error and 503 when the renderer cannot ping', async () => {
  const t = await buildDbTestApp(db, { pdf: unavailablePdf });
  const res = await t.app.inject({ url: '/readyz' });
  expect([res.statusCode, res.json()]).toEqual([503, { db: 'ok', storage: 'ok', pdf: 'error' }]);
});
// shutdown.test.ts: pdf.close() is called after cpu.destroy() and before prisma.$disconnect()
// config.test.ts: PDF_PAGES=3 is a ConfigError; unset CHROMIUM_PATH → chromiumPath null
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm exec vitest run apps/api/src/health.test.ts apps/api/src/shutdown.test.ts apps/api/src/config.test.ts` → FAIL; `pnpm --filter @openglazier/api test:pdf` → FAIL (no `chromium.ts`).
- [ ] **Step 3: Implement** the pool, config, wiring and the three env changes above. `pnpm add --filter @openglazier/api puppeteer-core`.
- [ ] **Step 4: Run tests to verify they pass** — the same two commands → PASS (`test:pdf`: 6 passed; host run: the two Chromium files skipped, reason "no CHROMIUM_PATH"). Then `pnpm e2e:real` → the existing phase-1 spec still passes with the real `/readyz`.
- [ ] **Step 5: Commit** — `git add apps/api infra/compose/e2e-real.yml .github/workflows/ci.yml && git commit -m "feat(api): headless-Chromium PdfRenderer page pool (JS off, no network, restart on crash), /readyz pdf"`

**Deviations (as built):**

- **The Chromium sandbox stays on.** Docker's default seccomp profile refuses the user namespace Chromium needs, so a container either relaxes seccomp or runs Chromium with `--no-sandbox`. On the dev box `--security-opt seccomp=unconfined` is enough (no `CAP_SYS_ADMIN`, AppArmor `docker-default` unchanged), so `test:pdf` and `e2e-real.yml` use it and the tests run sandboxed. `CHROMIUM_NO_SANDBOX=1` (`Config.chromiumNoSandbox`) is the explicit opt-out for a host that cannot relax seccomp; JS is off and only `data:` loads either way. CI's Google Chrome keeps its sandbox through Ubuntu's AppArmor profile for `/opt/google/chrome/chrome`. Phase 13 picks the image's option (a seccomp profile that allows `unshare(CLONE_NEWUSER)` is the narrowest).
- Chromium launches with `pipe: true` (no DevTools port on localhost) and with puppeteer's own SIGINT/SIGTERM/SIGHUP handlers off, so our stop hook owns the order.
- A restart after `restartAfter` renders happens lazily on the next render, so `pid()` always names the live browser; a render that hits a dead browser retries once on a fresh one.
- Every pool error is `ExternalServiceError('chromium', true, …)` (503), including a render after `close()`, matching lane 0's `unavailablePdf`.
- `chromium.test.ts` also checks that a stylesheet, an iframe and a `file://` iframe load nothing, that `close()` refuses further renders, a 1 ms timeout, and a missing executable (that one always runs).

---

### Task 6: CRM customers, contacts, sites — lane A

**Files:**

- Create: `apps/api/src/modules/crm/{routes,service,index}.ts`
- Modify: `app.ts`, `contract.test.ts`, `modules/catalog/service.ts` (re-export the moved `dbConflicts`)
- Create: `shared/db/conflicts.ts`
- Test: `modules/crm/crm.test.ts`

**Interfaces:**

- Consumes: `resource()`-style optimistic update (copy the pattern of `catalog/service.ts`; `dbConflicts` is exported there — import it from `../catalog/service.js` is a cross-context import, so move `dbConflicts` to `shared/db/conflicts.ts` and re-export it from catalog), `CustomerInputSchema`, `ContactInputSchema`, `SiteInputSchema`, `updateOf`.
- Produces: `createCrmService(prisma): CrmService` with `customers.{list(q?), get(id): CustomerDetail, create, update(id, version, input), remove}`, `contacts.{create(customerId, input), update, remove}`, `sites.{create(customerId, input), update, remove}`; `crmRoutes(app, { crm })` with the crm.md routes. Search: `name ILIKE %q% OR email ILIKE %q% OR phone_e164 LIKE %digits%`, max 50, by name.

- [ ] **Step 1: Write the failing tests**

```ts
it('creates a customer, finds it by part of its name or phone digits', async () => {
  await post('/api/customers', {
    name: 'Smith & Sons',
    type: 'builder',
    phone: '+14035550100',
    priceLevelBp: '-1000',
  });
  expect((await get('/api/customers?q=smith')).map((c) => c.name)).toEqual(['Smith & Sons']);
  expect((await get('/api/customers?q=5550100')).length).toBe(1);
});
it('a stale PUT is 409 and changes nothing', async () => {
  /* version 0 twice */
});
it('a customer with a job cannot be deleted (409), one without can (204)', async () => {
  /* seed a job row */
});
it('GET /customers/:id returns its contacts and sites', async () => {
  /* … */
});
```

- [ ] **Step 2: Run test to verify it fails** — `pnpm exec vitest run apps/api/src/modules/crm` → FAIL (404 routes).
- [ ] **Step 3: Implement** the service and routes; add the crm describe to `contract.test.ts` (every crm route above except leads/enquiries, which Task 7 adds).
- [ ] **Step 4: Run tests to verify they pass** — same command + `pnpm exec vitest run apps/api/src/contract.test.ts apps/api/src/shared/http/route-table.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(crm): customers, contacts and sites with search and optimistic locking"`

**Deviations (as built):**

- Customer search is Prisma `contains` (case-insensitive) on name and email, plus the digits of `q` on `phone_e164`, rather than raw `ILIKE`.
- `DELETE /customers/:id` deletes the customer's sites first in the same transaction (sites restrict the FK), so a customer with sites but no job deletes; a job on the customer or one of its sites still makes it `409`.
- A contact or site for a missing customer is `404` (checked first), not the FK's `409`.

---

### Task 7: Leads, lead conversion and the public enquiry form — lane A

**Files:**

- Create: `modules/crm/{leads.routes,leads.service,turnstile}.ts`
- Modify: `modules/crm/index.ts`, `config.ts` (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, both optional, both or neither), `shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += `GET /api/enquiries/config`, `POST /api/enquiries`), `app.ts`, `contract.test.ts`
- Test: `modules/crm/leads.test.ts`

**Interfaces:**

- Consumes: `createJob` from `modules/sales/index.ts` (Task 9; until it lands, Task 7's convert test is `it.todo` and Task 9 turns it on — or run Task 9 first if lane C is ahead), `addEntry` (Task 2), `normaliseImage`, `sniffUpload`, `ObjectStorage.put`, `registerRateLimit`.
- Produces:
  - `verifyTurnstile(secret: string, token: string, ip: string, fetchFn = fetch): Promise<boolean>` — POST to `https://challenges.cloudflare.com/turnstile/v0/siteverify`, `AbortSignal.timeout(10_000)`; a network error is `false`.
  - `POST /api/enquiries` (rate limit 5 per hour per IP): parts are read with `@fastify/multipart` (already a dependency) under `UPLOAD_MAX_BYTES` per file and `ENQUIRY_MAX_PHOTOS` files; a filled `website` honeypot answers `201` and stores nothing; with Turnstile configured, a failed check is `400` on path `turnstile`; each photo must sniff as an image and is stored through `normaliseImage`. The lead's `payload.photos` holds storage keys.
  - `leads.convert(id, { version, customerId?, jobTitle }, actor)`: one transaction — creates the customer from the lead fields when `customerId` is absent (and a site when `address` is set), calls `createJob(tx, …)`, adds a `photo` diary entry with the lead's photos (body "Enquiry photos"), marks the lead `converted` with `customerId`/`jobId`. Converting twice is `409 CONFLICT`.

- [ ] **Step 1: Write the failing tests**

```ts
it('a web enquiry with 2 photos creates one web_form lead; photos keep no GPS', async () => {
  const res = await enquiry({ name: 'Jo', email: 'jo@example.com', jobType: 'Shower' }, [
    GPS_JPEG,
    GPS_JPEG,
  ]);
  expect(res.statusCode).toBe(201);
  const [lead] = await get('/api/leads');
  expect([lead.source, lead.photos.length]).toEqual(['web_form', 2]);
  const bytes = await fetchSigned(lead.photos[0].url);
  expect((await sharp(bytes).metadata()).exif).toBeUndefined();
});
it('the honeypot answers 201 and stores nothing', async () => {
  /* website: 'x' → leads = [] */
});
it('an SVG "photo" is 400, a 6th photo is 400', async () => {
  /* … */
});
it('the 6th enquiry in an hour from one IP is 429 TOO_MANY_ATTEMPTS', async () => {
  /* … */
});
it('Turnstile configured: a failed siteverify is 400 on turnstile', async () => {
  const t = await buildDbTestApp(db, {
    env: { TURNSTILE_SITE_KEY: 's', TURNSTILE_SECRET_KEY: 'k' },
  });
  vi.stubGlobal('fetch', async () => Response.json({ success: false }));
  /* POST → 400, errors[0].path === 'turnstile' */
});
it('convert makes customer + site + job + a photo diary entry, once', async () => {
  const r = await post(`/api/leads/${lead.id}/convert`, {
    version: 0,
    jobTitle: 'Master ensuite shower',
  });
  expect(await db.prisma.job.findUniqueOrThrow({ where: { id: r.jobId } })).toMatchObject({
    number: 'J-000001',
  });
  expect(await diaryKinds(r.jobId)).toEqual(['photo']);
  expect(
    (await postRaw(`/api/leads/${lead.id}/convert`, { version: 1, jobTitle: 'x' })).statusCode,
  ).toBe(409);
});
```

- [ ] **Step 2: Run test to verify it fails** — `pnpm exec vitest run apps/api/src/modules/crm/leads.test.ts` → FAIL.
- [ ] **Step 3: Implement** as above; extend the crm describe in `contract.test.ts` with the lead and enquiry routes.
- [ ] **Step 4: Run tests to verify they pass** — same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(crm): leads, conversion to customer + job, public enquiry form with photos, rate limit and optional Turnstile"`

**Deviations (as built):**

- `leads.payload.photos` holds `{ key, mime, bytes }` (not bare keys), so conversion writes the diary attachments without a storage `head` per photo.
- Lane C's Task 9 landed first, so `leads.service.ts` imports `createJob` from `modules/sales/index.ts` and the convert test runs over HTTP. The new job also gets sales' `system` entry "Job J-000001 created" beside the `photo` entry.
- Convert checks `version` and `status` before the transaction (a fast `409`). The final `updateMany` on `{ id, version, status: 'new' }` is the race guard: a second concurrent convert waits on the row lock, matches 0 rows and rolls back.
- Multipart allows `ENQUIRY_MAX_PHOTOS + 1` files, so a 6th photo is our `400` on `photo`. Every photo is sniffed before any is stored. Empty form fields count as absent (a blank email is `null`). The honeypot is checked before validation.
- `Config.turnstile` is `{ siteKey, secretKey } | null`; one key without the other is a `ConfigError`. `GET /enquiries/config` lists a fixed set of job types.

---

### Task 8: Diary: timeline, pinned notes, files, search — lane A

**Files:**

- Create: `modules/diary/routes.ts`
- Modify: `modules/diary/{service,index}.ts`, `shared/storage/files.routes.ts` (add `content-security-policy: sandbox`, spec §6 item 8), `app.ts`, `contract.test.ts`
- Test: `modules/diary/diary.test.ts`

**Interfaces:**

- Consumes: `addEntry`, `sniffUpload`, `normaliseImage`, `ObjectStorage`, `NoteInputSchema`, `PinSchema`, `DiarySearchQuerySchema`.
- Produces: `createDiaryService(prisma, storage): DiaryService` with `list(jobId, kind?)`, `addNote(jobId, input, actorId)`, `addFile(jobId, { bytes, body, tags, attachmentTags }, actorId)` (image → `photo` entry through `normaliseImage`, PDF → `file` entry), `pin(id, pinned)`, `search({ q, kind, jobId })` (`tsv @@ websearch_to_tsquery('english', q)`, `ts_rank` then newest, 50 max; no `q` → newest 50); attachment `url` = `storage.signedUrl(key, 3600)`. `diaryRoutes(app, { diary })`.

- [ ] **Step 1: Write the failing tests**

```ts
it('pinned entries come first, then newest first', async () => {
  await note('old');
  await note('pinned', { pinned: true });
  await note('new');
  expect((await get(`/api/jobs/${job}/diary`)).map((e) => e.body)).toEqual([
    'pinned',
    'new',
    'old',
  ]);
});
it('unpinning keeps the entry; there is no edit or delete route', async () => {
  /* PUT pin false; DELETE → 404 route */
});
it('search finds a note across jobs by word stem and filters by kind', async () => {
  await note('Tempered glass arrived', {}, jobA);
  await note('Measure booked', {}, jobB);
  expect((await get('/api/diary/search?q=temper')).map((e) => e.jobId)).toEqual([jobA]);
  expect(await get('/api/diary/search?q=temper&kind=system')).toEqual([]);
});
it('an uploaded photo is a photo entry with a signed URL and no EXIF; a PDF is a file entry', async () => {
  /* … */
});
it('a search query of punctuation only ("&&&") is an empty list, not a 500', async () => {
  /* … */
});
it('signed files carry Content-Security-Policy: sandbox', async () => {
  /* … */
});
```

- [ ] **Step 2: Run test to verify it fails** — `pnpm exec vitest run apps/api/src/modules/diary` → FAIL.
- [ ] **Step 3: Implement**; add the diary describe to `contract.test.ts`.
- [ ] **Step 4: Run tests to verify they pass** — same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(diary): append-only job timeline, pinned notes, photo/file uploads, full-text search"`

**Deviations (as built):**

- The `content-security-policy` on `/api/files/:key` is lane C's version (`default-src 'none'; sandbox`, not on PDFs, which Chrome refuses to show sandboxed); the diary test checks it on an image.
- Search without `q` is newest first with the `kind` and `jobId` filters; with `q` it ranks by `ts_rank`, then newest. File uploads take at most 20 tags of each kind.

---

### Task 9: Jobs, job items and item categories (D20) — lane C

**Files:**

- Create: `modules/sales/application/jobs.ts`, `modules/sales/interface/routes.ts` (jobs part), `modules/sales/index.ts`
- Modify: `modules/catalog/{routes,service}.ts` (item categories CRUD + image), `app.ts`, `contract.test.ts`
- Test: `modules/sales/jobs.test.ts`, `modules/catalog/crud.test.ts` (item categories)

**Interfaces:**

- Consumes: `next(tx, 'JOB')`, `addEntry`, `sniffImage`, `JobInputSchema`, `JobItemInputSchema`, `ItemCategoryInputSchema`.
- Produces:
  - `export async function createJob(tx: Tx, j: JobInput & { actorId: string | null }): Promise<{ id: string; number: string }>` (exported from `sales/index.ts`; adds a `system` diary entry "Job J-000001 created").
  - `createJobService(prisma)` with `list({ q, customerId })`, `get(id): JobDetail`, `create(input, actorId)`, `update(id, version, input)`, `addItem(jobId, input)`, `updateItem(id, version, input)`, `removeItem(id)` (`409` when a line uses it). An item's `fields` are checked against its category's `fields` (`length` → int ticks, `number` → number, `text` → string, unknown key → `400` on `fields.<key>`). `designId` must exist (`404`); `designHash` in the DTO is that design's current `resultHash`.
  - Catalog: `catalog.itemCategories: Resource<ItemCategoryInput, ItemCategory>` on `/api/catalog/item-categories`, plus `PUT /api/catalog/item-categories/:id/image` (multipart, PNG/JPEG via `sniffImage`, 2 MiB), `imageUrl` signed for 7 days like the logo.

- [ ] **Step 1: Write the failing tests**

```ts
it('jobs are numbered J-000001, J-000002 and list newest first with the customer name', async () => {
  /* … */
});
it('a framed-shower item takes width/height as ticks and rejects an unknown field', async () => {
  const cat = (await get('/api/catalog/item-categories')).find((c) => c.name === 'Framed shower');
  expect(
    (
      await postRaw(`/api/jobs/${job}/items`, {
        description: 'Framed',
        categoryId: cat.id,
        fields: { width: 487680, height: 609600 },
      })
    ).statusCode,
  ).toBe(201);
  expect(
    (
      await postRaw(`/api/jobs/${job}/items`, {
        description: 'x',
        categoryId: cat.id,
        fields: { colour: 'red' },
      })
    ).json().errors[0].path,
  ).toBe('fields.colour');
});
it('an item with a design shows that design’s current resultHash', async () => {
  /* … */
});
it('a site from another customer is 400 on siteId', async () => {
  /* … */
});
```

- [ ] **Step 2: Run test to verify it fails** — `pnpm exec vitest run apps/api/src/modules/sales/jobs.test.ts apps/api/src/modules/catalog/crud.test.ts` → FAIL.
- [ ] **Step 3: Implement**; contract describes for jobs and item categories.
- [ ] **Step 4: Run tests to verify they pass** — same command + contract + route-table tests → PASS. Turn on Task 7's convert test if it was `it.todo`.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(sales): jobs and job items; item categories without a designer (D20)"`

**Deviations (as built):**

- `createJob` checks the customer (`404`) and the site (`400 siteId`) itself, so lead conversion gets the same checks. `createJobService(prisma, quoteSummaries)` takes the quote list that fills `JobDetail.quotes`.
- `GET /jobs` orders by `number` desc (gapless and zero-padded, so creation order); `q` matches the title, number or customer name. A `length` field must be a positive safe integer.
- `createCatalogService(prisma, storage)`; `catalogRoutes` registers multipart (2 MiB) for the image upload.
- `GET /api/files/:key` now sends `content-security-policy: default-src 'none'; sandbox` (not on PDFs: Chrome refuses to show a sandboxed PDF).

---

### Task 10: Quote drafts: options, lines, design pricing, totals, quoting settings, flags — lane C

**Files:**

- Create: `modules/sales/domain/quote.ts`, `modules/sales/infrastructure/quote.repo.ts`, `modules/sales/application/quotes.ts`, `modules/catalog/index.ts`
- Modify: `modules/sales/interface/routes.ts`, `modules/sales/index.ts`, `app.ts`, `contract.test.ts`
- Test: `modules/sales/domain/quote.test.ts`, `modules/sales/quotes.test.ts`

**Interfaces:**

- Consumes: `quoteOptionTotals` (Task 3), `toPricingInput` (phase-03 Task 12), `compareVendors`, `priceDesign`, `next(tx, 'QUOTE')`, `QUOTE_FLOW`, `transition`, `DesignService.get` (`design/index.ts`), contracts from Task 1.
- Produces:
  - `catalog/index.ts`: `export function activePriceBooks(prisma: PrismaClient): Promise<PriceBook[]>` and `export function priceBookVersion(prisma, id): Promise<number>` (pricing `PriceBook` with `Money` lines and `minBillable`).
  - `domain/quote.ts`: `RevisionLockedError` (`ConflictError`, code `REVISION_LOCKED`), `QuoteEmptyError` (`DomainError('QUOTE_EMPTY')`), `DesignHasErrorsError` (`DomainError('DESIGN_HAS_ERRORS')`), `QuoteExpiredError` (409, code `QUOTE_EXPIRED`), `staleQuote(id)` (`ConflictError` "This quote was changed on another device. Reload it to see the latest."), `assertDraft(rev: { sentAt: Date | null }): void`, `QUOTING_DEFAULTS: QuotingSettings` (values below), `quoteFlags(q: { status; sentAt; draftSince }, s: QuotingSettings, now: Date): QuoteFlag[]` (overdue-for-sending: `DRAFT` and `draftSince + overdueForSendingDays` < now; follow-up-due: `SENT`/`VIEWED` and `sentAt + followUpDays` < now).
  - `application/quotes.ts` `createQuoteService(deps: { prisma; designs: DesignService; jobs: JobQueue; storage; pdf; clock })` with `create(jobId, actorId)` (quote + revision 1 + option "Option A", `validDays` and terms from settings / `company_profile.default_terms`), `get(id): Quote`, `list({ status, flag })`, `settings()`, `updateSettings(s, actor)`, `updateHeader(id, body)`, `addOption`, `renameOption`, `removeOption` (last option → `422 QUOTE_EMPTY`), `addLine(optionId, { version, line })`, `updateLine`, `removeLine`. Every write: `UPDATE quotes SET version = version + 1 WHERE id = ? AND version = ?` first (count 0 → `staleQuote` or 404), then `assertDraft(current revision)`.
  - Item lines: from the job item (`description`, `qty` default). With a design: load it; any `error` diagnostic → still added, `warnings` gets `DESIGN_HAS_ERRORS` (send refuses later); price = `compareVendors(toPricingInput(result), await activePriceBooks(prisma), opts)[0]` where `opts = { strategy: { kind: 'cost-plus', markupBp }, minMarginBp, labourRatePerHour, customerLevelBp: customer.priceLevelBp }`; stored: `unitPrice = sell`, `cost`, `designId`, `designResultHash`, `design_summary.panels` (width/height ticks and glass key per panel), `priceBookId`, `priceBookVersion`, `warnings` (pricing warning codes). No active book → `422 NO_PRICE_BOOK`. Without a design, `unitPrice` is required (`400` on `line.unitPrice`). Tax codes default to `settings.defaultTaxCodes` resolved to ids; inactive or unknown ids → `400`.
  - The `Line` view sets `stale` to `design-changed` when the design's current `resultHash` ≠ the pinned hash, else `price-book-changed` when the pinned book is no longer `active`, else `null`. Totals per option come from `quoteOptionTotals` with `settings.minMarginBp`.
  - Quoting settings live in `instance_settings.quoting`, read as `{ ...QUOTING_DEFAULTS, ...stored }` with `QUOTING_DEFAULTS = { markupBp: '5000', minMarginBp: '2500', labourRatePerHour: { cents: '8500' }, validDays: 30, followUpDays: 3, overdueForSendingDays: 2, defaultTaxCodes: ['GST'] }` (SYNTHETIC, `TODO(real-data)`: the owner's markup and labour rate).

- [ ] **Step 1: Write the failing tests**

```ts
// domain/quote.test.ts
it('follow-up-due 3 days after sending, not before', () => {
  const s = { ...QUOTING_DEFAULTS, followUpDays: 3 };
  const q = { status: 'SENT', sentAt: new Date('2026-12-01T00:00:00Z'), draftSince: null } as const;
  expect(quoteFlags(q, s, new Date('2026-12-03T23:59:00Z'))).toEqual([]);
  expect(quoteFlags(q, s, new Date('2026-12-04T00:00:01Z'))).toEqual(['follow-up-due']);
});
it('overdue-for-sending after 2 days in DRAFT', () => {
  /* … */
});
it('assertDraft throws REVISION_LOCKED on a sent revision', () => {
  /* … */
});
it('the contract’s QUOTE_STATUSES equal the domain’s', () => {
  expect(CONTRACT_QUOTE_STATUSES).toEqual(QUOTE_STATUSES);
});

// quotes.test.ts
it('new quote: Q-000001, DRAFT, one empty option, GST default, validDays 30', async () => {
  /* … */
});
it('manual lines total with GST half-up: $1,234.50 + 2 × $100.00 → $1,506.23', async () => {
  await line({ kind: 'manual', description: 'Mirror', qty: 1, unitPrice: { cents: '123450' } });
  const q = await line({
    kind: 'manual',
    description: 'Install',
    qty: 2,
    unitPrice: { cents: '10000' },
  });
  expect(q.revision.options[0].totals).toMatchObject({
    subtotal: { cents: '143450' },
    total: { cents: '150623' },
  });
});
it('a design line pins the hash, price and book; a later design edit or book commit only marks it stale (Review Focus 5)', async () => {
  const q = await line({ kind: 'item', jobItemId: designItem });
  const l = q.revision.options[0].lines[0];
  expect(l.design).toMatchObject({ designId, resultHash: design.resultHash, priceBookVersion: 1 });
  await editDesign(designId); // PUT /api/designs/:id with a new width
  const again = await get(`/api/quotes/${q.id}`);
  expect(again.revision.options[0].lines[0]).toMatchObject({
    unitPrice: l.unitPrice,
    stale: 'design-changed',
  });
});
it('a builder at −10% gets 90% of the list sell on a design line', async () => {
  /* priceLevelBp '-1000' */
});
it('a stale version is 409 CONFLICT and the line is not added', async () => {
  /* … */
});
it('removing the only option is 422 QUOTE_EMPTY', async () => {
  /* … */
});
it('MARGIN_BELOW_MIN shows when cost leaves less than minMarginBp', async () => {
  /* manual line with cost */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm exec vitest run apps/api/src/modules/sales` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the draft routes and `/api/settings/quoting`.
- [ ] **Step 4: Run tests to verify they pass** — same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(sales): quote drafts with options, item/manual lines, pinned design pricing, GST totals, margin warning, flags"`

**Deviations (as built):**

- No `catalog/index.ts`: sales takes `activeBooks` (the existing `CatalogService.activeBooks()`, whose books carry `version`).
- A design line is priced with `compareVendors(toPricingInput(result, mergeBooks(books)), books, opts)[0]` (`toPricingInput` needs a book for lin-ft hardware). `shortcut:` one supplier's book prices the whole design.
- Line `warnings` are de-duplicated codes (`MISSING_PRICE`, `MARGIN_BELOW_MIN`, `DESIGN_HAS_ERRORS`). An item line must be an item of the quote's job (`400 line.jobItemId`).
- `quoteEmpty()`, `designHasErrors()`, `noPriceBook()` are factories returning `DomainError`; `ConflictError` gains the codes `REVISION_LOCKED` and `QUOTE_EXPIRED`.
- The quoting settings price designs too: `DesignDeps.priceOptions` is async and reads `instance_settings.quoting`, replacing the `PRICE_OPTIONS` shortcut in `app.ts`. `PUT /settings/quoting` audits `settings.quoting.update`.
- `QUOTE_STATUSES` lives only in contracts; `quote-status.ts` re-exports it, so the equality test is gone.
- `stale` is computed only on a draft revision; a sent revision shows the totals frozen at send.

---

### Task 11: Send, revise, duplicate, lose, cancel, links, PDF, expiry — lane C

**Files:**

- Create: `modules/sales/domain/snapshot.ts`
- Modify: `modules/sales/application/quotes.ts`, `interface/routes.ts`, `main.ts` (workers), `contract.test.ts`
- Test: `modules/sales/domain/snapshot.test.ts`, `modules/sales/send.test.ts`

**Interfaces:**

- Consumes: `quoteHtml`, `Branding` (Task 4), `PdfRenderer` (Task 2/5), `addEntry`, `audit`, `JobQueue`, `transition(QUOTE_FLOW, …)`.
- Produces:
  - `export function buildSnapshot(x: { number; revNo; issuedAt: Date; expiresAt: Date; units: UnitSystem; customer; site; jobTitle; coverNote; terms; presentation; options: readonly { id; label; lines: readonly { description; qty; unitPrice: Money; dimensions }[]; totals: OptionTotals }[]; taxCodes: ReadonlyMap<string, { code: string; name: string; rateBp: bigint }> }): QuoteSnapshot` — pure; the output parses with the strict `QuoteSnapshotSchema`.
  - `send(id, { version }, actor, origin)`: one transaction — version guard; `transition(status, 'send')`; refuse `QUOTE_EMPTY` (no option has a line) and `DESIGN_HAS_ERRORS`; set revision `sent_at`, `snapshot`, `totals` (internal: incl. cost and margin) and `price_book_versions` (distinct `{ priceBookId, version }` of its lines); quote `status SENT`, `sent_at`, `expires_at = now + validDays`; mint a portal token; `system` diary entry "Quote Q-000001-R1 sent"; `audit(tx, { action: 'quote.send', entity: 'Quote', entityId, diff: { revNo, total } })`. Returns `{ quote, portalUrl }`.
  - `portalUrl(base: string, token: string) = \`${base}/p/${token}\``where`base`=`instance_settings.public_base_url` or else the request origin (`https?://<Host>`from`clientOf`).
  - `mintToken(tx, quoteId, now): Promise<{ token: string; expiresAt: Date }>` — `randomBytes(32).toString('base64url')`, stores `sha256` hex, `expires_at = now + 90 days`. `POST /links` mints one; `POST /links/revoke` sets `revoked_at` on every live token of the quote.
  - `revise(id, { version }, actor)`: `transition(status, 'revise')` → `DRAFT`; copy the current revision's header, options and lines into `rev_no + 1` (lines keep their pinned design and price); audit `quote.revise`; diary "Revision R2 started".
  - `duplicate(id, actor)`: a new quote (new number, same job) whose revision 1 copies the current revision; `201`.
  - `lose(id, { version, reason })` / `cancel(id, { version })`: transition, `lost_reason`, diary, audit `quote.lose` / `quote.cancel`.
  - `revision(id, revNo)`: the stored snapshot (`404` for an unsent revision).
  - `pdf(id, revNo?, origin)`: a sent revision renders its snapshot with a freshly minted token's link; a draft renders `buildSnapshot` of the current draft with `draft: true` and no link. Branding is read now from `company_profile` (logo as a `data:` URL from storage). Response `application/pdf`, `content-disposition: inline; filename="Q-000001-R1.pdf"`, `cache-control: private, no-store`.
  - Worker `sales.expire-quotes` (cron `0 * * * *`): every `SENT`/`VIEWED` quote past `expires_at` → `transition(…, 'expire')`, diary "Quote expired". Idempotent. Worker `email.send` (concurrency 2): logs `{ template, quoteId }` at info. `shortcut: log-only email handler, MailTransport arrives in Phase 9 (A5)`.

- [ ] **Step 1: Write the failing tests**

```ts
// domain/snapshot.test.ts
it('has no cost or margin anywhere', () => {
  expect(JSON.stringify(buildSnapshot(DRAFT_INPUT))).not.toMatch(/cost|margin/i);
});
// send.test.ts
it('send freezes the snapshot and the price-book versions (roadmap exit)', async () => {
  const { quote, portalUrl } = await send(q);
  const rev = await db.prisma.quoteRevision.findFirstOrThrow({ where: { quoteId: q.id } });
  expect(rev.priceBookVersions).toEqual([{ priceBookId: book.id, version: 1 }]);
  expect(portalUrl).toMatch(/^http:\/\/localhost(:\d+)?\/p\/[A-Za-z0-9_-]{43}$/);
  expect(await db.prisma.portalToken.count()).toBe(1);
  expect((await db.prisma.portalToken.findFirstOrThrow()).tokenHash).not.toContain(
    portalUrl.split('/p/')[1],
  );
  expect(await auditActions(q.id)).toEqual(['quote.send']);
});
it('after send: a stale-tab line edit is 409 and the snapshot, revision view and PDF are unchanged (Review Focus 3)', async () => {
  const before = await get(`/api/quotes/${q.id}/revisions/1`);
  const res = await putRaw(`/api/quote-lines/${lineId}`, { version: q.version, qty: 5 });
  expect([res.statusCode, res.json().code]).toEqual([
    409,
    expect.stringMatching(/^(CONFLICT|REVISION_LOCKED)$/),
  ]);
  expect(await get(`/api/quotes/${q.id}/revisions/1`)).toEqual(before);
});
it('a fresh-version edit of a sent revision is 409 REVISION_LOCKED', async () => {
  /* … */
});
it('sending an empty quote is 422 QUOTE_EMPTY; a design with errors is 422 DESIGN_HAS_ERRORS', async () => {
  /* … */
});
it('revise → DRAFT R2 with the same lines; R1 snapshot still served', async () => {
  /* … */
});
it('duplicate gives Q-000002 with the same lines', async () => {
  /* … */
});
it('PDF (fake renderer): a sent quote has the customer, the total and a /p/ link; a draft says DRAFT', async () => {
  const body = (await getRaw(`/api/quotes/${q.id}/pdf`)).body;
  expect(body).toContain('Smith &amp; Sons');
  expect(body).toContain('$1,506.23');
  expect(body).toMatch(/\/p\/[A-Za-z0-9_-]{43}/);
});
it('PDF with the unavailable renderer is 503', async () => {
  /* … */
});
it('the expiry sweep moves an overdue SENT quote to EXPIRED once', async () => {
  /* run the handler twice */
});
it('revoke: every live token of the quote stops working', async () => {
  /* GET /api/portal/<t> → 404 after revoke; Task 12 adds the route, so assert revoked_at here */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm exec vitest run apps/api/src/modules/sales` → FAIL.
- [ ] **Step 3: Implement**; contract describe for send/revise/duplicate/lose/cancel/links/revisions/pdf.
- [ ] **Step 4: Run tests to verify they pass** — same command + contract + route-table tests → PASS.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(sales): send freezes an immutable snapshot, revisions, duplicate, lose/cancel, portal links, quote PDF, expiry sweep"`

**Deviations (as built):**

- Tokens, `portalUrl`, `baseUrl` and `companyBranding` live in `application/links.ts`: `portal.ts` uses `markLost` from `quotes.ts`, and the split avoids an import cycle.
- `quote_revisions.totals` is `{ [optionId]: OptionTotals }`; a sent revision's view reads it.
- Diary texts: `Quote Q-000001-R1 sent`, `Quote Q-000001: revision R2 started`, `Quote Q-000001 lost: <reason>`, `Quote Q-000001 cancelled`, `Quote Q-000001 expired`. `duplicate` writes no diary entry or audit row.
- A draft PDF is issued "now" (its dates are today and today + `validDays`).

---

### Task 12: Customer portal (view, accept, decline, question) and token-safe logs — lane C

**Files:**

- Create: `modules/sales/application/portal.ts`, `modules/sales/interface/portal.routes.ts`, `apps/api/src/shared/log.ts`
- Modify: `shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += the 5 portal routes), `main.ts` (logger from `createLogger`), `app.ts`, `contract.test.ts`
- Test: `modules/sales/portal.test.ts`, `shared/log.test.ts`

**Interfaces:**

- Consumes: `readCookie`, `SESSION_COOKIE`, `SessionStore.read`, `clientOf`, `JobQueue`, `addEntry`, `audit`, `buildSnapshot`, `quoteHtml`, `PdfRenderer`, `PortalAcceptSchema`, `PortalDeclineSchema`, `PortalQuestionSchema`.
- Produces:
  - `findToken(tx, raw: string, now): Promise<{ quoteId: string; tokenId: string } | null>` — a raw value that isn't 43 base64url characters, or whose hash is unknown, expired or revoked, is `null`; the route turns `null` into `new NotFoundError('Quote', 'link')` (same body every time). The `:token` param is a plain string (no zod pattern, which would make a malformed token a `400`).
  - `GET /api/portal/:token` (60 per minute per IP): `PortalQuote` for the latest **sent** revision. `canAccept` = status is `SENT`/`VIEWED` and `expires_at > now`. Unless the request carries a valid owner session (checked with `readCookie` + `sessions.read`), it sets the token's `last_viewed_at`, and on `SENT` applies `view` → `VIEWED`, `viewed_at`, and a `system` diary entry "Quote viewed online" (only on that first view).
  - `POST /api/portal/:token/accept` (10 per minute per IP), one transaction: `SELECT … FOR UPDATE` on the quote; `expires_at <= now` → `QuoteExpiredError`; `transition(status, 'accept')` (so `ACCEPTED`/`DRAFT`/`LOST` → `409 ILLEGAL_TRANSITION`); `optionId` must belong to the sent revision (`400` on `optionId`); insert the acceptance (`name`, `ip` and `userAgent` from the request, `accepted_at = now`, `notes`); status `ACCEPTED`; an `acceptance` diary entry "Accepted by Jo Smith — Option A, $1,506.23, from 203.0.113.7" (G5); `audit(tx, { action: 'quote.accept', actorId: null, ip, … })`; `jobs.send(tx, 'email.send', { template: 'quote.accepted', quoteId })`. Answers the new `PortalQuote`.
  - `decline`: `lose`, `lost_reason = 'Declined online: ' + reason`, diary, audit `quote.lose`, `email.send` `quote.declined`.
  - `question`: a pinned `note` entry tagged `customer-question` with the message (and name), `email.send` `quote.question`; status unchanged; allowed in any status.
  - `GET /api/portal/:token/pdf`: the sent snapshot, rendered with the request's own token as the link.
  - `shared/log.ts`: `export function createLogger(level: string, destination?: pino.DestinationStream): Logger` with the current redact paths plus `serializers.req` that masks `/api/portal/<anything>` (up to the next `/` or `?`) to `/api/portal/[token]`; `main.ts` uses it.

- [ ] **Step 1: Write the failing tests** (the accept tests use a **real** pg-boss: `new PgBoss(db.url)`, `createQueues`, `buildDbTestApp(db, { jobs: createJobQueue(boss) })`)

```ts
it('opening the link sets VIEWED once and adds one diary entry (roadmap exit)', async () => {
  await portal(token);
  await portal(token);
  expect([await status(q), await diaryBodies(job)]).toEqual([
    'VIEWED',
    expect.arrayContaining(['Quote viewed online']),
  ]);
  expect((await diaryBodies(job)).filter((b) => b === 'Quote viewed online')).toHaveLength(1);
});
it('the owner opening the link (with a session) leaves it SENT', async () => {
  /* … */
});
it('malformed, unknown, expired and revoked tokens give the identical 404 with no customer name', async () => {
  const bodies = await Promise.all(['x', unknown43, expiredToken, revokedToken].map(portalRaw));
  expect(new Set(bodies.map((r) => `${r.statusCode} ${r.json().code}`))).toEqual(
    new Set(['404 NOT_FOUND']),
  );
  expect(bodies.some((r) => r.body.includes('Smith'))).toBe(false);
});
it('the portal response has no cost or margin', async () => {
  expect(JSON.stringify(await portal(token))).not.toMatch(/cost|margin/i);
});
it('accept: ACCEPTED, acceptance with name/IP/UA, diary entry, audit and exactly one email job, in one transaction (roadmap exit)', async () => {
  await accept(
    token,
    { optionId, name: 'Jo Smith' },
    { 'x-forwarded-for': '203.0.113.7', 'user-agent': 'UA/1' },
  );
  expect(await status(q)).toBe('ACCEPTED');
  expect(await db.prisma.acceptance.findFirstOrThrow()).toMatchObject({
    name: 'Jo Smith',
    userAgent: 'UA/1',
  });
  expect(await emailJobs()).toEqual([{ template: 'quote.accepted', quoteId: q.id }]);
});
it('two concurrent accepts: one 200, one 409, one acceptance, one diary entry, one job (Review Focus 1)', async () => {
  const codes = (await Promise.all([acceptRaw(token), acceptRaw(token)]))
    .map((r) => r.statusCode)
    .sort();
  expect(codes).toEqual([200, 409]);
  expect([await db.prisma.acceptance.count(), (await emailJobs()).length]).toEqual([1, 1]);
});
it('a rolled-back accept (bad optionId) leaves no email job', async () => {
  /* 400, emailJobs() = [] */
});
it('accept after expires_at but before the sweep is 409 QUOTE_EXPIRED and writes nothing (Review Focus 2)', async () => {
  await db.prisma.quote.update({
    where: { id: q.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  expect((await acceptRaw(token)).json().code).toBe('QUOTE_EXPIRED');
  expect((await portal(token)).canAccept).toBe(false);
  expect(await db.prisma.acceptance.count()).toBe(0);
});
it('accepting a quote that went back to DRAFT (owner revised) is 409', async () => {
  /* … */
});
it('decline → LOST with the reason; a question is a pinned customer-question note', async () => {
  /* … */
});
// shared/log.test.ts
it('a portal request never logs the raw token', async () => {
  const lines: string[] = [];
  const app = buildApp({ ...deps, log: createLogger('info', { write: (l) => lines.push(l) }) });
  await app.inject({ url: `/api/portal/${token}` });
  expect(lines.join('\n')).not.toContain(token);
  expect(lines.join('\n')).toContain('/api/portal/[token]');
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm exec vitest run apps/api/src/modules/sales/portal.test.ts apps/api/src/shared/log.test.ts` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the portal routes (each answered with `PortalQuoteSchema` or problem).
- [ ] **Step 4: Run tests to verify they pass** — same command + `pnpm exec vitest run apps/api` → PASS (route table: the portal routes are public and listed).
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(sales): customer portal by hashed token: view sets VIEWED, accept/decline/question in one transaction with diary, audit and email job; tokens masked in logs"`

**Deviations (as built):**

- Limits per client IP: `GET /portal/:token` 60 per minute; the portal PDF (a Chromium render) and every `POST` 10 per minute.
- The first customer view bumps the quote's `version` (the status changed).
- `decline` and `accept` lock the quote row (`FOR UPDATE`) before the transition; `decline` with no reason stores `Declined online`. A question's body is `<name or "The customer"> asked: <message>`.
- `createLogger`'s `req` serializer logs Fastify's fields (`method`, the masked `url`, `host`, `remoteAddress`).
- The accept tests run on a real pg-boss, so the recording job queue in `test-app.ts` keeps its tx-blind shortcut.

---

### Task 13: Web data layer, MSW mocks, routes and nav — lane D

**Files:**

- Create: `apps/web/src/mocks/{work-db,crm-handlers,sales-handlers,diary-handlers}.ts`, `apps/web/src/features/{crm,jobs,quotes}/api.ts`
- Modify: `mocks/browser.ts`, `test/server.ts`, `router.tsx`, `Shell.tsx`, `routes/coming-soon.tsx` (drop `jobs`, `quotes`)
- Test: `apps/web/src/mocks/work-handlers.test.ts`

**Interfaces:**

- Consumes: contracts (Task 1), `apiFetch`, `queryOptions`, `quoteOptionTotals` + `computeTax` (pricing), `Money`.
- Produces:
  - Query options and mutations per area, mirroring `features/catalog/api.ts`: `customersQuery(q)`, `customerQuery(id)`, `leadsQuery(status)`, `jobsQuery(q)`, `jobQuery(id)`, `diaryQuery(jobId)`, `diarySearchQuery(params)`, `quotesQuery(filter)`, `quoteQuery(id)`, `quotingSettingsQuery`, `itemCategoriesQuery`, and `crmApi`, `jobsApi`, `quotesApi` (`send`, `revise`, `duplicate`, `lose`, `cancel`, `link`, `revokeLinks`, `pdfUrl(id, rev?)`), `portalApi` (`get(token)`, `accept`, `decline`, `question`, `pdfUrl(token)`).
  - `work-db.ts`: localStorage-backed SYNTHETIC state (customers, contacts, sites, leads, jobs, items, quotes with revisions, tokens, diary), like `catalog-db.ts`, with `seedWork(page, partial)` for e2e.
  - Handlers for every route in crm.md, sales.md and diary.md. They compute totals with the real `quoteOptionTotals`, and refuse what the api refuses: stale `version` → 409 `CONFLICT`; a write to a sent revision → 409 `REVISION_LOCKED`; accept on an expired or non-`SENT`/`VIEWED` quote → 409; an unknown token → 404; an empty quote send → 422 `QUOTE_EMPTY`.
  - Routes (lazy, like catalog): `/customers`, `/customers/$id`, `/leads`, `/jobs`, `/jobs/$id`, `/diary`, `/quotes`, `/quotes/$id`; public (outside the `app` route, no `me` check): `/enquire`, `/p/$token`. Nav: Jobs, Quotes, Customers, Leads, Diary.

- [ ] **Step 1: Write the failing test**

```ts
it('mock: send then edit is 409 REVISION_LOCKED; accept twice is 200 then 409', async () => {
  const q = await mockQuoteWithLine();
  const { portalUrl } = await quotesApi.send(q.id, q.version);
  await expect(
    quotesApi.updateLine(lineId, { version: q.version + 1, qty: 3 }),
  ).rejects.toMatchObject({ code: 'REVISION_LOCKED' });
  const token = portalUrl.split('/p/')[1]!;
  await portalApi.accept(token, { optionId, name: 'Jo Smith' });
  await expect(portalApi.accept(token, { optionId, name: 'Jo Smith' })).rejects.toMatchObject({
    status: 409,
  });
});
it('mock totals match the api fixture: $1,506.23', async () => {
  /* … */
});
```

- [ ] **Step 2: Run test to verify it fails** — `pnpm --filter @openglazier/web exec vitest run src/mocks/work-handlers.test.ts` → FAIL.
- [ ] **Step 3: Implement** the mocks, api modules, route skeletons (each page renders its title) and nav.
- [ ] **Step 4: Run test to verify it passes** — same command + `pnpm --filter @openglazier/web exec vitest run` → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): crm/sales/diary data layer and stateful MSW mocks that refuse what the api refuses"`

---

### Task 14: Customers, leads and the public enquiry form — lane D

**Files:**

- Create: `features/crm/{CustomersPage,CustomerPage,LeadsPage,EnquiryPage}.tsx`
- Test: `features/crm/crm.test.tsx`

**Interfaces:**

- Consumes: Task 13 queries and mutations, `fields.tsx` helpers, `applyFieldErrors`.
- Produces: customer list with a search box (`data-hotkey-search`), create/edit modal (type, phone as E.164 with a `+1` hint, price level as a percent that becomes bp), detail page with contacts, sites and jobs and "New job"; leads list with status filter, "New lead" (walk-in, phone, email), "Convert" (existing customer or new) and "Dismiss"; `/enquire`: job type, rough size, message, address, contact fields, up to 5 photos, Turnstile widget only when `turnstileSiteKey` is set (script loaded on that page only), a hidden `website` field, and a thank-you state.

- [ ] **Step 1: Write the failing tests**

```ts
it('creating a customer with a bad phone shows the error on the phone field', async () => {
  /* … */
});
it('converting a lead opens the new job page', async () => {
  /* expect location /jobs/<id> */
});
it('the enquiry form refuses a 6th photo before sending and thanks the customer after', async () => {
  /* … */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm --filter @openglazier/web exec vitest run src/features/crm` → FAIL.
- [ ] **Step 3: Implement** with Mantine components and the house patterns from `features/catalog`.
- [ ] **Step 4: Run tests to verify they pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): customers, leads and the public enquiry form"`

---

### Task 15: Jobs, job items and the diary timeline — lane D

**Files:**

- Create: `features/jobs/{JobsPage,JobPage,Diary,DiarySearchPage}.tsx`
- Test: `features/jobs/jobs.test.tsx`

**Interfaces:**

- Consumes: Task 13 queries and mutations, `parseLength`/`formatMeasured` for `length` fields, `designsQuery` (existing `/api/designs`).
- Produces: jobs list (search, number, customer, title); job page with items (add from a saved design, an item category with its fields, or plain), quotes (status badges, flags, "New quote"), and `<Diary jobId />`: pinned notes in a highlighted block at the top with "Unpin", a note composer (pin checkbox, tags), photo/file upload with attachment tags, entries with kind icons, thumbnails through the signed URL; `/diary` search page (query, kind filter, results linking to their job).

- [ ] **Step 1: Write the failing tests**

```ts
it('a pinned note stays on top until unpinned', async () => {
  /* … */
});
it('a framed-shower item takes 36 1/2" and shows it back as 36 1/2"', async () => {
  /* 296_672 ticks in the request body */
});
it('diary search for "temper" lists the matching entry with its job number', async () => {
  /* … */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm --filter @openglazier/web exec vitest run src/features/jobs` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests to verify they pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): jobs, job items and the pinned, searchable job diary"`

---

### Task 16: Quote editor, send dialog, quoting settings, item categories — lane D

**Files:**

- Create: `features/quotes/{QuotesPage,QuotePage,LinesTable,SendDialog,QuotingSettings}.tsx`, `features/catalog/ItemCategoriesPage.tsx`
- Modify: `routes/settings.tsx` (tab `quoting`), `features/catalog/CatalogPage.tsx` (tab `item-categories`)
- Test: `features/quotes/quotes.test.tsx`

**Interfaces:**

- Consumes: Task 13 queries and mutations, `Money`, `formatCut`.
- Produces: quotes list with status and flag filters; editor with option tabs (add, rename, remove), lines table (add from a job item or manual; qty, unit price, tax codes; design lines show cut sizes, a `stale` badge "Design changed since added" / "Newer prices available" and pricing warnings), per-option totals (subtotal, one row per tax code, total, cost and margin for the owner only, a red `MARGIN_BELOW_MIN` alert), header (cover note, terms, validity, itemised/summary, show dimensions, show terms), "Preview PDF" (`pdfUrl`), and, once sent, a read-only view of the snapshot with the revision history and "Revise", "Duplicate", "Mark lost", "Cancel". `SendDialog`: after sending shows the link with "Copy link", "Email" (`mailto:` with the quote number in the subject and the link in the body), "Text" (`sms:?&body=`), "New link" and "Revoke links". Every write sends the quote `version`; a `409 CONFLICT` shows "Changed on another device" with "Reload". Settings → Quoting edits `QuotingSettings` (markup and margins as percents). Catalog → Item categories edits name, fields and image.

- [ ] **Step 1: Write the failing tests**

```ts
it('adding two manual lines shows subtotal $1,434.50, GST $71.73, total $1,506.23', async () => {
  /* … */
});
it('a stale write shows "Changed on another device" with Reload', async () => {
  /* mock version bumped elsewhere */
});
it('after Send the editor is read-only and the dialog offers Copy link, Email and Text', async () => {
  /* mailto href contains Q-000001 */
});
it('a design line whose design changed shows the stale badge', async () => {
  /* … */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm --filter @openglazier/web exec vitest run src/features/quotes` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests to verify they pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): quote editor with options, GST totals, margin warning, send dialog, revisions; quoting settings; item categories"`

---

### Task 17: Customer portal page and keyboard shortcuts (A9) — lane D

**Files:**

- Create: `features/portal/PortalPage.tsx`, `apps/web/src/Shortcuts.tsx`
- Modify: `Shell.tsx` (mount `<Shortcuts />`)
- Test: `features/portal/portal.test.tsx`, `src/shortcuts.test.tsx`

**Interfaces:**

- Consumes: `portalApi`, `useHotkeys` (`@mantine/hooks`, installed), the router.
- Produces:
  - `/p/$token`: company header (logo, name, contact, GST number), the quote (options side by side on desktop, stacked on a phone), "Download PDF", and when `canAccept`: pick an option (radio when more than one), typed full name, optional notes, a consent line "Typing your name and pressing Accept is your electronic signature", "Accept quote"; "Decline" with an optional reason; "Ask a question". After accepting it shows "Accepted by <name> on <date>". Expired, lost, cancelled and draft states show their message without the accept form. A 404 shows "This link has expired or is no longer valid. Contact <company> for a new one." (company unknown on 404: generic text). All text is React text nodes (no `dangerouslySetInnerHTML`). `<meta name="robots" content="noindex">` while on the route.
  - `<Shortcuts />`: `alt+d` dashboard, `alt+j` jobs, `alt+q` quotes, `alt+c` customers, `alt+l` leads, `/` focuses the page's `[data-hotkey-search]`, `n` opens the page's `[data-hotkey-new]`, `shift+/` opens a "Keyboard shortcuts" modal listing them. Typing in an input never triggers them (Mantine's default ignore list).

- [ ] **Step 1: Write the failing tests**

```ts
it('accept: needs a name, then shows "Accepted by Jo Smith"', async () => {
  /* … */
});
it('renders "Smith & Sons <Ltd>" as text (Review Focus 4)', async () => {
  expect(await screen.findByText('Smith & Sons <Ltd>')).toBeInTheDocument();
});
it('an expired quote shows no accept button', async () => {
  /* … */
});
it('an unknown token shows the expired-link message', async () => {
  /* … */
});
// shortcuts.test.tsx
it('alt+q goes to /quotes; ? opens the shortcuts dialog; typing "n" in an input does nothing', async () => {
  /* … */
});
```

- [ ] **Step 2: Run tests to verify they fail** — `pnpm --filter @openglazier/web exec vitest run src/features/portal src/shortcuts.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests to verify they pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git add apps/web && git commit -m "feat(web): customer portal (view, accept with typed name, decline, question) and keyboard shortcuts"`

---

**Deviations (as built, Tasks 13–17):**

- `portalApi` lives in `features/portal/api.ts`, so the public portal chunk carries no owner code; the shared `QuoteDocument` renders a snapshot for both the portal and a sent quote in the editor.
- No `seedWork`: the mock e2e (`e2e/quote-flow.spec.ts`) drives the UI; the store is `MOCK_WORK_KEY` in `mocks/work-db.ts` when Task 18 wants to seed.
- Mock-only (each named in its handler file): portal tokens stored raw; no rate limits, Turnstile check or expiry sweep (a quote past `expiresAt` stays `SENT`/`VIEWED`, so accept gets `409 QUOTE_EXPIRED` as before the api's sweep); PDFs answer `503 EXTERNAL_SERVICE_ERROR`; uploads kept as `data:` URLs; diary search is a word-prefix match. An item line is priced from the design's `price.sell`/`price.cost` and pins the first active price book; the customer's `priceLevelBp` is not applied.
- Quote writes run one at a time (a TanStack mutation `scope`) and each sends the version the previous write left, so a blur-save followed by a click does not 409; a version changed elsewhere still shows "Changed on another device" + Reload.
- Line edits stay local until blur; the totals table recomputes with `quoteOptionTotals` on every keystroke.
- Task 14: contacts and sites are add/delete (the mock serves their `PUT`); the customer form has no credit-limit field; a 6th photo is refused when chosen, so nothing is sent.
- Task 15: diary kinds show a glyph and a label, not an icon set (no icon dependency).
- Task 16: item categories are add/delete/image (no edit of an existing category); Settings → Quoting is code-split; "Preview PDF" of a draft omits `?rev=`.
- Task 17: "Accepted by <name> on <date>" has the date only right after accepting (`PortalQuote` has no `acceptedAt`); `alt+…` and `shift+/` match physical keys (macOS Alt changes the character); the shortcut list is code-split.
- Designer fixes (owner report): the plan SVG samples the door's sweep into its bounds and carries `width`/`height`, so every engine knows its aspect ratio; elevation cut sizes are two lines sized at 1/16 of the drawing, shrunk only to fit their panel. `plan.test.ts` checks every point is in view and the label sizes; `e2e/shower.spec.ts` checks the shown aspect ratio and ≥ 12 px labels at 1440 and 390.
- The real-api spec `e2e-real/phase5.spec.ts` is written but skipped until lanes A and C merge (Task 18).

**Deviations (as built, Task 18):**

- The real stack ran green on the first unskip except one web bug: a second accept (another tab or device) got the api's `409 ILLEGAL_TRANSITION` text "Cannot accept from ACCEPTED". The portal now refetches on any accept `409` and says "This quote was already accepted by <name>." (or the expired, declined or withdrawn message). No other web/api contract mismatch showed up on the exercised routes (every response is zod-parsed by the SPA).
- Owner sign-in for later real specs: `phase1.spec.ts` saves its signed-in owner (TOTP on) to `node_modules/.playwright/real-owner.json` (`e2e-real/owner.ts`) and runs its lockout in a fresh context, so the session survives; `phase5.spec.ts` uses it through `test.use({ storageState })`. The runner applies `test.use` to `browser.newContext()` too, so customer and visitor contexts pass an empty `storageState` (else the owner's cookie makes the first view not count).
- `e2e-real.sh` runs `openglazier seed-sample`, so the design line has a price book. The SAMPLE book has glass and processes only, so the shower line carries `MISSING_PRICE` (hardware), as designed.
- The real spec checks the PDF text (customer name and total) of both the owner and the portal PDF with `pdfjs-dist` (now a web devDependency; apps may not import each other's test support), and that no key matching `/cost|margin/i` appears in the portal `GET` or `accept` JSON. `/readyz pdf` needs no test of its own: Caddy does not route `/readyz`, and the app container's healthcheck (which `up --wait` needs) is `200` only when `db`, `storage` and `pdf` are all `ok`. The enquiry test also uploads a photo through `sharp`.
- `e2e/crm.spec.ts` (mock): public enquiry → lead → convert → job page.
- Owed fixes: customer and job search escape `%`, `_` and `\` (`likeText` in `shared/db/prisma.ts`; Prisma passes them to `ILIKE` raw). Enquiry photos are capped at 10 MiB each (multipart `fileSize`) and 30 MiB together (a running sum, `413 REQUEST_REJECTED`); crm contract v1.1, mock matches; the rate limit and honeypot order are unchanged. A test pins portal links to `public_base_url` once set. Flat-glass pieces flag `HOLE_IN_CUTOUT` (error, targets the hole and the cut-out) when a hole's centre is inside a cut-out; a hole crossing a cut-out edge was already `HOLE_TOO_CLOSE_TO_EDGE`. No template hash changed, so the module stays at version 1. The mocks use `edge:pencil` and snapshot `DESIGN_DEFAULT_RULES`.

---

### Task 18: End-to-end (mock and real) and the phase exit check

**Files:**

- Create: `apps/web/e2e/{crm,quote-flow}.spec.ts`, `apps/web/e2e-real/phase5.spec.ts`
- Modify: `docs/roadmap.md` (Phase 5 exit ticks, only if they hold)

**Interfaces:**

- Consumes: everything above; `seed`/`seedWork`/`shot` helpers; the real stack from `pnpm e2e:real` (Chromium on, Task 5).

- [ ] **Step 1: Write the failing tests**

```ts
// e2e/quote-flow.spec.ts (MSW, desktop + phone projects)
test('customer → job → quote with 2 lines → send → portal in a new page → accept → diary shows the acceptance', async ({
  page,
  context,
}) => {
  /* … expect '$1,506.23' on the quote; copy link; context.newPage().goto(link); 'Accept quote'; back on the job: diary 'Accepted by Jo Smith' */
});
// e2e/crm.spec.ts
test('public enquiry → lead → convert → job page', async ({ page }) => {
  /* … */
});
// e2e-real/phase5.spec.ts (real api, real Caddy, real Chromium)
test('portal: opening the link sets VIEWED; accepting sets ACCEPTED and adds a diary entry', async ({
  page,
  request,
}) => {
  /* owner UI: customer, job, quote, manual line, send; open link in a fresh context; GET /api/quotes/:id (owner) → VIEWED;
     accept; GET → ACCEPTED; job diary contains 'Accepted by'. */
});
test('the quote PDF downloads as a real PDF', async ({ request }) => {
  const res = await request.get(`/api/quotes/${id}/pdf`);
  expect([res.status(), res.headers()['content-type']]).toEqual([200, 'application/pdf']);
  expect((await res.body()).subarray(0, 5).toString()).toBe('%PDF-');
});
test('/readyz reports pdf ok', async ({ request }) => {
  /* { db: 'ok', storage: 'ok', pdf: 'ok' } */
});
```

- [ ] **Step 2: Run them to verify they fail** — `pnpm --filter @openglazier/web e2e:docker` (mock) and `pnpm e2e:real` → FAIL on the new specs.
- [ ] **Step 3: Fix what the e2e finds** (in the task that owns the code; record it under a Deviations heading in this plan).
- [ ] **Step 4: Run everything**

Run: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build && pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real`
Expected: all exit 0; the host `pnpm -w test` shows the two Chromium test files skipped (no `CHROMIUM_PATH`), and `test:pdf` runs them.

Then check the roadmap's Phase 5 exit criteria owned by this plan: portal VIEWED/ACCEPTED/diary/email job in one transaction (Task 12 + e2e:real), send freezes snapshot and price-book versions (Task 11), quote PDF through the Chromium pool with customer name and total and `/readyz pdf` (Task 5 + e2e:real), photos keep no GPS tags (Tasks 2, 7, 8). The glass-wall and DXF criteria belong to 05b.

- [ ] **Step 5: Commit** — `git add apps/web docs/roadmap.md && git commit -m "test(e2e): phase 5a quote → portal accept flow (mock and real), real PDF download, readyz pdf"`

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
pnpm --filter @openglazier/api test:pdf && pnpm e2e:real
```

Expected: exit 0, `packages/pricing` coverage ≥ 90%. Then run `ponytail:ponytail-audit` for the phase and push.
