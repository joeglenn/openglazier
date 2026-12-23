# Flat-glass API contract (v1)

Owner: the flat-glass context (`apps/api/src/modules/flat-glass`). Zod mirror: `packages/contracts/src/flat-glass.ts`. Every route needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`. Lengths are integer ticks (1/8128").

Flat-glass designs themselves are ordinary designs: `POST /api/designs` with `moduleId: "flat-glass"` ([design.md](./design.md) v1.2).

## DXF import profiles

A profile says how to read a DXF: units, which layers are outlines, holes, cut-outs or ignored, the join and corner tolerances, and the glass and edgework of the pieces it makes. It is `DxfImportProfile` in `packages/render` (`src/dxf/read/profile.ts`); every field has a default, so `{}` is a valid profile. The built-in profiles (`OPENGLAZIER_DXF_PROFILE`, `LASER_MEASURE_PROFILE`) are code constants the web imports from render; only the owner's saved profiles live here.

`DxfImportProfileDto = { id, version, name, profile }`; `profile` is stored with its defaults filled in.

## Panel library (spec D3)

One reusable flat-glass `Piece` (`packages/core`, `design-modules/flat-glass/schema.ts`) per item, with its shape, glass, edgework, holes and cut-outs. `PanelLibraryItemDto = { id, version, name, piece }`; `piece` is stored with its defaults filled in.

## Routes

| Route                                 | Request                                                    | Response                                                                    |
| ------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `GET /api/dxf-import-profiles`        |                                                            | `200 DxfImportProfileDto[]`, by name                                        |
| `POST /api/dxf-import-profiles`       | `{ name, profile }`                                        | `201` · `400` (paths under `profile.`) · `409 CONFLICT` (name taken)        |
| `PUT /api/dxf-import-profiles/:id`    | `{ name, profile, version }`                               | `200` (version + 1) · `400` · `404` · `409` (stale `version` or name taken) |
| `DELETE /api/dxf-import-profiles/:id` |                                                            | `204` · `404`                                                               |
| `GET /api/panel-library`              |                                                            | `200 PanelLibraryItemDto[]`, by name                                        |
| `POST /api/panel-library`             | `{ name, piece }`                                          | `201` · `400` (paths under `piece.`) · `409`                                |
| `PUT /api/panel-library/:id`          | `{ name, piece, version }`                                 | `200` (version + 1) · `400` · `404` · `409`                                 |
| `DELETE /api/panel-library/:id`       |                                                            | `204` · `404`                                                               |
| `POST /api/dxf-imports/preview`       | multipart: `file` (≤ 10 MiB), `profile` (the profile JSON) | `200 DxfPreviewDto` · `400` · `413` · `422 DXF_*` · `422 CPU_TIMEOUT`       |

`:id` must be a uuid (else `400 VALIDATION_FAILED`).

## Preview

The preview is stateless: the server stores the upload once (its key is the sha256 of the bytes), reads it with the profile and, when it found pieces and no error, solves the flat-glass input it made. "Create design" is then `POST /api/designs { moduleId: "flat-glass", input }` with the preview's `input`, which keeps the file as `input.source`.

```ts
DxfPreviewDto = {
  source: { fileKey: string; fileName: string };
  units: { declared: Unit | null; used: Unit | null }; // Unit = 'in' | 'ft' | 'mm' | 'cm' | 'm'
  layers: { name; role: 'outline' | 'holes' | 'cutouts' | 'ignore'; entities: Record<type, count> }[];
  pieces: { outer: Ring; cutouts: Ring[]; holes: { center; diameterTicks }[] }[]; // each re-origined to (0,0)
  diagnostics: Diagnostic[]; // DXF_* per entity or loop, e.g. DXF_UNITS_UNKNOWN, DXF_OPEN_LOOP, DXF_CORNER_EXTENDED
  input: FlatGlassInput | null; // null when there are no pieces or any error diagnostic
  result: DesignResult | null;
  resultHash: string | null; // equals the hash POST /api/designs stores for `input`
};
```

- A file that cannot be read at all is a `422` problem with its code: `DXF_EMPTY`, `DXF_IS_DWG`, `DXF_BINARY_UNSUPPORTED`, `DXF_CORRUPT`, `DXF_TOO_BIG` or `DXF_BLOCK_RECURSION`.
- A file that reads but has per-entity errors (for example only a vertical plane, or units that must be chosen) is a `200` whose `diagnostics` say what to fix and whose `input` is null.
- No `file`, an empty file or no `profile` is `400` at that field; a `profile` that is not JSON or not a valid profile is `400` at `profile` / `profile.<field>`. A file over 10 MiB is `413` before it is read.
- Reading and solving run in the CpuPool with a 5 s limit; over it is `422 CPU_TIMEOUT`.

## Changelog

- v1: DXF import profiles, panel library, DXF preview.
