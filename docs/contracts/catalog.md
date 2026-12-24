# Catalogue and price-sheet import API contract (v1.4)

Owner: the catalog branch (Phase 2, Tasks 8–11). Zod schemas: `packages/contracts/src/catalog.ts`. Every route is under `/api` and is authenticated: the shared rules and errors of [`auth-setup.md`](auth-setup.md) v1.3 apply (`409 SETUP_REQUIRED`, `401 UNAUTHENTICATED`, `403 CSRF_FAILED`, `400 VALIDATION_FAILED` with `errors[].path`). Errors are `application/problem+json`.

**Units:** lengths are integer ticks (1/8128 in). Money is `{ "cents": "<integer string>" }`, CAD. Basis points are integer strings (`"500"` = 5%).

## Plain CRUD resources

Each resource has the same four routes. `PUT` sends the `version` it read; a stale `version` answers `409 CONFLICT` and nothing changes. A successful `PUT` returns the row with `version + 1`.

| Route                       | Request             | Response                                                                      |
| --------------------------- | ------------------- | ----------------------------------------------------------------------------- |
| `GET /catalog/<res>`        |                     | `200 Dto[]`                                                                   |
| `POST /catalog/<res>`       | `Input`             | `201 Dto` · `409 CONFLICT` (a unique name, SKU or glass key is taken)         |
| `PUT /catalog/<res>/:id`    | `Input & {version}` | `200 Dto` · `404 NOT_FOUND` · `409 CONFLICT` (stale version, or unique clash) |
| `DELETE /catalog/<res>/:id` |                     | `204` · `404 NOT_FOUND` · `409 CONFLICT` (still referenced)                   |

| `<res>`          | Input schema         | Unique                                        | Notes                                                                                                                                                                                    |
| ---------------- | -------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `suppliers`      | `SupplierInput`      | `name`                                        | `kind`: `glass` · `hardware` · `both`                                                                                                                                                    |
| `glass-products` | `GlassProductInput`  | `supplierId` + `glassType` + `thicknessTicks` | `thicknessTicks` is a positive integer; `glassType` a slug (`low-iron`)                                                                                                                  |
| `hardware`       | `HardwareItemInput`  | `sku`                                         | `geometry` is JSON, checked by the design rules from Phase 3. `onHand` also changes through PO receiving and "Use from stock" ([procurement.md](./procurement.md)), which bump `version` |
| `cutouts`        | `CutoutDefInput`     | `name`                                        | `shape` is JSON                                                                                                                                                                          |
| `styles`         | `HardwareStyleInput` | `name`                                        | `mapping` is JSON                                                                                                                                                                        |

Tax codes (I11) live under settings, with the same four routes (`DELETE` answers `409` once documents use the code; deactivate it instead):

| Route                            | Request                    | Response                                         |
| -------------------------------- | -------------------------- | ------------------------------------------------ |
| `GET /settings/tax-codes`        |                            | `200 TaxCodeDto[]` (GST 5% exists after migrate) |
| `POST /settings/tax-codes`       | `TaxCodeInput`             | `201 TaxCodeDto` · `409 CONFLICT` (code taken)   |
| `PUT /settings/tax-codes/:id`    | `TaxCodeInput & {version}` | `200 TaxCodeDto` · `404` · `409`                 |
| `DELETE /settings/tax-codes/:id` |                            | `204` · `404` · `409`                            |

## Item categories (v1.1)

Job items that are not designs (D20): a category names the fields an item of it carries. Same four routes as above, under `/catalog/item-categories`; the name is unique and `DELETE` is `409 CONFLICT` while a job item uses the category.

| Schema              | Fields                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `ItemField`         | `key` (a slug, unique within the category), `label`, `type`: `length` (ticks) · `text` · `number` |
| `ItemCategoryInput` | `name`, `fields: ItemField[] = []`                                                                |
| `ItemCategory`      | `ItemCategoryInput` + `id`, `version`, `imageUrl: string \| null`                                 |

`PUT /catalog/item-categories/:id/image` takes multipart `file` (PNG or JPEG by magic bytes, ≤ 2 MiB) and answers `200 ItemCategory` with `imageUrl` signed for 7 days, like the logo · `400` path `file` · `404` · `413 REQUEST_REJECTED`.

The migration seeds five SYNTHETIC categories (Framed shower, Window / door glass, Cabinet glass, Framed storefront, Security screen), each with `width` (length), `height` (length) and `notes` (text). They are editable.

## Price books

A price book is one supplier's prices at one `version`. Versions are made only by committing an import; their lines are never edited. At most one version per supplier is `active`; committing retires the previous one (`retired` versions stay for quotes that used them). The owner can also retire the active version (the supplier then has none) and restore a retired one; both are audited (`pricebook.retire`, `pricebook.restore`). Saved designs and quote lines keep their prices; a draft quote line priced from a retired book shows `stale: price-book-changed`.

