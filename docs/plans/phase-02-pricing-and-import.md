# Phase 2: Catalogue, Pricing and Price-Sheet Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** The owner can load each supplier's price sheet through a per-supplier import profile, review a diff, commit it as a price-book version, and price a glass + hardware + labour bill of materials with a chosen strategy.

**Architecture:** All pricing and import logic is pure and lives in `packages/pricing`: strategies, minimum billable area, `priceDesign`, vendor comparison, bulk adjust, the import-profile schema and `runImport`. File parsing (CSV, XLSX, PDF) runs in the api's `CpuPool` (task `sheet.parse`) and turns bytes into `RawTable[]`. The `catalog` context is CRUD (`routes.ts` + `service.ts` with Prisma). A committed import becomes a new `price_books` version; old versions stay for quotes that used them.

**Tech Stack:** TypeScript strict, zod 4, fast-check, `csv-parse` (sync), `exceljs`, `pdfjs-dist`, Prisma, Fastify, React + Mantine, Playwright.

**Spec:** [`../spec.md`](../spec.md) (§1.2 rows Q1–Q6b, §1.8 row I11, §2.4 Strategy, §2.5 Money and tax, §3 catalog tables, §4 `CpuPool`, §7). Roadmap: [`../roadmap.md`](../roadmap.md), Phase 2. Fixtures: [`../../fixtures/price-sheets/README.md`](../../fixtures/price-sheets/README.md).

## Global Constraints

- Money is `Money` (integer cents, CAD only), and every rate or ratio multiplication rounds **half-up (away from zero)**. No `number` arithmetic on money. A lint rule enforces this from Task 1 on.
- Lengths are ticks (`TICKS_PER_INCH = 8128`). Areas are ticks², exact in a JS `number` up to 100 ft × 100 ft.
- `TICKS2_PER_SQFT = 9_513_271_296` (97 536²). `TICKS_PER_FOOT = 97_536`.
- Unit conversions are exact rationals: 1 m² = 1 / 0.09290304 sq ft, 1 m = 1 / 0.3048 ft. A price per m² becomes a price per sq ft by multiplying the cents by `9_290_304 / 100_000_000`. A price per metre becomes a price per lin ft by multiplying by `3_048 / 10_000`.
- The fixtures in `fixtures/price-sheets/` are SYNTHETIC and are never edited. New fixtures go beside them. Real supplier profiles are `TODO(real-data)`.
- Import never throws on a bad row. It reports `RowError`s. It throws only when the whole sheet cannot be read (a missing required column, an unreadable file).
- 90% line and branch coverage on `packages/pricing`.
- Lint, typecheck, test and depcheck must pass after every task.

## Review Focus

1. **A price cell such as `$1,245.00 ` with a trailing NBSP, `(12.00)`, `—` or `0`** must be a `RowError` (or parsed exactly, for the NBSP case), never imported as $0.00 (Task 5).
2. **A supplier renames a header** (e.g. `Your Price (CAD)` → `Net Price`): the import fails as a whole with `COLUMN_NOT_FOUND` naming the profile column. It never commits a partial book (Task 5).
3. **The same SKU twice in one sheet:** the second occurrence is a `RowError` `DUPLICATE_KEY`, and the first one wins (Task 5).
4. **A price that jumped more than 50% or dropped to zero since the active version** is flagged in the diff as `suspicious`, so the owner sees it before committing (Task 6).
5. **A price book committed while a quote is open:** costings carry `priceBookId` and `version`, so a later quote revision can tell that its prices moved (Task 3).

## Deviations (Tasks 1–6, branch `p2a-pricing-import`)

- Task 1: the money lint ban uses `no-restricted-syntax`; a second `no-restricted-properties` / `no-restricted-globals` block would have replaced the pure-package bans for `packages/pricing`.
- Task 2: `roundUpToQuarter: false` rounds half-up to the nearest ¼ sq ft (the plan did not say).
- Task 3: `lines` hold priced items and labour; extras pass through outside them (`cost` = lines + extras). Hardware `qty` counts the line's price unit. A lin-ft process without `lengthTicks` throws `RangeError` instead of pricing as zero.
- Task 4: `compareVendors` ranks fewer `MISSING_PRICE` first, then sell. Sorting by sell first ranked a book missing the glass price as cheapest.
- Task 5: `keyTemplate` became `keyMap`, since a template cannot turn `Hinge notch` into `notch:hinge`. Added `thicknessUnit`, because Bow River thickness cells are bare mm. Dropped `columns.description`, because nothing reads it (`PriceBookLine` has no description). Added `MISSING_KEY`. The four SYNTHETIC profiles stay in Task 7. Tasks 5–6 tests use test-only profiles and a test-only CSV splitter (`*.test-support.ts`, excluded from the build) over the two CSV fixtures. The Bow River rows are typed inline until the XLSX reader exists.
- Task 6: a unit change, or a price from or to zero, is also `suspicious`. `pctBp` is `0n` when the old price is zero.
- The fixtures README says Bow River converts half-even. The code rounds half-up (the global rule), and both give $18.39.

## Deviations (Task 7, branch `p2b-sheet-readers`)

