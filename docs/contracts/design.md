# Design API contract (v1.5)

Owner: the design context (`apps/api/src/modules/design`). Zod mirror: `packages/contracts/src/design.ts`. Every route needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`. Lengths are integer ticks (1/8128").

## Model

A design is one module's input plus the server's result for it.

| Field                    | Type                                                                          | Notes                                                                                                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                     | uuid                                                                          |                                                                                                                                                                                                              |
| `name`                   | string, 1–120 chars                                                           | The owner's name for it, trimmed. Default `"Untitled design"`. (v1.1)                                                                                                                                        |
| `version`                | int ≥ 0                                                                       | Starts at 0 and goes up by 1 on every stored change. Send it back on `PUT`.                                                                                                                                  |
| `moduleId`               | `"test-panel"` \| `"shower"` \| `"flat-glass"` \| `"entrance"` \| `"railing"` | Each later designer adds its id; `"flat-glass"` since v1.2, `"entrance"` (frameless entrances, storefronts and partitions) since v1.3, `"railing"` (glass railings, balustrades and pool fences) since v1.4. |
| `moduleVersion`          | int ≥ 1                                                                       | The module version that produced `result`.                                                                                                                                                                   |
| `rules`                  | RuleSet                                                                       | The rule set **snapshotted when the design was created**. Every later solve uses it, so a change to the defaults never moves a saved design. Solve in the browser with these rules to get the same hash.     |
| `input`                  | object                                                                        | Module-specific. An input the module's schema rejects is still stored; `result.diagnostics` then holds one `INPUT_INVALID` error per problem.                                                                |
| `result`                 | DesignResult                                                                  | `{ panels, hardware, labour, diagnostics, scene, plan }` from `@openglazier/core/design-engine`.                                                                                                             |
| `resultHash`             | 16 hex chars                                                                  | FNV-1a 64-bit over the canonical JSON of `result`.                                                                                                                                                           |
| `price`                  | PriceSummary                                                                  | The server's price of `result` from the design's **pinned price books**; see [Price](#price-v11). (v1.1)                                                                                                     |
| `isTemplate`             | boolean                                                                       | A saved template (v1.5): created with `isTemplate: true`, listed only by `GET /api/designs?templates=true` and offered in the template picker beside the built-in templates. It never changes after creation.                                                                                          |
| `installNotes`           | string, 0–4000 chars                                                          | Free text for the installers, printed on the install sheet (v1.5). Default `""`.                                                                                                                             |
| `createdAt`, `updatedAt` | ISO 8601                                                                      |                                                                                                                                                                                                              |
| `clientHashMatches`      | boolean?                                                                      | Only on a write that sent `clientHash`.                                                                                                                                                                      |

Every stored version also lands in the append-only `design_revisions` table (version, module version, input, hash).

## Price (v1.1)

A new design snapshots every supplier's **active** price book (like `rules`), and every later price of it uses that snapshot, so importing a new book never moves a saved design's price. With no active book the snapshot is the SYNTHETIC SAMPLE book (it prices the generic shower hardware and common glass), and `price.diagnostics` carries a `CATALOG_SAMPLE` info. Designs saved before v1.1 have no snapshot and are priced as SAMPLE. The books are merged into one (the oldest supplier's line wins a key both price). The markup strategy, minimum margin and labour rate are the active (SYNTHETIC) defaults until Settings edits them.

| Field         | Type              | Notes                                                                                                                           |
| ------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `cost`        | Money `{ cents }` | Glass (billable area), processes, hardware and labour, each line rounded half-up once.                                          |
| `sell`        | Money `{ cents }` | After the strategy.                                                                                                             |
| `marginBp`    | integer string    | (sell − cost) / sell in basis points.                                                                                           |
| `warnings`    | array             | `{ code: "MISSING_PRICE", key }` per glass, process or SKU key the books lack; `{ code: "MARGIN_BELOW_MIN", marginBp, minBp }`. |
| `diagnostics` | Diagnostic[]      | `CATALOG_SAMPLE` (info); `PRICE_FAILED` (error) when a book line cannot price the design (cost and sell are then 0).            |

Keys follow `toPricingInput` in `packages/pricing`: glass `<type>|<thicknessTicks>`, `edge:<kind>` with the cut outline's length, `hole:upto-1in` / `hole:1in-2in` / `hole:over-2in`, `notch:<id stem>` (`notch:knee-wall`), `cutout:<defId>`, `clip:corner`, hardware by SKU (a lin-ft SKU buys whole feet of each cut piece); a hardware line with a `finish` buys `<sku>|<finish>` when the books price that key, else the plain SKU.

## Hash parity

The browser solves live in a Web Worker; the server solves again in its CpuPool, and **the server's result is the one stored**. A write may send `clientHash`, the browser's `resultHash`. The server solves with the design's `rules` and, until hardware styles come from the catalogue, the SYNTHETIC generic shower hardware (`GENERIC_SHOWER_CATALOG` in `@openglazier/core/design-modules`); the browser must use the same to match. The answer then carries `clientHashMatches`. On `false` the server logs a warning (design id, module, both hashes), and the client should show the server's `result`.

## Routes

| Route                              | Request                                                         | Response                                                                                                                                                                                                         |
| ---------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/designs`                | `{ moduleId, name?, input, isTemplate?, installNotes?, clientHash? }` | `201` Design (version 0) · `400` (`moduleId` not registered yet, v1.3) · `422 DESIGN_TIMEOUT`                                                                                                                    |
| `GET /api/designs`                 | `?templates=true\|false` (default `false`)                       | `200 [{ id, version, name, moduleId, moduleVersion, isTemplate, resultHash, updatedAt, sell }]`, newest first: the saved templates with `templates=true`, else the designs. Any other value is `400`                                                                                                                |
| `GET /api/designs/:id`             |                                                                 | `200` Design · `404 NOT_FOUND`                                                                                                                                                                                   |
| `PUT /api/designs/:id`             | `{ version, name?, input, installNotes?, clientHash? }` (no `name` / `installNotes`: unchanged) | `200` Design (version + 1) · `409 CONFLICT` when `version` is not the stored one · `404` · `422 DESIGN_TIMEOUT`                                                                                                  |
| `POST /api/designs/:id/solve`      | `{ clientHash? }` (send `{}` for none)                          | `200` Design. Re-solves the stored input with the design's rules; it stores (version + 1) only when the hash or module version changed. `409 CONFLICT` if a `PUT` lands meanwhile · `404` · `422 DESIGN_TIMEOUT` |
| `GET /api/designs/:id/drawing.svg` | `?panel=<panel id>` (default: first)                            | `200 image/svg+xml` shop drawing of the stored result, in the company's units · `404` (no such panel)                                                                                                            |
| `GET /api/designs/:id/install-sheet.pdf` | | `200 application/pdf` (inline): the install sheet (v1.5) — the job the design was last added to (or "Not on a job yet"), `installNotes`, elevation and plan, finished glass sizes, hardware with quantities and finish (no prices), and each fitting's position on its glass. Served by the sales context, which knows the job · `404` |
| `GET /api/designs/:id/drawing.dxf` |                                                                 | `200 application/dxf` (attachment), DXF R2000 of every panel, finished size                                                                                                                                      |

`:id` must be a uuid (else `400 VALIDATION_FAILED`). A solve or drawing runs in the CpuPool with a 5 s limit: a solve over it is `422 DESIGN_TIMEOUT`, a drawing over it `422 CPU_TIMEOUT`. The `409` problem says "This design was changed on another device"; reload with `GET` and reapply.

## Changelog

- v1.5: saved templates (`isTemplate` on create, `GET /api/designs?templates=true`) and `installNotes`; migration `0008b_design_templates`.
- v1.4: `moduleId` `"railing"`. Until the railing module is registered, creating one is `400` on `moduleId`.
- v1.3: `moduleId` `"entrance"`. Until the entrance module is registered, creating one is `400` on `moduleId`.
- v1.2: `moduleId` `"flat-glass"` ([flat-glass.md](./flat-glass.md)); new designs snapshot `DESIGN_DEFAULT_RULES` (the engine defaults plus every module's namespaced params), which solves shower designs to the same hashes as before.
- v1.1: `name` (create, update, list), `price` on every design and `sell` on list rows, price books pinned at creation, `CATALOG_SAMPLE`; shower module version 2 (knee-wall clamps).
- v1: first version.