A supplier whose name starts `SAMPLE – ` (the SAMPLE seed) is a SAMPLE supplier: its prices are made up, a real book's price always wins over them, and a price they give is flagged `SAMPLE_PRICE` (design.md v1.7, sales.md v1.3).

| Route                                   | Response                                                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /catalog/price-books`              | `200 PriceBookSummaryDto[]`, newest first; `?supplierId=` filters                                                    |
| `GET /catalog/price-books/:id`          | `200 PriceBookDto` (with `lines`) · `404`                                                                            |
| `POST /catalog/price-books/:id/retire`  | `200 PriceBookSummaryDto` (`retired`) · `404` · `409 CONFLICT` (not `active`)                                        |
| `POST /catalog/price-books/:id/restore` | `200 PriceBookSummaryDto` (`active`) · `404` · `409 CONFLICT` (not `retired`, or the supplier has an active version) |

Line keys follow `packages/pricing`: glass `<glassType>|<thicknessTicks>` (`clear|3048` is 3/8" clear), processes such as `edge:flat-polish` and `notch:hinge`, hardware by SKU.

- **Temper** is part of the glass type: a sheet with annealed and tempered columns gives `clear-annealed|1920` and `clear-tempered|1920`, and the design's glass type picks one. A greyed (not offered) cell has no line, so a tempered mirror is `MISSING_PRICE`.
- **Bands:** a process key may end in `|<ticks>`: the price applies up to that size. Edges, notches and cut-outs band on the glass thickness (`edge:pencil|1920` prices 3–6 mm glass), holes on their diameter (`hole|12192` is a hole up to 1 1/2"). A design takes the exact key first, then the smallest band at or over its size, then the same for the key's family (`notch:hinge` → `notch`). Nothing fits: `MISSING_PRICE` on the plain key, never $0.
- A flat-glass cut-out (a ring in the glass) is `cutout:outlet`; a per-side coating is a `sqft` process whose quantity is the number of sides.
- A price book with `minBillable: { minSqftQuarters: 0, … }` has no minimum; area still rounds to ¼ sq ft as the rule says.

## Import profiles

A profile tells the importer how to read one supplier's sheet. `profile` is the `ImportProfile` schema of `packages/pricing` without `id`, `supplierId` and `version` (the row holds those). It is validated on every write; a bad profile answers `400 VALIDATION_FAILED` with paths under `profile.` (`profile.tables.0.headerMatch`). Every `PUT` bumps `version`, and a run records the profile version it used.

| Route                                 | Request                                     | Response                                    |
| ------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| `GET /catalog/import-profiles`        |                                             | `200 ImportProfileDto[]`                    |
| `POST /catalog/import-profiles`       | `ImportProfileInput`                        | `201 ImportProfileDto` · `409` (name taken) |
| `PUT /catalog/import-profiles/:id`    | `ImportProfileInput & {version}`            | `200 ImportProfileDto` · `404` · `409`      |
| `DELETE /catalog/import-profiles/:id` |                                             | `204` · `404` · `409` (it has import runs)  |
| `POST /catalog/import-profiles/check` | multipart: `profile` (JSON text) and `file` | `200 ImportCheckDto` · import errors below  |

`check` runs a profile that is not saved yet against a sample file and stores nothing, so the profile editor can validate live.

Profile tables (v1.2 adds the `matrix` layout and the fields marked new; the schema's comments are the reference):

| Field                     | Meaning                                                                                                                                                                                                                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout: list`            | one price per row: `columns.key`, `columns.price`, optional `unit`, `thickness`, `glassType`; new: `pricePattern` (the price is the regex's first group in the cell, for `3.29 per sq ft`) and a table `priceUnit`                                                                                       |
| `layout: grid`            | rows are thicknesses, `valueColumns` are glass types                                                                                                                                                                                                                                                     |
| `layout: matrix` (new)    | `rowKey` names each row's item (through `keyMap`); `valueColumns` maps each value column's header to a key suffix. With `thicknessColumn` the row carries the thickness; without it each column header is the thickness or a band (`3-6mm` keys on 6 mm). Blank cells are not offered: no line, no error |
| columns                   | by header text, or by position `#0`, `#1`, … where a section has no header row                                                                                                                                                                                                                           |
| `priceUnit`               | new `per_linin` (stored per lin ft, × 12, exact)                                                                                                                                                                                                                                                         |
| `notAvailable` (new)      | regex for cells that mean "ask the supplier" (default `^n/?a$`; e.g. `^(n/?a                                                                                                                                                                                                                             | quote)$`): `NOT_AVAILABLE`, never $0 |
| `pdfRowTolerancePt` (new) | text within this many points of a baseline is on that row (default 2)                                                                                                                                                                                                                                    |
| `pdfSpanColumns` (new)    | PDF columns with merged cells: between two painted rules that cross the column, one label is copied onto every row (a thickness spanning its glass rows)                                                                                                                                                 |

## Imports: upload → preview → commit or discard

| Route                               | Request                                      | Response                                                                                                                     |
| ----------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `POST /catalog/imports`             | multipart: `profileId` and `file` (≤ 10 MiB) | `201 ImportRunDto` (`status: previewed`) · `200` the same run when this file was already previewed with this profile version |
| `GET /catalog/imports`              |                                              | `200 ImportRunSummaryDto[]`, newest first (the history)                                                                      |
| `POST /catalog/imports/:id/commit`  | optional `{ effectiveFrom: "YYYY-MM-DD" }`   | `201 CommitResultDto` (a new active version) · `200` the active version when the run changes nothing · `409 CONFLICT`        |
| `POST /catalog/imports/:id/discard` |                                              | `204` · `409 CONFLICT` (not `previewed`)                                                                                     |

- **Upload** parses the file in the CPU pool with the profile and diffs the result against the supplier's active price book. The run stores the parsed lines, so commit writes exactly what the preview showed.
- **Row errors** never fail the upload. Each names its `table` (0-based: the CSV, an XLSX sheet or a PDF page), `sheet` or `page` when there is one, the 1-based `sourceRow` in that file, sheet or page, a `code` (`BAD_PRICE`, `UNKNOWN_UNIT`, `DUPLICATE_KEY`, `DISCONTINUED`, `BAD_THICKNESS`, `NOT_AVAILABLE`, `MISSING_KEY`) and a `message`.
- **Diff:** `changed[].suspicious` is true when a price moved more than 50%, went to or from zero, or changed unit. `pctBp` is the change in basis points.
- **Idempotent:** the file is stored content-addressed (`sha256`). Uploading the same bytes with the same profile version while that run is still `previewed` returns that run. Committing a run whose diff is empty (no added, removed or changed lines, same minimum billable area) creates no version: it marks the run `committed` and answers `200` with the active version.
- **Dated:** `effectiveFrom` is the date printed on the supplier's sheet; the new book takes it (UTC midnight), or the commit time without it. Quotes warn `PRICE_BOOK_STALE` when it is old (sales.md v1.2).
- **Commit** is one transaction: it checks the run is still `previewed` and that the supplier's active version is still the one the preview diffed against, retires that version, writes the new `active` version with its lines, and writes the audit entry `pricebook.commit`.
- **From the shell:** `openglazier import-price-sheet --supplier <name> --profile <profile.json> [--effective-from YYYY-MM-DD] [--commit] <sheet-file>` runs this same upload and commit for the owner, without the web wizard (`docs/ops/README.md`).
  - It finds or creates the supplier (kind `glass`) by exact name.
  - It saves the profile JSON as the import profile of the same name. The JSON is validated like `POST /catalog/import-profiles`, and a changed profile bumps `version`.
  - It previews and prints the line counts, the suspicious changes and the row errors by `code`. Only with `--commit` does it commit (audit `pricebook.commit`, with no actor).
  - Errors print `<code>: <message>`, plus `<path>: <message>` for each invalid field, and exit 1. Bad arguments print the usage and exit 2.

| Status | `code`              | When                                                                                                         |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `400`  | `VALIDATION_FAILED` | `file` or `profileId` missing (`errors[].path` names it); `profile` is not valid JSON or not a valid profile |
| `404`  | `NOT_FOUND`         | unknown `profileId` or run                                                                                   |
| `409`  | `CONFLICT`          | commit or discard of a run that is not `previewed`; commit after the active version changed (upload again)   |
| `413`  | `REQUEST_REJECTED`  | the file is over 10 MiB                                                                                      |
| `422`  | `HEADER_NOT_FOUND`  | no row of the sheet matches a profile table's `headerMatch`                                                  |
| `422`  | `COLUMN_NOT_FOUND`  | the header row lacks a column the profile names (a renamed supplier column); nothing is stored               |
| `422`  | `SHEET_UNREADABLE`  | the file is corrupt, not the profile's `source` format, or over the row, sheet or page caps                  |
| `422`  | `CPU_TIMEOUT`       | parsing took longer than 20 s                                                                                |

Parsing is inline in the request (in the CPU pool, so the event loop stays free), not a background job: the sheets are capped at 10 MiB and 20 000 rows, and the four SYNTHETIC fixtures parse in well under 2 s. A pg-boss job with progress polling replaces it if real sheets take longer.

## Changelog

- v1 (2026-12-23): first version.
- v1.1 (2026-12-23): item categories.
- v1.2 (2026-12-23): profile `matrix` layout, `notAvailable`, `per_linin`, `pricePattern`, positional `#n` columns, table `priceUnit`, `pdfRowTolerancePt`, `pdfSpanColumns`; band and family keys; commit `effectiveFrom`.
- v1.4 (Phase 11): `onHand` also moves with receiving and stock use, which bump the item's `version`, so a form opened before them gets `409 CONFLICT`.
- v1.3 (2026-12-23): `POST /catalog/price-books/:id/retire` and `/restore`; SAMPLE suppliers (`SAMPLE – ` names) lose every key a real book prices.