- XLSX uses `read-excel-file` (MIT, maintained, `parseNumber` keeps a number cell's exact XML text) instead of `exceljs`, whose last stable release is from 2023 and which pulls in `archiver`, `tmp` and `unzipper`.
- `pdfColumnsX` lives on `ImportProfile` (optional, PDF only), so the import service can pass `profile.pdfColumnsX` to `sheet.parse`.
- `runImport`: a PDF page with no header row continues the previous page's table until `stopAt`. CSV and XLSX tables never borrow a header.
- `sheet.parse` throws `DomainError` `SHEET_UNREADABLE` for corrupt or over-cap files. Limits are 10 MiB, 100 MiB declared unzipped size, 20 sheets or pages, and 20 000 rows. The worker sends a `DomainError`'s code back across the thread, and `CpuPool.run` rethrows it as a `DomainError`.
- The Bow River laminated row's "Min area 0.3 m2" note is per line, and `minBillable` is book-wide, so the profile does not import it.
- The Tasks 5–6 tests now use the shipped SYNTHETIC profiles. The test-only copies are deleted.

## Deviations (Tasks 8–11, branch `p2c-catalog-import-api`)

- Contract first: [`docs/contracts/catalog.md`](../contracts/catalog.md) v1 and `packages/contracts/src/catalog.ts`. Import runs answer `{ id, … }`, not `{ runId, … }`.
- `price_books.version` is the book's version and the table has no lock column (books are immutable; only `status` changes). One `active` book per supplier is a partial unique index.
- Import profiles are rows (`supplier_id`, unique `name`, `profile` jsonb = `ImportProfileRules`, the pricing schema without `id`/`supplierId`/`version`); the row's lock `version` is the profile version and a run records it.
- Parsing is inline in the request (CpuPool, 20 s timeout), not a pg-boss job: sheets are capped at 10 MiB and 20 000 rows and the fixtures parse in well under 2 s. `shortcut:` comment in `import.service.ts`.
- Idempotency: an upload of the same bytes (sha256 = storage key) with the same profile version returns the still-previewed run (`200`); a commit whose diff is empty makes no version (`200`, the active one). Commit also refuses (`409`) when the active version moved since the preview.
- Added `POST /catalog/import-profiles/check` (a dry run of an unsaved profile on a sample file) for the profile editor's live validation. The editor is JSON with schema checks as you type; a visual column mapper is not built (the UI says so).
- Tax codes are under `/api/settings/tax-codes` with full CRUD; GST 5% is seeded by the `0003_catalog` migration (not by the SAMPLE seed, so real installs get it).
- The SAMPLE seed lives at `apps/api/src/modules/catalog/sample-catalog.ts` (so the root vitest project runs its test) and runs with `openglazier seed-sample` (also `prisma db seed`). It adds four SAMPLE suppliers with the SYNTHETIC profiles, four glass products and an active Prairie v1 book at last quarter's SAMPLE prices, so the first fixture import shows a real diff (3/8" clear and the hinge notch are flagged).
- Web: the catalogue is one page with tabs (price books, suppliers, glass, hardware, import profiles) at `/catalog`, plus `/catalog/import`; both load lazily. CRUD screens list, add and delete; editing rows in the UI is not built (the API supports it). The MSW catalogue mock (`mocks/catalog-handlers.ts`) runs the real `runImport`/`diffBooks` but reads CSV only.
- The e2e imports the Prairie CSV (the plan's example used Northline): `apps/web/e2e/catalog-import.spec.ts`.

---

## File structure

```
packages/core/src/units/money.ts                 # + mulFrac(num, den) half-up
packages/pricing/src/
  types.ts                                        # PriceBook, PriceBookLine, PricingInput, Costing …
  area.ts                                         # TICKS2_PER_SQFT, billableSqftQuarterUnits()
  strategies.ts                                   # applyStrategy()
  price-design.ts                                 # priceDesign()
  compare.ts                                      # compareVendors()
  bulk-adjust.ts                                  # bulkAdjust()
  import/profile.ts                               # ImportProfile zod schema
  import/cells.ts                                 # parseMoneyCell(), normaliseHeader()
  import/run-import.ts                            # runImport()
  import/diff.ts                                  # diffBooks()
  import/profiles/synthetic/{prairie,northline,bow-river,chinook}.ts
apps/api/prisma/migrations/0003_catalog/migration.sql
apps/api/src/shared/cpu/tasks.ts                  # + 'sheet.parse'
apps/api/src/modules/catalog/
  index.ts  routes.ts  service.ts                 # CRUD: suppliers, glass products, hardware, cutouts, styles, tax codes
  import.routes.ts  import.service.ts             # upload → preview → commit/discard
  readers.ts                                      # csv/xlsx/pdf → RawTable[] (runs in the CpuPool)
apps/api/prisma/seed/sample-catalog.ts            # SAMPLE catalogue + book
apps/web/src/features/catalog/**                  # CRUD screens
apps/web/src/features/catalog/import/**           # import wizard
eslint.config.js                                  # money lint override (integrator file: smallest edit, called out)
```

---

### Task 1: `Money.mulFrac` and the money lint rule

**Files:**

- Modify: `packages/core/src/units/money.ts`, `eslint.config.js`
- Test: `packages/core/src/units/money.test.ts`

**Interfaces:**

- Consumes: `Money` (CAD-only, `mulBp` half-up).
- Produces: `Money.prototype.mulFrac(num: bigint, den: bigint): Money`. It rounds half away from zero and throws `RangeError` when `den <= 0n`. ESLint `no-restricted-syntax` for `parseFloat`, `Number.parseFloat`, `.toFixed` and `Math.round`, in `packages/pricing/src/**` and `apps/api/src/modules/billing/**` (not `no-restricted-properties` / `no-restricted-globals`: a flat-config block would replace the pure-package bans from `@openglazier/eslint-config`).

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [19_800n, 9_290_304n, 100_000_000n, 1_839n], // Bow River $198.00/m² → $18.39/sq ft
  [795n, 3_048n, 10_000n, 242n], // FAB-POL $7.95/m → $2.42/lin ft
  [1n, 1n, 2n, 1n], // 0.5¢ → 1¢ (half-up)
  [-1n, 1n, 2n, -1n], // −0.5¢ → −1¢ (away from zero)
  [10_000n, 10_000n, 7_000n, 14_286n], // target margin 30% on $100
])('mulFrac(%s, %s/%s) = %s', (c, n, d, out) =>
  expect(Money.cents(c).mulFrac(n, d).cents).toBe(out),
);
it('rejects a zero denominator', () =>
  expect(() => Money.cents(1n).mulFrac(1n, 0n)).toThrow(RangeError));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/units/money.test.ts`
Expected: FAIL with "mulFrac is not a function".

- [ ] **Step 3: Implement**

Express `mulBp` as `mulFrac(bp, 10_000n)` so there is one rounding rule. Add the ESLint override block for the two globs.

- [ ] **Step 4: Run the tests and lint**

Run: `pnpm exec vitest run packages/core/src/units/money.test.ts && pnpm -w lint`
Expected: PASS, and lint exits 0. Adding `parseFloat('1')` to a file under `packages/pricing/src/` makes lint fail; remove it afterwards.

- [ ] **Step 5: Commit**

```bash
git add packages/core eslint.config.js && git commit -m "feat(units): Money.mulFrac half-up; lint bans float money ops in pricing and billing"
```

---

### Task 2: Pricing types, billable area and strategies

**Files:**

- Create: `packages/pricing/src/types.ts`, `packages/pricing/src/area.ts`, `packages/pricing/src/strategies.ts`
- Test: `packages/pricing/src/area.test.ts`, `packages/pricing/src/strategies.test.ts`

**Interfaces:**

- Consumes: `Money.mulFrac`.
- Produces:

```ts
// types.ts
export type PriceUnit = 'sqft' | 'linft' | 'each' | 'hour';
export type TargetKind = 'glass' | 'process' | 'hardware' | 'labour';
/** glass key: `<glassType>|<thicknessTicks>` e.g. `clear|3048`; process key e.g. `edge:flat-polish`, `notch:hinge`, `hole:upto-1in`, `cutout:outlet`, `clip:corner`; hardware key: SKU */
export interface PriceBookLine {
  readonly targetKind: TargetKind;
  readonly targetKey: string;
  readonly unit: PriceUnit;
  readonly cost: Money;
}
export interface MinBillableArea {
  readonly minSqftQuarters: number; // 12 = 3 sq ft
  readonly roundUpToQuarter: boolean; // false: round half-up to the nearest ¼ sq ft
}
export interface PriceBook {
  readonly id: string;
  readonly supplierId: string;
  readonly version: number;
  readonly lines: readonly PriceBookLine[];
  readonly minBillable?: MinBillableArea;
}
export type Strategy =
  | { readonly kind: 'cost-plus'; readonly markupBp: bigint }
  | { readonly kind: 'fixed-price'; readonly sell: Money }
  | { readonly kind: 'target-margin'; readonly marginBp: bigint };

