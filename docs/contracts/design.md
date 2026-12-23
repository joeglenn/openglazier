# Design API contract (v1)

Owner: the design context (`apps/api/src/modules/design`). Zod mirror: `packages/contracts/src/design.ts`. Every route needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`. Lengths are integer ticks (1/8128").

## Model

A design is one module's input plus the server's result for it.

| Field                    | Type                         | Notes                                                                                                                                                                                                    |
| ------------------------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | uuid                         |                                                                                                                                                                                                          |
| `version`                | int ≥ 0                      | Starts at 0 and goes up by 1 on every stored change. Send it back on `PUT`.                                                                                                                              |
| `moduleId`               | `"test-panel"` \| `"shower"` | Each later designer adds its id.                                                                                                                                                                         |
| `moduleVersion`          | int ≥ 1                      | The module version that produced `result`.                                                                                                                                                               |
| `rules`                  | RuleSet                      | The rule set **snapshotted when the design was created**. Every later solve uses it, so a change to the defaults never moves a saved design. Solve in the browser with these rules to get the same hash. |
| `input`                  | object                       | Module-specific. An input the module's schema rejects is still stored; `result.diagnostics` then holds one `INPUT_INVALID` error per problem.                                                            |
| `result`                 | DesignResult                 | `{ panels, hardware, labour, diagnostics, scene, plan }` from `@openglazier/core/design-engine`.                                                                                                         |
| `resultHash`             | 16 hex chars                 | FNV-1a 64-bit over the canonical JSON of `result`.                                                                                                                                                       |
| `createdAt`, `updatedAt` | ISO 8601                     |                                                                                                                                                                                                          |
| `clientHashMatches`      | boolean?                     | Only on a write that sent `clientHash`.                                                                                                                                                                  |

Every stored version also lands in the append-only `design_revisions` table (version, module version, input, hash).

## Hash parity

The browser solves live in a Web Worker; the server solves again in its CpuPool, and **the server's result is the one stored**. A write may send `clientHash`, the browser's `resultHash`. The server solves with the design's `rules` and, until designs snapshot the catalogue, the SYNTHETIC generic shower hardware (`GENERIC_SHOWER_CATALOG` in `@openglazier/core/design-modules`); the browser must use the same to match. The answer then carries `clientHashMatches`. On `false` the server logs a warning (design id, module, both hashes), and the client should show the server's `result`.

## Routes

| Route                              | Request                                | Response                                                                                                                                                                                                         |
| ---------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/designs`                | `{ moduleId, input, clientHash? }`     | `201` Design (version 0) · `422 DESIGN_TIMEOUT`                                                                                                                                                                  |
| `GET /api/designs`                 |                                        | `200 [{ id, version, moduleId, moduleVersion, resultHash, updatedAt }]`, newest first                                                                                                                            |
| `GET /api/designs/:id`             |                                        | `200` Design · `404 NOT_FOUND`                                                                                                                                                                                   |
| `PUT /api/designs/:id`             | `{ version, input, clientHash? }`      | `200` Design (version + 1) · `409 CONFLICT` when `version` is not the stored one · `404` · `422 DESIGN_TIMEOUT`                                                                                                  |
| `POST /api/designs/:id/solve`      | `{ clientHash? }` (send `{}` for none) | `200` Design. Re-solves the stored input with the design's rules; it stores (version + 1) only when the hash or module version changed. `409 CONFLICT` if a `PUT` lands meanwhile · `404` · `422 DESIGN_TIMEOUT` |
| `GET /api/designs/:id/drawing.svg` | `?panel=<panel id>` (default: first)   | `200 image/svg+xml` shop drawing of the stored result, in the company's units · `404` (no such panel)                                                                                                            |
| `GET /api/designs/:id/drawing.dxf` |                                        | `200 application/dxf` (attachment), DXF R2000 of every panel, finished size                                                                                                                                      |

`:id` must be a uuid (else `400 VALIDATION_FAILED`). A solve or drawing runs in the CpuPool with a 5 s limit: a solve over it is `422 DESIGN_TIMEOUT`, a drawing over it `422 CPU_TIMEOUT`. The `409` problem says "This design was changed on another device"; reload with `GET` and reapply.