// area.ts
export const TICKS_PER_FOOT = 97_536;
export const TICKS2_PER_SQFT = 9_513_271_296;
export function billableSqftQuarters(areaTicks2: number, rule: MinBillableArea | undefined): number; // whole ¼-sq-ft units

// strategies.ts
export function applyStrategy(cost: Money, s: Strategy): Money;
export function marginBp(cost: Money, sell: Money): bigint; // (sell−cost)·10000/sell, half-up; 0n when sell is 0
```

- [ ] **Step 1: Write the failing tests**

```ts
const PRAIRIE: MinBillableArea = { minSqftQuarters: 12, roundUpToQuarter: true };
const sq = (wIn: number, hIn: number) => wIn * 8128 * hIn * 8128;
it('12"×24" (2 sq ft) bills the 3 sq ft minimum', () =>
  expect(billableSqftQuarters(sq(12, 24), PRAIRIE)).toBe(12));
it('20"×30" (4.1667 sq ft) rounds up to 4.25', () =>
  expect(billableSqftQuarters(sq(20, 30), PRAIRIE)).toBe(17));
it('exactly 4 sq ft stays 4', () => expect(billableSqftQuarters(sq(24, 24), PRAIRIE)).toBe(16));
it('no rule bills the exact quarters, rounded up', () =>
  expect(billableSqftQuarters(sq(20, 30), undefined)).toBe(17));

const c100 = Money.cents(10_000n);
it.each([
  [{ kind: 'cost-plus', markupBp: 3_500n }, 13_500n, 2_593n],
  [{ kind: 'target-margin', marginBp: 3_000n }, 14_286n, 3_000n],
  [{ kind: 'fixed-price', sell: Money.cents(25_000n) }, 25_000n, 6_000n],
] as const)('%o on $100 → sell %s, margin %s bp', (s, sell, m) => {
  const out = applyStrategy(c100, s);
  expect([out.cents, marginBp(c100, out)]).toEqual([sell, m]);
});
it('property: cost-plus never sells below cost', () =>
  fc.assert(
    fc.property(
      fc.bigInt({ min: 0n, max: 10n ** 9n }),
      fc.bigInt({ min: 0n, max: 50_000n }),
      (c, bp) => applyStrategy(Money.cents(c), { kind: 'cost-plus', markupBp: bp }).cents >= c,
    ),
  ));
it('target margin ≥ 100% is rejected', () =>
  expect(() => applyStrategy(c100, { kind: 'target-margin', marginBp: 10_000n })).toThrow(
    RangeError,
  ));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/pricing/src/area.test.ts packages/pricing/src/strategies.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

Use integer maths only. Quarters: `ceil(areaTicks2 * 4 / TICKS2_PER_SQFT)` in `bigint`, then `max(min, q)`. A target margin is `cost.mulFrac(10_000n, 10_000n - marginBp)`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/pricing && git commit -m "feat(pricing): billable area and cost-plus/fixed/target-margin strategies"
```

---

### Task 3: `priceDesign`

**Files:**

- Create: `packages/pricing/src/price-design.ts`
- Test: `packages/pricing/src/price-design.test.ts`

**Interfaces:**

- Consumes: Task 2 types, `billableSqftQuarters`, `applyStrategy`, `marginBp`.
- Produces:

```ts
export interface GlassPiece {
  readonly glassKey: string;
  readonly widthTicks: number;
  readonly heightTicks: number;
  readonly areaTicks2: number; // shaped panels: true area; width/height are the bounding box
  readonly qty: number;
  readonly processes: readonly {
    readonly key: string;
    readonly qty: number;
    readonly lengthTicks?: number;
  }[];
}
export interface PricingInput {
  readonly glass: readonly GlassPiece[];
  readonly hardware: readonly { readonly sku: string; readonly qty: number }[];
  readonly labourMinutes: number;
  readonly extras: readonly { readonly description: string; readonly sell: Money }[];
}
export interface PriceOptions {
  readonly strategy: Strategy;
  readonly minMarginBp: bigint;
  readonly labourRatePerHour: Money;
  readonly customerLevelBp?: bigint; // −1000n = 10% off sell
}
export interface CostingLine {
  readonly kind: TargetKind;
  readonly key: string;
  readonly qty: number;
  readonly unit: PriceUnit;
  readonly cost: Money;
}
export type PricingWarning =
  | { readonly code: 'MARGIN_BELOW_MIN'; readonly marginBp: bigint; readonly minBp: bigint }
  | { readonly code: 'MISSING_PRICE'; readonly key: string };
export interface Costing {
  readonly priceBookId: string;
  readonly priceBookVersion: number;
  readonly cost: Money;
  readonly sell: Money;
  readonly marginBp: bigint;
  readonly lines: readonly CostingLine[];
  readonly warnings: readonly PricingWarning[];
}
export function priceDesign(input: PricingInput, book: PriceBook, opts: PriceOptions): Costing;
```

- [ ] **Step 1: Write the failing test (golden, hand-calculated, SYNTHETIC)**

```ts
// One 20"×30" 3/8" clear lite, flat polish all round (100"), 2 hinge notches, one NH-PUL-08-BN pull,
// 90 min labour at $85/h, cost-plus 35%, customer level −10%, min margin 20%.
// glass 4.25 sq ft × $18.60 = $79.05; polish 100/12 ft × $2.45 = $20.4166… → $20.42;
// notches 2 × $24.00 = $48.00; pull $44.95; labour $127.50. Cost $319.92.
// Sell 319.92 × 1.35 = 431.892 → $431.89; × 0.90 = 388.701 → $388.70. Margin 6878/38870 → 1769 bp.
it('golden: door-panel lite', () => {
  const c = priceDesign(LITE, SYNTHETIC_BOOK, OPTS);
  expect(c.cost.cents).toBe(31_992n);
  expect(c.sell.cents).toBe(38_870n);
  expect(c.marginBp).toBe(1_769n);
  expect(c.warnings).toEqual([{ code: 'MARGIN_BELOW_MIN', marginBp: 1_769n, minBp: 2_000n }]);
  expect([c.priceBookId, c.priceBookVersion]).toEqual([SYNTHETIC_BOOK.id, SYNTHETIC_BOOK.version]);
});
it('a process with no price line → MISSING_PRICE, and the rest is still priced', () => {
  const c = priceDesign(withProcess(LITE, 'cutout:pet-door'), SYNTHETIC_BOOK, OPTS);
  expect(c.warnings).toContainEqual({ code: 'MISSING_PRICE', key: 'cutout:pet-door' });
  expect(c.cost.cents).toBe(31_992n);
});
it('fixed price $110 on $100 cost → MARGIN_BELOW_MIN 909 bp', () => {
  /* cost-only input of $100 hardware, fixed-price 11_000n */
});
```

`SYNTHETIC_BOOK` is in the test file: `clear|3048` $18.60/sqft, `edge:flat-polish` $2.45/linft, `notch:hinge` $24.00 each, `NH-PUL-08-BN` $44.95 each, the Prairie minimum.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/pricing/src/price-design.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- Lin ft cost: `cost.mulFrac(BigInt(lengthTicks), BigInt(TICKS_PER_FOOT))`. Sq ft cost: `cost.mulFrac(BigInt(quarters), 4n)`. Each: `qty`. Labour: `rate.mulFrac(BigInt(minutes), 60n)`.
- Round each line once, then sum.
- The strategy applies to the total cost. Then add `extras` (sell = cost for extras), then apply `customerLevelBp` to the sell.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/pricing && git commit -m "feat(pricing): priceDesign with min-margin and missing-price warnings"
```

---

### Task 4: Vendor comparison and bulk adjust

**Files:**

- Create: `packages/pricing/src/compare.ts`, `packages/pricing/src/bulk-adjust.ts`
- Test: `packages/pricing/src/compare.test.ts`, `packages/pricing/src/bulk-adjust.test.ts`

**Interfaces:**

- Consumes: `priceDesign`.
- Produces:

```ts
export function compareVendors(
  input: PricingInput,
  books: readonly PriceBook[],
  opts: PriceOptions,
): readonly Costing[]; // fewer MISSING_PRICE warnings first (an incomplete book only looks cheap), then sell ascending
export function bulkAdjust(
  book: PriceBook,
  pctBp: bigint,
  match?: (l: PriceBookLine) => boolean,
): PriceBook; // version + 1; unmatched lines unchanged
```

- [ ] **Step 1: Write the failing tests**

```ts
it('sorts by sell, cheapest first', () =>
  expect(compareVendors(LITE, [B_HIGH, B_LOW], OPTS).map((c) => c.priceBookId)).toEqual([
    'low',
    'high',
  ]));
it('+3.5% on $18.60 → $19.25 (19.251 → 19.25), version + 1', () => {
  const b = bulkAdjust(SYNTHETIC_BOOK, 350n, (l) => l.targetKind === 'glass');
  expect([b.version, b.lines.find((l) => l.targetKey === 'clear|3048')?.cost.cents]).toEqual([
    SYNTHETIC_BOOK.version + 1,
    1_925n,
  ]);
  expect(b.lines.find((l) => l.targetKey === 'NH-PUL-08-BN')?.cost.cents).toBe(4_495n);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/pricing/src/compare.test.ts packages/pricing/src/bulk-adjust.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Bulk adjust is `cost.mulFrac(10_000n + pctBp, 10_000n)`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/pricing && git commit -m "feat(pricing): vendor comparison and bulk % adjust"
```

---

### Task 5: Import profiles and `runImport`

**Files:**

- Create: `packages/pricing/src/import/profile.ts`, `packages/pricing/src/import/cells.ts`, `packages/pricing/src/import/run-import.ts`
- Test: `packages/pricing/src/import/cells.test.ts`, `packages/pricing/src/import/run-import.test.ts`

**Interfaces:**

- Consumes: `PriceBookLine`, `Money`, `parseLength` (thickness cells like `3/8"` and `10.38 mm`).
- Produces:

```ts
export interface RawTable {
  readonly rows: readonly (readonly string[])[]; // cells as text, already split; 1-based source row in `sourceRows`
  readonly sourceRows: readonly number[];
  readonly origin: { readonly sheet?: string; readonly page?: number };
}
export const ImportProfile = z.object({
  id: z.string(),
  supplierId: z.string(),
  version: z.number().int().positive(),
  source: z.enum(['csv', 'xlsx', 'pdf']),
  tables: z.array(
    z.discriminatedUnion('layout', [
      z.object({
        layout: z.literal('list'),
        headerMatch: z.array(z.string()).min(1), // the header row is the first row containing all of these (case/space-insensitive)
        kind: z.enum(['glass', 'process', 'hardware']),
        columns: z.object({
          key: z.string(),
          price: z.string(),
          unit: z.string().optional(),
          thickness: z.string().optional(),
          glassType: z.string().optional(),
        }),
        keyMap: z.record(z.string(), z.string()).default({}), // exact cell → target key, e.g. 'Hinge notch' → 'notch:hinge'; glass rows with thickness + glassType map the type cell and key on `<slug(type)>|<ticks>`; unmapped cells are used as-is
        stopAt: z.string().optional(), // regex on the first cell: ends this table
      }),
      z.object({
        layout: z.literal('grid'),
        headerMatch: z.array(z.string()).min(1),
        rowKeyColumn: z.string(), // e.g. 'Thickness'
        valueColumns: z.array(z.string()), // e.g. ['Clear','Low-Iron',…]; each becomes `<slug(col)>|<thicknessTicks>`
        stopAt: z.string().optional(),
      }),
    ]),
  ),
  priceUnit: z.enum(['per_sqft', 'per_m2', 'per_linft', 'per_m', 'each']).default('each'), // when no unit column
  thicknessUnit: z.enum(['in', 'mm']).default('in'), // thickness cells without a unit mark (Bow River: bare mm)
  unitMap: z.record(z.string(), z.enum(['sqft', 'linft', 'each', 'hour'])), // 'LF'→linft, 'L/F'→linft, 'LIN FT'→linft, 'EA','PC','KIT','pr','set'→each
  unitConvert: z.record(z.string(), z.enum(['m2_to_sqft', 'm_to_linft'])).default({}), // raw unit → conversion
  discontinued: z.object({ column: z.string(), pattern: z.string() }).optional(),
  skipRows: z.array(z.string()).default([]), // regexes matched against the joined row (repeated headers, page footers)
  minBillable: z
    .object({ minSqftQuarters: z.number().int(), roundUpToQuarter: z.boolean() })
    .optional(),
});
export type ImportProfile = z.infer<typeof ImportProfile>;
export type RowErrorCode =
  | 'BAD_PRICE'
  | 'UNKNOWN_UNIT'
  | 'DUPLICATE_KEY'
  | 'DISCONTINUED'
  | 'BAD_THICKNESS'
  | 'NOT_AVAILABLE'
  | 'MISSING_KEY';
export interface RowError {
  readonly table: number; // index of the RawTable (file, sheet or page)
  readonly sourceRow: number;
  readonly code: RowErrorCode;
  readonly message: string;
}
export class ImportFormatError extends Error {
  readonly code: 'COLUMN_NOT_FOUND' | 'HEADER_NOT_FOUND';
  readonly detail: string;
}
export interface ImportResult {
  readonly lines: readonly PriceBookLine[];
  readonly errors: readonly RowError[];
  readonly minBillable?: MinBillableArea;
}
export function runImport(tables: readonly RawTable[], profile: ImportProfile): ImportResult; // throws only ImportFormatError
export function parseMoneyCell(s: string): Money | null; // '$1,245.00' → 124500n; NBSP/space trimmed; '(12.00)', '—', 'N/A', '', 'DISC' → null
```

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['$1,245.00', 124_500n],
  ['$44.95', 4_495n],
  ['18.6', 1_860n],
  ['$9.85 ', 985n],
  ['$9.85\u00a0', 985n],
])('parseMoneyCell(%j) = %s', (s, c) => expect(parseMoneyCell(s)?.cents).toBe(c));
it.each(['(12.00)', '—', 'N/A', '', 'DISC', '$0.00', '1.234'])('parseMoneyCell(%j) = null', (s) =>
  expect(parseMoneyCell(s)).toBeNull(),
);

it('a missing profile column fails the whole import', () => {
  const t = table([
    ['SKU', 'Description', 'UOM', 'Net Price'],
    ['NH-1', 'x', 'EA', '$1.00'],
  ]);
  expect(() => runImport([t], northlineProfile)).toThrow(
    expect.objectContaining({ code: 'COLUMN_NOT_FOUND' }),
  );
});
it('a duplicate SKU: the second is DUPLICATE_KEY, the first wins', () => {
  const r = runImport(
    [
      table([
        HEADER,
        ['NH-1', 'a', 'x', 'EA', '$2', '$1.00'],
        ['NH-1', 'b', 'x', 'EA', '$2', '$9.00'],
      ]),
    ],
    northlineProfile,
  );
  expect([r.lines.length, r.lines[0]?.cost.cents, r.errors[0]?.code]).toEqual([
    1,
    100n,
    'DUPLICATE_KEY',
  ]);
});
it('a DISC row is reported, not imported', () => {
  /* row with 'DISC' → errors[0].code === 'DISCONTINUED' */
});
it('a grid N/A cell → NOT_AVAILABLE, not $0', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/pricing/src/import/`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- `parseMoneyCell` accepts `/^\$?\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\$?\d+(\.\d{1,2})?$/` after trimming whitespace and NBSP. A zero amount is null. It builds cents from the string digits, never through `Number`.
- Matching a header to a profile column ignores case and repeated whitespace. Blank rows and repeated header rows are skipped. Profile regexes are case-insensitive and validated by the schema.
- A grid key is `slug(column)|thicknessTicks`, with the thickness from `parseLength(cell, 'in')`.
- A list price whose raw unit is in `unitConvert` gets `mulFrac(9_290_304n, 100_000_000n)` (m²) or `mulFrac(3_048n, 10_000n)` (m), and becomes unit `sqft` or `linft`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/pricing && git commit -m "feat(pricing): declarative import profiles and runImport with row-level errors"
```

---

### Task 6: Price-book diff

**Files:**

- Create: `packages/pricing/src/import/diff.ts`
- Test: `packages/pricing/src/import/diff.test.ts`

**Interfaces:**

- Consumes: `PriceBookLine`.
- Produces:

```ts
export interface LineChange {
  readonly key: string; // `${targetKind}:${targetKey}`
  readonly from: Money;
  readonly to: Money;
  readonly pctBp: bigint;
  readonly suspicious: boolean; // |pct| > 50% or to = 0
}
export interface PriceDiff {
  readonly added: readonly PriceBookLine[];
  readonly removed: readonly PriceBookLine[];
  readonly changed: readonly LineChange[];
  readonly unchanged: number;
}
export function diffBooks(
  current: readonly PriceBookLine[] | null,
  next: readonly PriceBookLine[],
): PriceDiff;
```

- [ ] **Step 1: Write the failing tests**

```ts
it('identical lines → all unchanged', () =>
  expect(diffBooks(LINES, LINES)).toEqual({
    added: [],
    removed: [],
    changed: [],
    unchanged: LINES.length,
  }));
it('$18.60 → $19.53 is +5.00% (500 bp), not suspicious', () => {
  expect(diffBooks([glass(1_860n)], [glass(1_953n)]).changed[0]).toMatchObject({
    pctBp: 500n,
    suspicious: false,
  });
});
it('$18.60 → $29.80 is +60.22% → suspicious', () =>
  expect(diffBooks([glass(1_860n)], [glass(2_980n)]).changed[0]?.suspicious).toBe(true));
it('no current book → every line added', () =>
  expect(diffBooks(null, LINES).added).toHaveLength(LINES.length));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/pricing/src/import/diff.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`pctBp = (to − from) · 10000 / from`, half-up, computed in `bigint`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/pricing && git commit -m "feat(pricing): price-book diff with suspicious-change flag"
```

---

### Task 7: File readers in the `CpuPool` and the four SYNTHETIC profiles

**Files:**

- Create: `apps/api/src/modules/catalog/readers.ts`, `packages/pricing/src/import/profiles/synthetic/{prairie,northline,bow-river,chinook}.ts`
- Modify: `apps/api/src/shared/cpu/tasks.ts` (`'sheet.parse'`)
- Test: `apps/api/src/modules/catalog/fixtures.test.ts`

**Interfaces:**

- Consumes: `RawTable`, `runImport`, `CpuPool`.
- Produces:

```ts
// tasks.ts
'sheet.parse': { in: { readonly source: 'csv' | 'xlsx' | 'pdf'; readonly bytes: Uint8Array; readonly pdfColumnsX?: readonly number[] }; out: readonly RawTable[] };
// readers.ts
export function readCsv(bytes: Uint8Array): RawTable[]; // one table; blank rows kept as [] so row numbers match the file
export function readXlsx(bytes: Uint8Array): Promise<RawTable[]>; // one table per sheet; merged cells → value in the top-left cell only; numeric cells → their exact text
export function readPdf(bytes: Uint8Array, columnsX?: readonly number[]): Promise<RawTable[]>; // one table per page; text items grouped into rows by y (±2 pt) and into columns by columnsX; a row whose first column is empty is joined onto the previous row (wrapped descriptions)
```

Each SYNTHETIC profile is a `const` `ImportProfile` with `// SYNTHETIC fixture profile; TODO(real-data): one per real supplier`.

- [ ] **Step 1: Write the failing test (fixture spot checks from the fixtures README)**

```ts
const load = (f: string) => readFileSync(join(FIXTURES, f));
it('Prairie grid: 3/8" clear $18.60/sq ft, hinge notch $24.00, min 3 sq ft', async () => {
  const r = runImport(
    await pool.run('sheet.parse', { source: 'csv', bytes: load(PRAIRIE) }),
    prairieProfile,
  );
  expect(line(r, 'glass', 'clear|3048')?.cost.cents).toBe(1_860n);
  expect(line(r, 'process', 'notch:hinge')?.cost.cents).toBe(2_400n);
  expect(r.errors.filter((e) => e.code === 'NOT_AVAILABLE')).toHaveLength(2); // the 1/2" Bronze and 1/2" Grey N/A cells
  expect(r.minBillable).toEqual({ minSqftQuarters: 12, roundUpToQuarter: true });
});
it('Northline: net prices, DISC reported', async () => {
  const r = runImport(
    await pool.run('sheet.parse', { source: 'csv', bytes: load(NORTHLINE) }),
    northlineProfile,
  );
  expect(line(r, 'hardware', 'NH-PUL-08-BN')?.cost.cents).toBe(4_495n);
  expect(line(r, 'hardware', 'NH-SLD-BARN-72')?.cost.cents).toBe(82_900n);
  expect(r.errors).toContainEqual(expect.objectContaining({ code: 'DISCONTINUED' }));
});
it('Bow River XLSX (metric): BR-CLR-10T $18.39/sq ft, FAB-POL $2.42/lin ft', async () => {
  /* … */
});
it('Chinook PDF: 39 data rows over 2 pages, CSH-6002 $745.50', async () => {
  const r = runImport(
    await pool.run('sheet.parse', {
      source: 'pdf',
      bytes: load(CHINOOK),
      pdfColumnsX: chinookProfileColumnsX,
    }),
    chinookProfile,
  );
  expect(r.lines.length + r.errors.length).toBe(39);
  expect(line(r, 'hardware', 'CSH-6002')?.cost.cents).toBe(74_550n);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/src/modules/catalog/fixtures.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- Add `csv-parse`, `exceljs` and `pdfjs-dist` to `@openglazier/api`. The readers run only inside the pool.
- Write the four profiles by reading each fixture, never by editing it.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api packages/pricing && git commit -m "feat(catalog): CSV/XLSX/PDF readers in the CpuPool; SYNTHETIC profiles for the four fixture sheets"
```

---

### Task 8: Catalogue tables and CRUD API

**Files:**

- Create: `apps/api/prisma/migrations/0003_catalog/migration.sql`, `apps/api/src/modules/catalog/{index,routes,service}.ts`, `packages/contracts/src/catalog.ts`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/app.ts` (register routes)
- Test: `apps/api/src/modules/catalog/crud.test.ts`

**Interfaces:**

- Consumes: `Tx`, `audit`, the Phase 1 auth hook.
- Produces: the spec §3 catalog tables. Routes under `/api/catalog/`: `suppliers`, `glass-products`, `hardware`, `cutouts`, `styles`, `price-books` (GET list/one; versions are read-only once active), and `/api/settings/tax-codes` (I11, GST 5% seeded). Zod DTOs in `packages/contracts/src/catalog.ts`: `SupplierDto`, `GlassProductDto` (`thicknessTicks: number`), `HardwareItemDto` (`geometry: unknown` validated by the design rules in Phase 3), `TaxCodeDto` (`rateBp: string`).

- [ ] **Step 1: Write the failing tests**

```ts
it('creates, lists, updates (version check) and deletes a supplier', async () => {
  /* POST → 201; PUT with stale version → 409 CONFLICT; DELETE → 204 */
});
it('rejects a glass product with thicknessTicks 0 or a fraction', async () => {
  /* 400 with errors[0].path 'thicknessTicks' */
});
it('GST 5% exists after migrate and seed', async () => {
  expect((await get('/api/settings/tax-codes')).json()).toContainEqual(
    expect.objectContaining({ code: 'GST', rateBp: '500' }),
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/catalog/crud.test.ts`
Expected: FAIL (404s).

- [ ] **Step 3: Implement**

`routes.ts` + `service.ts` with Prisma (a CRUD context, spec §2.1). Updates use `updateMany({ where: { id, version } })`, and `count === 0` → `ConflictError`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api packages/contracts && git commit -m "feat(catalog): catalogue tables, CRUD API and tax-code settings"
```

---

### Task 9: Import API (upload → preview → commit / discard)

**Files:**

- Create: `apps/api/src/modules/catalog/import.routes.ts`, `apps/api/src/modules/catalog/import.service.ts`
- Test: `apps/api/src/modules/catalog/import.test.ts`

**Interfaces:**

- Consumes: `ObjectStorage.put`, `CpuPool.run('sheet.parse')`, `runImport`, `diffBooks`, `audit`.
- Produces:
  - `POST /api/catalog/imports` (multipart: `file`, `profileId`) → `201 { runId, summary: { lines, errors }, errors: RowError[], diff: PriceDiff }`.
  - `POST /api/catalog/imports/:runId/commit` → `201 { priceBookId, version }`. It creates the new active version and retires the old one in one transaction.
  - `POST /api/catalog/imports/:runId/discard` → `204`.
  - `GET /api/catalog/imports` → the history.
  - `/api/catalog/import-profiles` CRUD, with a zod-validated `profile` and an auto-incremented version.

- [ ] **Step 1: Write the failing tests**

```ts
it('importing the same sheet twice: the second diff is all unchanged', async () => {
  const a = await upload(NORTHLINE, northlineProfileId);
  await commit(a.runId);
  const b = await upload(NORTHLINE, northlineProfileId);
  expect([b.diff.added.length, b.diff.changed.length, b.diff.removed.length]).toEqual([0, 0, 0]);
});
it('a sheet missing a profile column → 422 COLUMN_NOT_FOUND and no import run is committable', async () => {
  /* … */
});
it('commit is audited as pricebook.commit and the previous version is retired', async () => {
  /* … */
});
it('committing the same run twice → 409', async () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/catalog/import.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Keep the uploaded file in `ObjectStorage` and the preview in `import_runs` (`status = 'previewed'`). Commit re-reads the stored run rather than re-parsing, so the committed lines are exactly the previewed ones. Map `ImportFormatError` to `DomainError(code)` → 422.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(catalog): price-sheet import with preview diff, commit as new version, history"
```

---

### Task 10: SAMPLE seed catalogue

**Files:**

- Create: `apps/api/prisma/seed/sample-catalog.ts`
- Modify: `apps/api/package.json` (`prisma.seed`)
- Test: `apps/api/prisma/seed/sample-catalog.test.ts`

**Interfaces:**

- Consumes: the catalogue tables.
- Produces: `seedSampleCatalog(prisma: PrismaClient): Promise<void>`. Every name is prefixed `SAMPLE –`: 3/8" and 1/2" clear and low-iron tempered, flat/pencil polish, holes, hinge notch, outlet cutout, corner clip, and one active price book.

- [ ] **Step 1: Write the failing test**

```ts
it('is idempotent: running it twice gives the same row counts', async () => {
  await seedSampleCatalog(db.prisma);
  const a = await counts(db.prisma);
  await seedSampleCatalog(db.prisma);
  expect(await counts(db.prisma)).toEqual(a);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/prisma/seed/sample-catalog.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Use `upsert` on natural keys (supplier name, SKU, and `glassType|thicknessTicks`).

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(catalog): idempotent SAMPLE seed catalogue"
```

---

### Task 11: Catalogue and import UI

**Files:**

- Create: `apps/web/src/features/catalog/{SuppliersPage,GlassPage,HardwarePage,PriceBooksPage}.tsx`, `apps/web/src/features/catalog/import/{ImportWizard,DiffTable}.tsx`
- Test: `e2e/phase2-import.spec.ts`

**Interfaces:**

- Consumes: the Task 8 and 9 routes, `api()` and `ApiError` from Phase 1.
- Produces: routes `/catalog/*` and `/catalog/import`. The wizard has three steps: pick a supplier profile and a file; preview (row errors table and `DiffTable` with suspicious rows highlighted); commit or discard.

- [ ] **Step 1: Write the failing e2e**

```ts
test('import Northline: preview shows 1 DISCONTINUED error, commit creates version 1', async ({
  page,
}) => {
  await loginAsOwner(page);
  await page.goto('/catalog/import');
  /* choose the SYNTHETIC Northline profile, upload the fixture */
  await expect(page.getByRole('row', { name: /NH-WMH-135-BN.*DISCONTINUED/ })).toBeVisible();
  await page.getByRole('button', { name: 'Commit' }).click();
  await expect(page.getByText('Version 1 active')).toBeVisible();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm exec playwright test e2e/phase2-import.spec.ts` (dev stack running, as in Phase 1 Task 17)
Expected: FAIL (no route).

- [ ] **Step 3: Implement**

Use Mantine tables. The suspicious rows need an accessible name ("suspicious change"), not only a colour.

- [ ] **Step 4: Run it to verify it passes**

Run: the same command as Step 2. Expected: `1 passed`.

- [ ] **Step 5: Commit**

```bash
git add apps/web e2e && git commit -m "feat(web): catalogue screens and price-sheet import wizard"
```

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
```

Expected: exit 0, with `packages/pricing` coverage ≥ 90% lines and branches. Then check the roadmap's Phase 2 exit criteria and push.
