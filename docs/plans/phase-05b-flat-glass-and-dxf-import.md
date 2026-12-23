# Phase 5b: Flat-glass designer and DXF importer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the owner designs flat glass (lites, shapes, custom polygons with arcs, mirrors, tabletops, shelves, sneeze guards, replacement glass) and glass/mirror walls and backsplashes split into panels with outlet cutouts, and turns a Flexijet or Prodim Proliner DXF into a flat-glass design through a preview with diagnostics.

**Architecture:** a `flat-glass` design module in `packages/core/src/design-modules/flat-glass/` with two input modes, `pieces` and `wall`, built like the shower module (pure stages, integer results, pinned template hashes). A DXF reader in `packages/render/src/dxf/read/` (our own group-code reader, not `dxf-parser`) turns LWPOLYLINE, POLYLINE, LINE, ARC, CIRCLE, SPLINE and INSERT into closed loops, maps layers to roles through a `DxfImportProfile`, and returns `ImportedPiece`s that map 1:1 onto flat-glass `custom` pieces. The api runs reader + solve in one CpuPool task behind `POST /api/dxf-imports/preview`; the design is then created through the existing `POST /api/designs`.

**Tech Stack:** TypeScript strict, zod 4, clipper2-ts, Vitest + fast-check, Fastify 5 + `@fastify/multipart`, Prisma, Piscina, React 19 + Mantine + TanStack, three.js (existing viewer), Playwright. ezdxf 1.4.5 (Python, in Docker locally and in CI) as the independent DXF reader. No new npm dependencies.

**Spec:** [`docs/spec.md`](../spec.md) rows D1, D3, D8, D17 (flat-glass 3D) and O11; §2.6 (design engine), §4 (CpuPool), §5 (errors), §7 (testing), §10 IN-3. Roadmap: [Phase 5](../roadmap.md#phase-5-crm-jobs-quotes-portal-diary-flat-glass-dxf-importer). The CRM, jobs, quotes, portal and diary half of Phase 5 (and D20, A9) is the sibling plan 05a; nothing here touches it.

**Base:** `origin/main` at `193cbcc` or later (Phases 1–4 merged: the shower module, `SHOWER_DEFAULT_RULES` as the api's active rules, `GENERIC_SHOWER_CATALOG`, `designApi` and the MSW design mock in the web).

## Global Constraints

- Lengths are integer ticks of 1/8128" (`TICKS_PER_INCH = 8128`, `TICKS_PER_MM = 320`). A computed length enters a result only through `toTicks(v, 'down' | 'up' | 'nearest')`: glass rounds `down`, clearances and cut-outs round `up`.
- `resultHash` must be equal in every JS engine. Solve code uses only `+ − × ÷` and `Math.sqrt` (no `Math.sin/cos/tan/atan/atan2/hypot/pow/exp/log`). Results hold integers only, except `bulge` values and the scene `transform` inches (pure translations, ticks ÷ 8128).
- Module input schemas cap every coordinate and size at `MAX_COORD_TICKS` (100 ft).
- Design diagnostics, never exceptions, for user input (§5). Whole-file DXF failures are typed: `DxfReadError(code)` in render → `DomainError(code)` → `422` problem+json.
- Every SYNTHETIC value is labelled `SYNTHETIC` with a `TODO(real-data)`; real Flexijet exports become fixtures when the owner sends them (spec §10 IN-3).
- The repo is public: fixture files and docs name no person, host or address.
- Gate: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build`. Coverage ≥ 90% on `packages/core`.
- Root files touched (integrator-owned, smallest edit, call out in the report): `.github/workflows/ci.yml` (one step), `apps/api/prisma/schema.prisma` (one contiguous block), `apps/api/src/app.ts` (2 lines), `apps/api/src/contract.test.ts` (one contiguous block), `apps/web/src/router.tsx` (2 routes), `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts` (one handler list each), `docs/roadmap.md` (one line).
- Migration: `0006_flat_glass` (05a takes `0005`; the integrator confirms the number at dispatch).

## Review Focus

1. **A Flexijet export in mm with no `$INSUNITS`** (FlexiCAD is a metric German product; the shower export never states units in its docs). Reading it as inches turns a 2438 mm wall into a 203 ft one. Expected: `DXF_UNITS_UNKNOWN` blocks the import until the owner picks units; never a guess. Test in Task 7.
2. **A FlexiCAD export of a vertical plane without "Turn all elements to horizontal" + "Project elements to Z=0"**. Expected: `DXF_NOT_FLAT`, whose message names those two export options, never a squashed shape. Test in Task 5.
3. **Corners that don't quite meet.** FlexiCAD's shower workflow measures every side of a glass element as its own polyline and exports one straightened line per edge. Expected: ends within the join tolerance are joined; ends within `extendCornersTicks` of the two edges' intersection are extended to it with a `DXF_CORNER_EXTENDED` warning; anything else is `DXF_OPEN_LOOP` naming the point and the gap. Test in Task 7.
4. **Mirrored geometry**: Proliner's "Reverse Extrusion Direction" (OCS normal 0,0,−1) and INSERTs with a negative scale. Expected: holes land on the correct side. A mirrored hole is drilled on the wrong side of tempered glass, which is scrap. Test in Task 5.
5. **An outlet on a panel joint, or too close to a panel edge, in a mirror wall or backsplash.** Expected: `OUTLET_ON_JOINT` or `CUTOUT_TOO_CLOSE_TO_EDGE`, never a sliver of glass between the cut-out and the edge. Test in Task 3.

---

## What the laser measures export (research, cited)

The owner's device is a Flexijet. Prodim Proliner is the other common glass-templating device. Neither vendor publishes a DXF entity list, so the importer accepts every entity they can plausibly write. Sample exports from the owner (IN-3) replace these assumptions.

- **Flexijet (FlexiCAD / Flexijet Stone):** exports DXF or DWG with a selectable file version. Options: a layer for all dimensions and a layer for all text; layer names converted to numbers; layers assigned per pen colour; explode blocks, polylines and texts; points exported as blocks or as points, or "converts points to circles"; "Turn all elements to horizontal" and "Project elements to Z=0" for 2D output, which also tiles the elements side by side. Layers are FlexiCAD folders, so the user names them. Source: [Flexijet Stone manual, "Exporting files"](https://www.manula.com/manuals/flexijet/flexijet-stone/4/en/topic/exporting-files). An older version offers "Scale from mm to inch" on export: [Flexijet Stone v1, "Exporting files"](https://www.manula.com/manuals/flexijet/flexijet-stone/1/en/topic/exporting-files).
  - FlexiCAD 4's **Shower module** (4.0.4.1, 2025) straightens each measured edge into one line and exports "only the straightened lines" and the lines defined as export edges, "ideal for transferring data to the Smart Glazier software". 4.2.1 (Feb 2026) exports to layers by pen colour/style. Source: [FlexiCAD update info](https://www.flexijet.info/en/products/flexicad4-measurement-software/flexicad-update-info/).
  - In the shower workflow every measurable side of a glass element is its own polyline, measured clockwise, with an "extend element edge" step. Only the blue export lines go into the DXF. Source: [FlexiCAD manual §17 (German), "Dusche messen" / "Export – Dusche"](https://www.manula.com/manuals/flexijet/flexicad3/2/de/topic/export-dusche) (full PDF: <https://www.manula.com/manuals/flexijet/flexicad3/2/de/pdf>).
  - Curves measured as splines can be "exploded" into line segments and tangential arcs for CNC. Source: [Flexijet 3D brochure (EN/RU)](https://yarkamen-m.ru/wa-data/public/shop/products/45/87/48745/attachments/Flexijet%203D%20%d0%be%d0%bf%d0%b8%d1%81%d0%b0%d0%bd%d0%b8%d0%b5.pdf).
- **Prodim Proliner (5.x):** the native measurement file is **PRL8** (not readable here; the owner exports DXF). DXF settings:
  - Output: Contours (interpolated lines), Machine Origin, Raw Lines (raw 3D points), Z-coordinates, Level symbol, Leap points.
  - Format: **Lines & Arcs**, **2D Polylines** or **3D Polylines**. Type: Standard or Compatibility (2D only). Advanced: **Reverse Extrusion Direction**.
  - Units are set to mm or inches on the device. Layers are made on the remote (hold button 3). Machine-specific DXFs come from Prodim Factory.
  - Source: [Proliner 5.X user manual §2.4, §5](https://www.prodim-systems.it/wp-content/uploads/sites/5/PROLINER-USER-MANUAL-5X-EN.pdf). Prodim Factory exports the whole measurement, all sketches together, or each sketch as its own DXF: [Prodim Factory manual (DE) §4](https://www.prodim-systems.com/wp-content/uploads/Prodim-Manual-Factory-Software-DE.pdf).
- **Consequences for the importer:** LINE+ARC chains and LWPOLYLINE/POLYLINE (2D, and 3D when flat) are the main inputs. SPLINE appears when it is not exploded. INSERT appears when blocks are not exploded (measurement points as blocks). Tiny CIRCLEs appear when points become circles. The OCS normal may be (0,0,−1). Units may be absent. Layer names are free text, so the importer needs profiles. Multiple outlines in one file are normal (tiled elements, one sketch per pane).
- **Our own output** (checked with ezdxf 1.4.5 in Docker on the dev box): `writeDxf` R2000 output opens with `ezdxf.readfile` and has 0 audit errors. `recover` makes one fix, code 110 "invalid table head handle in table LAYER", because the writer emits no handles (its documented shortcut). Task 8 turns this into a CI check.

## Decisions

- **Own group-code reader, not `dxf-parser`.** `dxf-parser` 1.1.2 (installed as a render devDependency) drops CIRCLE's extrusion (group 210–230), so a mirrored hole would be read on the wrong side (Review Focus 4). It also logs to `console`, gives no line numbers, and needs a CJS type cast. The reader is a pair tokenizer plus about eight small entity extractors. `dxf-parser` stays the test-only independent reader in `writer.test.ts`.
- **SPLINE: approximate, don't reject.** NURBS (rational, any degree) are evaluated with de Boor and flattened by bisection until every chord sags ≤ 127 ticks (1/64", `ARC_TOLERANCE_TICKS`), with a `DXF_SPLINE_APPROXIMATED` warning. Rejecting would block unexploded Flexijet curves. A spline with fit points only (no control points) is `DXF_SPLINE_UNSUPPORTED`, and its loop then reports open.
- **Imported cut-outs and outlets become `Panel.shape.holes` rings, not `cutout` features.** Server SVG/DXF/3D draw shape holes with no catalogue, so a fabricator never gets a DXF missing a cut-out. Drilled holes stay `hole` features (validated by the existing hole rules). `shortcut: no cutout library lookup in flat-glass; resolve catalog cutout defs into rings when the designers snapshot the catalogue.`
- **Preview is stateless.** The upload is stored once in ObjectStorage (sha256 key) and its key travels in the design input as `source`. "Create design" is the existing `POST /api/designs`. No import-runs table.
- **Built-in DXF profiles are code constants** (`OPENGLAZIER_DXF_PROFILE`, `LASER_MEASURE_PROFILE`). Saved profiles live in `dxf_import_profiles`. No seed data.
- **One active rule set for every module:** `DESIGN_DEFAULT_RULES` = the engine defaults + shower params/deductions + flat-glass params. Params are namespaced (`flat.*`), so the browser solving with `FLAT_DEFAULT_RULES` and the server solving with the merged set give the same result and hash.
- **Panel library (D3)** stores one flat-glass `Piece` per row. That is enough to reuse a panel with its edgework, holes and cut-outs across jobs.
- Skipped (not asked, or later): notch/corner-clip editing in the web form (they come from JSON or DXF), mirror-clip 3D fittings, ELLIPSE/HATCH/3DFACE, DWG and binary DXF, PRL8, out-of-level walls in wall mode (draw them as a custom piece instead), cutout-library lookups.

## File structure

| File                                                                           | Responsibility                                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `packages/core/src/design-modules/flat-glass/schema.ts`                        | `FlatGlassInput`, `Piece`, `WallInput`, `RingInput`, `CutoutInput`, `ImportedPiece` (zod + types) |
| `…/flat-glass/rules.ts`                                                        | `FLAT_DEFAULT_RULES` (SYNTHETIC `flat.*` params)                                                  |
| `…/flat-glass/shapes.ts`                                                       | shape library → `Shape`, `roundedRect`, `exactBbox` (sqrt-only arc extremes)                      |
| `…/flat-glass/pieces.ts`                                                       | pieces mode → panels, BOM, labour, diagnostics                                                    |
| `…/flat-glass/cutouts.ts`                                                      | cut-outs into `shape.holes` and their diagnostics (outside, overlap, too close to the edge)       |
| `…/flat-glass/wall.ts`                                                         | wall mode: split, joints, outlets, sum check, clips / J-channel                                   |
| `…/flat-glass/scene.ts`, `templates.ts`, `module.ts`, `import.ts`              | scene + plan; nine templates; assembly; `flatInputFromImport`                                     |
| `…/flat-glass/__golden__/flat-glass.json`                                      | `{ version, hashes }`                                                                             |
| `packages/core/src/design-modules/rules.ts`                                    | `DESIGN_DEFAULT_RULES`                                                                            |
| `packages/core/src/design-modules/{registry.ts,index.ts}`                      | register `flat-glass`; exports                                                                    |
| `packages/render/src/dxf/read/groups.ts`                                       | bytes-safe text → `(code, value, line)` pairs, sections, caps, sniffing (DWG, binary)             |
| `…/dxf/read/entities.ts`                                                       | entities → `Path`s in drawing units: OCS, INSERT explode, POLYLINE/VERTEX, flatness               |
| `…/dxf/read/spline.ts`                                                         | NURBS flattening                                                                                  |
| `…/dxf/read/loops.ts`                                                          | ticks, endpoint join, corner extension, loop walk                                                 |
| `…/dxf/read/pieces.ts`                                                         | nesting by containment → `ImportedPiece[]`, re-origin, checks                                     |
| `…/dxf/read/profile.ts`, `errors.ts`, `index.ts`                               | `DxfImportProfile` zod + built-ins; `DxfReadError`; `readDxf`                                     |
| `packages/render/src/dxf/__golden__/flat-*.dxf`                                | DXF goldens of three flat-glass templates (ezdxf-audited)                                         |
| `fixtures/dxf/*.dxf`, `fixtures/dxf/README.md`                                 | SYNTHETIC inputs written by ezdxf (an independent writer), with spot-check values                 |
| `scripts/dxf/make-fixtures.py`, `scripts/dxf/audit.py`, `scripts/dxf-audit.sh` | regenerate fixtures; audit our DXFs with ezdxf (Docker locally, venv in CI)                       |
| `apps/api/prisma/migrations/0006_flat_glass/migration.sql`                     | `dxf_import_profiles`, `panel_library`                                                            |
| `apps/api/src/modules/flat-glass/{routes.ts,service.ts}`                       | profiles CRUD, panel-library CRUD, DXF preview                                                    |
| `apps/api/src/modules/flat-glass/flat-glass.test.ts`                           | named api tests                                                                                   |
| `apps/api/src/shared/cpu/tasks.ts`                                             | `dxf.import` task                                                                                 |
| `docs/contracts/flat-glass.md`, `packages/contracts/src/flat-glass.ts`         | contract v1 + zod mirror                                                                          |
| `apps/web/src/features/design/{FlatGlassDesignerPage.tsx,flat-form.ts}`        | the designer                                                                                      |
| `apps/web/src/features/design/{DxfImportPage.tsx,flat-api.ts}`                 | the import wizard and its api calls                                                               |
| `apps/web/src/mocks/flat-glass-handlers.ts`                                    | MSW mock of `flat-glass.md`                                                                       |
| `apps/web/e2e/flat-glass.spec.ts`                                              | designer + import e2e; flat templates added to `shower-parity.spec.ts`'s engine loop              |

## Parallel lanes

Lanes touch disjoint files. A task starts when the tasks in "Needs" are merged into the lane's branch (or cherry-picked).

| Lane                 | Tasks         | Files                                                                                 | Needs                                                                                                | Agent-h |
| -------------------- | ------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------- |
| A: flat-glass solver | 1 → 2 → 3 → 4 | `packages/core/src/design-modules/{flat-glass/,rules.ts,registry.ts,index.ts}`        | —                                                                                                    | 2.0     |
| B: DXF reader        | 5 → 6 → 7 → 8 | `packages/render/src/dxf/read/`, `fixtures/dxf/`, `scripts/dxf/`, CI step             | 7 needs Task 1 (types only); 8 needs Task 4                                                          | 1.8     |
| C: api               | 9, then 10    | `apps/api/**`, `packages/contracts/src/flat-glass.ts`, `docs/contracts/flat-glass.md` | 9: none; 10: Tasks 4, 7, 9                                                                           | 1.0     |
| D: web               | 11, then 12   | `apps/web/**`                                                                         | 11: Task 4 (Task 10 for the real save path); 12: Task 9's contract (MSW first), Task 10 for e2e:real | 1.2     |

**Wave 1:** Tasks 1, 5 and 9 at once. **Wave 2:** 2–3, 6–7 and 11 (against Task 1's schema; its golden-hash steps wait for 4). **Wave 3:** 4, 8, 10 and 12. **Total ≈ 6 agent-h,** inside roadmap Phase 5's 12 h shared with 05a.

---

## Lane A: flat-glass solver (packages/core)

### Task 1: Schema, rules and the shape library

**Files:**

- Create: `packages/core/src/design-modules/flat-glass/{schema.ts,rules.ts,shapes.ts}`
- Test: `…/flat-glass/{schema.test.ts,shapes.test.ts}`, test inputs in `…/flat-glass/fixtures.test-support.ts` (excluded from the build like the shower's)

**Interfaces:**

- Consumes: `MeasureInput` from `../shower/schema.js`, `EDGEWORK_KINDS`, `Ring`, `Shape`, `Vec2`, `MAX_COORD_TICKS`, `DEFAULT_RULES`, `arcOf` (center only), `toTicks`.
- Produces:

```ts
export const RingInput: z.ZodType<Ring>; // ≥ 3 vertices, or ≥ 2 when any bulge ≠ 0; integer |x|,|y| ≤ MAX_COORD_TICKS; finite |bulge| ≤ 100; ≤ 5000 vertices
export const CutoutInput: z.ZodDiscriminatedUnion; // { id, kind: 'rect', center: Vec2, widthTicks, heightTicks, cornerRadiusTicks? } | { id, kind: 'ring', ring: RingInput }
export const FeatureInput; // hole | notch | corner-clip, the same fields as geometry's Feature (no 'cutout')
export const PieceShape; // discriminated on kind:
//   { kind: 'rect', width: MeasureInput, height: MeasureInput }
//   { kind: 'circle', diameter: MeasureInput }
//   { kind: 'arch-top', width, height, rise: MeasureInput }   // height at the sides; segmental arch on top
//   { kind: 'radius-corners', width, height, radiusTicks }
//   { kind: 'custom', outer: RingInput }                       // drawn or imported
export const Piece; // { id, label?, qty: 1..50 (default 1), shape: PieceShape, sizeFrom: 'glass' | 'opening' (default 'glass'),
//   glass: { type, thicknessTicks }, grid?: { cols: 1..20, rows: 1..20 },
//   edgework: EdgeworkKind | EdgeworkKind[] (default 'flat-polish'), features: FeatureInput[] (default []), cutouts: CutoutInput[] (default []) }
export const WallInput; // { width: MeasureInput, height: MeasureInput, panels: int 1..20 | MeasureInput[1..20],
//   fixing: 'clips' | 'j-channel' | 'adhesive', outlets: { id, kind: 'single-gang' | 'double-gang', center: Vec2 }[] (≤ 50; wall coords from the left end and the bottom) }
export const FlatGlassInput; // discriminated on mode:
//   { mode: 'pieces', pieces: Piece[1..50], source? } | { mode: 'wall', wall: WallInput, glass, edgework: EdgeworkKind, source? }
//   source = { kind: 'dxf', fileKey: /^[0-9a-f]{64}$/, fileName: string ≤ 255 }
export type ImportedPiece = {
  readonly outer: Ring;
  readonly cutouts: readonly Ring[];
  readonly holes: readonly { readonly center: Vec2; readonly diameterTicks: number }[];
};
export const FLAT_DEFAULT_RULES: RuleSet;
export function pieceShape(s: PieceShape): Shape; // from the measures' valueTicks
export function roundedRect(x: number, y: number, w: number, h: number, r: number): Ring; // CCW; r = 0 → 4 vertices, else 8 with bulge Math.SQRT2 - 1
export function exactBbox(r: Ring): BBox; // straight-edge and arc extremes with + − × ÷ and Math.sqrt only; min rounds down, max rounds up
```

`FLAT_DEFAULT_RULES` = `DEFAULT_RULES` plus these SYNTHETIC params (`TODO(real-data)`: the owner's fabricator values):

| Param                          | Ticks  | Meaning                                            |
| ------------------------------ | ------ | -------------------------------------------------- |
| `flat.openingClearanceTicks`   | 1016   | 1/8" total per dimension for `sizeFrom: 'opening'` |
| `flat.wallEdgeGapTicks`        | 1016   | each wall end                                      |
| `flat.jointGapTicks`           | 508    | between wall panels                                |
| `flat.topGapTicks`             | 1016   |                                                    |
| `flat.bottomGapTicks`          | 1016   |                                                    |
| `flat.clipSpacingTicks`        | 195072 | 24": clips per edge = max(2, ⌈width / spacing⌉)    |
| `flat.cutoutCornerRadiusTicks` | 1524   | 3/16" on outlet cut-outs                           |

- [ ] **Step 1: Write the failing tests**

```ts
const IN = 8128;
it('rect 24" × 36" → 4 CCW vertices', () => {
  expect(
    pieceShape({ kind: 'rect', width: m(24 * IN), height: m(36 * IN) }).outer.vertices,
  ).toEqual([
    { x: 0, y: 0, bulge: 0 },
    { x: 195072, y: 0, bulge: 0 },
    { x: 195072, y: 292608, bulge: 0 },
    { x: 0, y: 292608, bulge: 0 },
  ]);
});
it('circle 42" → 2 vertices with bulge 1; area 1385.44 in²', () => {
  const s = pieceShape({ kind: 'circle', diameter: m(42 * IN) });
  expect(s.outer.vertices).toEqual([
    { x: 0, y: 170688, bulge: 1 },
    { x: 341376, y: 170688, bulge: 1 },
  ]);
  expect(area(s) / IN ** 2).toBeCloseTo(1385.44, 2);
});
it('arch-top 36" × 60" rise 6" → top bulge 2·6/36 = 1/3; exact bbox 36" × 66"', () => {
  const s = pieceShape({
    kind: 'arch-top',
    width: m(36 * IN),
    height: m(60 * IN),
    rise: m(6 * IN),
  });
  expect(s.outer.vertices[2]).toEqual({ x: 292608, y: 487680, bulge: 1 / 3 });
  expect(exactBbox(s.outer)).toEqual({ minX: 0, minY: 0, maxX: 292608, maxY: 536448 });
});
it('radius-corners 30" × 20" r 2" → 8 vertices, bulge √2−1, area 600 − (4−π)·4 in²', () => {
  const s = pieceShape({
    kind: 'radius-corners',
    width: m(30 * IN),
    height: m(20 * IN),
    radiusTicks: 2 * IN,
  });
  expect(s.outer.vertices).toHaveLength(8);
  expect(s.outer.vertices.filter((v) => v.bulge !== 0).map((v) => v.bulge)).toEqual(
    Array(4).fill(Math.SQRT2 - 1),
  );
  expect(area(s) / IN ** 2).toBeCloseTo(600 - (4 - Math.PI) * 4, 2); // 596.566
});
it('RingInput rejects 2 straight vertices, a float coordinate and |x| > MAX_COORD_TICKS', () => {
  /* 3 safeParse → false */
});
it('FlatGlassInput rejects a radius-corners radius over half the short side', () => {
  /* r = 10" + 1 tick on 30×20 */
});
it('FLAT_DEFAULT_RULES parses as a RuleSet and keeps the engine validation thresholds', () => {
  expect(RuleSet.parse(FLAT_DEFAULT_RULES).validation).toEqual(DEFAULT_RULES.validation);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/flat-glass/`
Expected: FAIL, `Cannot find module './schema.js'`.

- [ ] **Step 3: Implement** the signatures above. `exactBbox`: the arc center comes from `arcOf`'s `cx, cy` (divisions only). Take `r = Math.sqrt(dx² + dy²)`, not `arcOf(...).r` (`hypot`). A quadrant point `c ± r·axis` is on the arc iff `cross(a, b, P) · bulge < 0` (the arc's side of the chord).

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/design-modules/flat-glass && git commit -m "feat(flat-glass): input schema, SYNTHETIC rules and the shape library"
```

### Task 2: Pieces mode and cut-outs

**Files:**

- Create: `…/flat-glass/{pieces.ts,cutouts.ts}`
- Test: `…/flat-glass/{pieces.test.ts,cutouts.test.ts}`

**Interfaces:**

- Consumes: Task 1, `applyFeatures` (diagnostics only, as `addNotches` does), `difference`, `intersect`, `offset`, `area`, `validate`, `paramTicks`/`ruleMissing` from `../shower/rules.js`.
- Produces:

```ts
export function addCutouts(
  shape: Shape,
  cutouts: readonly CutoutInput[],
  glass: { thicknessTicks: number },
  rules: RuleSet,
  panelId: string,
): { readonly shape: Shape; readonly diagnostics: readonly Diagnostic[] }; // rings appended to shape.holes
export function solvePieces(
  input: Extract<FlatGlassInput, { mode: 'pieces' }>,
  rules: RuleSet,
): {
  readonly panels: readonly Panel[];
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[];
};
```

Panel ids are the piece id when `qty` is 1, else `<id>.1 … <id>.<qty>`. `role: 'lite'`. `cutSize` comes from `exactBbox`. `edgework` is the single kind repeated per outer edge, or the array, which must have one entry per edge (`EDGEWORK_COUNT_MISMATCH` otherwise). A `grid` adds `{ sku: 'GENERIC-IGU-GRID', qty: 1, panelId }`. Labour: `flat.install.lite`, 20 min per panel (SYNTHETIC). `validate()` gets the piece measures (`<pieceId>.width` …) so approximate ones warn.

Cut-out diagnostics: `CUTOUT_OUTSIDE_PANEL` (`difference([cut], [outer])` non-empty), `CUTOUTS_OVERLAP` (pairwise `intersect` area > 0), and `CUTOUT_TOO_CLOSE_TO_EDGE` (`difference([cut], offset(outer, −min))` non-empty, `min = max(holeEdgeMinTicks, holeEdgeThicknessFactor × thickness)`). Each targets `{ panelId, featureIds: [cutout.id] }`. A rect cut-out is `roundedRect(center.x − ⌊w/2⌋, center.y − ⌊h/2⌋, w, h, r)`, with `r = cornerRadiusTicks ?? flat.cutoutCornerRadiusTicks`.

- [ ] **Step 1: Write the failing tests**

```ts
it('replacement glass: opening 24" × 36" → glass 23 7/8" × 35 7/8"', () => {
  const r = solvePieces(pieces({ shape: rect(24, 36), sizeFrom: 'opening' }), FLAT_DEFAULT_RULES);
  expect(r.panels[0]?.cutSize).toEqual({ widthTicks: 194056, heightTicks: 291592 });
});
it('qty 3 shelf → panels s1.1, s1.2, s1.3', () => {
  /* ids */
});
it('edgework "pencil" on a circle → 2 entries; a 3-entry array on a rect → EDGEWORK_COUNT_MISMATCH', () => {
  /* … */
});
it('sneeze guard 48" × 30", 3/8": a 1/2" hole whose edge is exactly 3/4" from the edge passes; 0.611" → HOLE_TOO_CLOSE_TO_EDGE', () => {
  // min = max(2032, 2 × 3048) = 6096; centre x = 6096 + 2032 = 8128 passes, centre x = 7000 fails (7000 − 2032 = 4968 < 6096)
});
it('a 4" × 2" outlet cut-out at (12", 15") on 24" × 30" → one shape hole of 8 vertices; area 720 − (8 − (4−π)(3/16)²) in²', () => {
  expect(area(p.shape) / IN ** 2).toBeCloseTo(712.03, 2);
});
it('a cut-out crossing the edge → CUTOUT_OUTSIDE_PANEL; two overlapping → CUTOUTS_OVERLAP', () => {
  /* … */
});
it('an IGU grid adds one GENERIC-IGU-GRID line per panel', () => {
  /* … */
});
it('an approximate width warns MEASURE_APPROXIMATE with measureId "p1.width"', () => {
  /* … */
});
it('a missing flat.openingClearanceTicks rule → RULE_MISSING, never a throw', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/flat-glass/pieces.test.ts packages/core/src/design-modules/flat-glass/cutouts.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement** `addCutouts` and `solvePieces` as specified. The opening deduction is `toTicks(measure − clearance, 'down')`. A non-positive size → `PANEL_TOO_SMALL` and no panel.

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/design-modules/flat-glass && git commit -m "feat(flat-glass): pieces mode with opening sizes, quantities, edgework, holes and cut-outs"
```

### Task 3: Wall layout mode (glass walls, mirror walls, backsplashes)

**Files:**

- Create: `…/flat-glass/wall.ts`
- Test: `…/flat-glass/wall.test.ts`

**Interfaces:**

- Consumes: Tasks 1–2 (`addCutouts`, `roundedRect`), `validate` (`sumChecks`), `toTicks`.
- Produces:

```ts
export const OUTLET_SIZES: Readonly<
  Record<'single-gang' | 'double-gang', { w: number; h: number }>
>; // SYNTHETIC 2 1/2" × 4 1/4" (20320 × 34544), 4 1/4" × 4 1/4" (34544 × 34544)
export function solveWall(
  input: Extract<FlatGlassInput, { mode: 'wall' }>,
  rules: RuleSet,
): {
  readonly panels: readonly Panel[];
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[];
  readonly placements: readonly {
    readonly panelId: string;
    readonly x: number;
    readonly y: number;
  }[];
};
```

Panels are `p1…pn`, left to right. Equal split: `w = toTicks((W − 2·edge − (n−1)·joint) / n, 'down')`. Explicit widths are the glass widths as given, checked with `validate`'s `sumChecks` (`total = wall.width`, parts `p1.width…`, clearance `2·edge + (n−1)·joint`). Height = `H − top − bottom` (`down`). Panel _i_ sits at wall x = `edge + Σ(previous widths + joint)`, y = `bottomGap`.

An outlet's cut-out (center in wall coordinates) goes on the panel that contains its whole rectangle, in panel-local coordinates. If it overlaps a joint gap or two panels: `OUTLET_ON_JOINT`. If it is outside the wall: `OUTLET_OUTSIDE_WALL`.

Hardware (SYNTHETIC SKUs):

- `clips`: `GENERIC-MIRROR-CLIP`, max(2, ⌈w / spacing⌉) on the top and on the bottom edge of each panel.
- `j-channel`: one `GENERIC-J-CHANNEL` line with `lengthTicks = W − 2·edge`, plus top clips only.
- `adhesive`: none.

One BOM line per SKU, summed over the wall.

Labour: `flat.install.wall-panel`, 45 min per panel.

- [ ] **Step 1: Write the failing tests** (the roadmap exit criterion first)

```ts
const backsplash = wall({
  width: 96,
  height: 18,
  panels: 3,
  fixing: 'adhesive',
  thickness: IN / 4,
  outlets: [
    { id: 'o1', kind: 'single-gang', center: { x: 20 * IN, y: 9 * IN } },
    { id: 'o2', kind: 'single-gang', center: { x: 70 * IN, y: 9 * IN } },
  ],
});
it('96" wall, 3 panels, 2 outlets: widths sum to 96" minus clearances (exit criterion)', () => {
  const r = solveWall(backsplash, FLAT_DEFAULT_RULES);
  expect(r.panels.map((p) => p.cutSize)).toEqual(
    Array(3).fill({ widthTicks: 259080, heightTicks: 144272 }),
  ); // 31 7/8" × 17 3/4"
  expect(r.panels.reduce((s, p) => s + p.cutSize.widthTicks, 0) + 2 * 1016 + 2 * 508).toBe(96 * IN);
  expect(r.placements.map((p) => p.x)).toEqual([1016, 260604, 520192]); // 1/8", 32 1/16", 64"
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
});
it('outlet o1 lands on p1 at local (19 7/8", 8 7/8"), o2 on p3 at (6", 8 7/8")', () => {
  // ring bbox centres: p1 → (161544, 72136); p3 → (48768, 72136); p2.shape.holes is empty
});
it('mirror wall 96" × 48", clips → 47 3/4" tall, 12 GENERIC-MIRROR-CLIP', () => {
  expect(r.panels[0]?.cutSize.heightTicks).toBe(388112);
  expect(r.hardware).toEqual([{ sku: 'GENERIC-MIRROR-CLIP', qty: 12 }]);
});
it('J-channel → one 95 3/4" length + 6 top clips', () => {
  expect(r.hardware).toContainEqual({ sku: 'GENERIC-J-CHANNEL', qty: 1, lengthTicks: 778256 });
  expect(r.hardware).toContainEqual({ sku: 'GENERIC-MIRROR-CLIP', qty: 6 });
});
it('100" wall, 3 panels → 269917 ticks each (33 3/16" cut), never oversize', () => {
  // available 809752; 3 × 269917 = 809751 ≤ 809752, leftover 1 tick < n
});
it('outlet centred on the p1/p2 joint (x = 32") → OUTLET_ON_JOINT and no hole on either panel', () => {
  /* Review Focus 5 */
});
it('outlet at x = 33 1/2" on 1/4" glass: 3/16" from p2\'s edge → CUTOUT_TOO_CLOSE_TO_EDGE (min 1/2")', () => {
  /* Review Focus 5 */
});
it('explicit widths 32", 32", 32" on a 96" wall → MEASURES_DONT_ADD_UP', () => {
  /* … */
});
it('wall narrower than its clearances → PANEL_TOO_SMALL and no panels', () => {
  /* width 0.2" */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/flat-glass/wall.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** `solveWall`. `shortcut: rectangular walls only; an out-of-level wall is drawn as custom pieces until the owner asks.`

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/design-modules/flat-glass && git commit -m "feat(flat-glass): wall layout mode for glass walls, mirror walls and backsplashes"
```

### Task 4: Scene, templates, module assembly, import mapping and the merged rules

**Files:**

- Create: `…/flat-glass/{scene.ts,templates.ts,module.ts,import.ts,__golden__/flat-glass.json}`, `packages/core/src/design-modules/rules.ts`
- Modify: `packages/core/src/design-modules/registry.ts` (add `'flat-glass': flatGlassModule`), `packages/core/src/design-modules/index.ts` (export `FlatGlassInput`, `Piece`, `FLAT_DEFAULT_RULES`, `DESIGN_DEFAULT_RULES`, `flatInputFromImport`, `type ImportedPiece`)
- Test: `…/flat-glass/{module.test.ts,scene.test.ts,import.test.ts}`

**Interfaces:**

- Consumes: Tasks 1–3, `nonIntegers` from `../shower/fixtures.test-support.js`, `resultHash`, `canonicalJson`.
- Produces:

```ts
export const flatGlassModule: DesignModule<FlatGlassInput>; // id 'flat-glass', version 1
export function flatScene(
  panels: readonly Panel[],
  placements?: readonly { panelId: string; x: number; y: number }[],
): { scene: SceneGraph; plan: PlanView };
export const FLAT_TEMPLATES: readonly Template<FlatGlassInput>[];
export function flatInputFromImport(
  pieces: readonly ImportedPiece[],
  opts: {
    readonly glass: { type: string; thicknessTicks: number };
    readonly edgework: EdgeworkKind;
    readonly source?: FlatGlassInput['source'];
  },
): FlatGlassInput; // mode 'pieces'; ids dxf-1…; shape { kind: 'custom', outer }; cutouts { kind: 'ring' } c1…; holes → features h1…
export const DESIGN_DEFAULT_RULES: RuleSet; // SHOWER_DEFAULT_RULES + FLAT_DEFAULT_RULES.params
```

Scene: each panel stands upright, with `transform` a pure translation in inches. In wall mode it sits at its placement (x, y) on the z = 0 wall plane, and the plan has one segment per panel along y = 0. In pieces mode panels stand side by side with 4" gaps and the plan is empty.

Templates (SYNTHETIC sizes): `lite-24x36`, `round-tabletop-42` (1/2", pencil), `arch-top-mirror` (36 × 60 + 6, 1/4"), `shelves-36x12` (qty 3), `sneeze-guard-48x30` (2 holes), `replacement-opening-24x36`, `mirror-wall-96x48` (clips), `backsplash-96x18` (the Task 3 exit case), `glass-wall-120x96-j-channel`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each(FLAT_TEMPLATES.map((t) => t.id))(
  'golden: template %s has no errors and its pinned hash',
  (id) => {
    const r = solveById('flat-glass', template(id).input, {
      rules: FLAT_DEFAULT_RULES,
      catalog: EMPTY,
      units: 'imperial',
    });
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(resultHash(r)).toBe(GOLDEN.hashes[id]); // pin the printed hashes on the first green run
  },
);
it('the golden file pins exactly the nine templates at the module version', () => {
  /* as shower */
});
it('DESIGN_DEFAULT_RULES gives every flat and shower template the same hash as its own defaults', () => {
  /* both modules */
});
it('integers only, except bulges and scene transforms', () => {
  const scan = (r: DesignResult) =>
    nonIntegers({ ...r, scene: { panels: [] } }).filter((p) => !p.includes('.bulge='));
  for (const t of FLAT_TEMPLATES) expect(scan(solve(t.input))).toEqual([]);
});
it('flat-glass solve sources use no engine-dependent Math functions', () => {
  // reads every non-test .ts in this folder with node:fs; none matches /Math\.(sin|cos|tan|asin|acos|atan2?|hypot|pow|exp|log|cbrt)\b/
});
it('fuzz: solveById never throws and panels are never larger than their measures', () => {
  /* fast-check, 300 runs, both modes */
});
it('flatInputFromImport: 1 piece with 1 hole and 1 cut-out → custom piece dxf-1, feature h1, cutout c1, source kept', () => {
  /* … */
});
it('wall scene: p2 transform translates by 32 1/16" in x and 1/8" in y; plan has 3 segments', () => {
  expect(scene.panels[1]?.transform.slice(12, 15)).toEqual([32.0625, 0.125, 0]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/`
Expected: FAIL (flat-glass is not registered).

- [ ] **Step 3: Implement** `solve = mode === 'pieces' ? solvePieces : solveWall`, then `flatScene`, with diagnostics de-duplicated as the shower module does. Add `'flat-glass'` to `DESIGN_MODULES` and its type.

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS, with the shower goldens unchanged.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/design-modules && git commit -m "feat(flat-glass): module, nine templates with pinned hashes, scene and plan, DXF import mapping, merged default rules"
```

---

## Lane B: DXF reader (packages/render)

### Task 5: Group codes and entities → paths

**Files:**

- Create: `packages/render/src/dxf/read/{groups.ts,entities.ts,errors.ts}`
- Test: `packages/render/src/dxf/read/{groups.test.ts,entities.test.ts}`, plus `read/dxf-text.test-support.ts` (builds DXF text from `[code, value]` lists)

**Interfaces:**

- Produces:

```ts
export type DxfReadErrorCode = 'DXF_EMPTY' | 'DXF_IS_DWG' | 'DXF_BINARY_UNSUPPORTED' | 'DXF_CORRUPT' | 'DXF_TOO_BIG' | 'DXF_BLOCK_RECURSION';
export class DxfReadError extends Error { constructor(readonly code: DxfReadErrorCode, message: string); }
export const DXF_LIMITS: { bytes: 10 * 2 ** 20; entities: 50_000; vertices: 200_000; blockDepth: 8; splinePoints: 10_000 };
export interface DxfFile { readonly insUnits: number | undefined; readonly entities: readonly RawEntity[]; readonly blocks: ReadonlyMap<string, { base: Vec2; entities: readonly RawEntity[] }> }
export interface RawEntity { readonly type: string; readonly line: number; readonly groups: readonly (readonly [number, string])[] }
export function readGroups(text: string): DxfFile; // throws DxfReadError
export interface Path { readonly layer: string; readonly source: string; readonly points: readonly { x: number; y: number; bulge: number }[]; readonly closed: boolean; readonly circle?: { cx: number; cy: number; r: number } }
export function toPaths(file: DxfFile): { readonly paths: readonly Path[]; readonly diagnostics: readonly Diagnostic[]; readonly counts: ReadonlyMap<string, ReadonlyMap<string, number>> }; // drawing units; counts: layer → entity type → n
```

Group codes read:

- common: 8 layer; 210/220/230 normal (default 0,0,1)
- LINE: 10/20/30, 11/21/31
- CIRCLE: 10/20, 40
- ARC: 10/20, 40, 50/51 (degrees, CCW)
- LWPOLYLINE: 70 bit 1 closed; repeated 10/20, with 42 applying to the vertex just read
- POLYLINE: 70 bits 1 closed, 8 3D, 16/64 mesh → unsupported; VERTEX 10/20/30/42, and VERTEX 70 bit 16 (frame control point) is skipped; until SEQEND
- SPLINE: Task 6
- INSERT: 2, 10/20, 41/42 (default 1), 50, 70/71 (> 1 → unsupported)
- HEADER: `$INSUNITS` 70

OCS: a normal within 1e-9 of (0,0,1) is identity, (0,0,−1) maps x → −x and negates bulges, anything else → `DXF_NOT_FLAT`. LINE and SPLINE are WCS. INSERT: `p' = pos + R(rot)·S(sx, sy)·(p − base)`, then its own OCS; bulges flip when sx·sy < 0; `|sx| ≠ |sy|` with an arc or circle → `DXF_NONUNIFORM_SCALE`. Entity and vertex counts are checked while exploding, so a block fan-out bomb fails fast. POINT, TEXT, MTEXT, DIMENSION and HATCH are counted and skipped; other types → `DXF_ENTITY_UNSUPPORTED` (warning, per layer and type).

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['', 'DXF_EMPTY'],
  ['AC1032\u0000\u0000…', 'DXF_IS_DWG'],
  ['AutoCAD Binary DXF\r\n\u001a\u0000', 'DXF_BINARY_UNSUPPORTED'],
  [dxf(['0', 'SECTION'], ['2', 'ENTITIES'], ['0', 'LINE'], ['x1', '0']), 'DXF_CORRUPT'], // "line 7: group code x1 is not a number"
  [truncatedInsideEntities, 'DXF_CORRUPT'],
  [fiftyThousandAndOneLines, 'DXF_TOO_BIG'],
  [blockOf1000LinesInserted1000Times, 'DXF_TOO_BIG'],
  [blockThatInsertsItself, 'DXF_BLOCK_RECURSION'],
])('whole-file failure %#: %s', (text, code) =>
  expect(() => toPaths(readGroups(text))).toThrow(expect.objectContaining({ code })),
);
it('fuzz: any string either reads or throws DxfReadError, nothing else', () => {
  /* fast-check fc.string + mutated valid file */
});
it('ARC centre (0,0) r 10, 0°→90° → (10,0)→(0,10), bulge tan(π/8)', () => {
  /* toBeCloseTo(0.41421356, 8) */
});
it('CIRCLE with normal (0,0,−1) at (5,3) → WCS centre (−5,3) (Proliner reverse extrusion)', () => {
  /* Review Focus 4 */
});
it('LWPOLYLINE with normal (0,0,−1), bulge 0.5 → x negated, bulge −0.5', () => {
  /* Review Focus 4 */
});
it('INSERT of block PANE (10×20 rect + circle (2,2)) at (30,0), 90°, xscale −1 → corners (30,0) (30,−10) (10,−10) (10,0); circle (28,−2)', () => {
  // p → (30 − y, −x); the bulge sign flips (det < 0)
});
it('INSERT xscale 2, yscale 1 of a circle → DXF_NONUNIFORM_SCALE', () => {
  /* … */
});
it('POLYLINE 3D with z 0, 0, 5 → DXF_NOT_FLAT naming "Turn all elements to horizontal" and "Project elements to Z=0"; all z = 12 → read', () => {
  /* Review Focus 2 */
});
it('LWPOLYLINE with normal (1,0,0) (a vertical plane) → DXF_NOT_FLAT', () => {
  /* Review Focus 2 */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/render/src/dxf/read/`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement.** Lines split on `\r\n|\r|\n`, one code/value pair per two lines, code trimmed and parsed with `/^-?\d+$/`. Sniff: `AC10` at offset 0 → DWG; the binary sentinel → binary. The importer reads text only (the api decodes bytes as UTF-8, lossy). `shortcut: no $DWGCODEPAGE handling; only layer names carry text, so a 1252 name shows as U+FFFD.`

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/render/src/dxf/read && git commit -m "feat(render): DXF group-code reader with OCS, INSERT explode, POLYLINE and typed whole-file errors"
```

### Task 6: SPLINE flattening

**Files:**

- Create: `packages/render/src/dxf/read/spline.ts`; Modify: `entities.ts` (SPLINE → `Path`)
- Test: `packages/render/src/dxf/read/spline.test.ts`

**Interfaces:**

- Produces: `export function flattenSpline(s: { degree: number; knots: readonly number[]; control: readonly Vec2[]; weights?: readonly number[]; closed: boolean }, tolerance: number): Vec2[] | 'TOO_COMPLEX';`. The tolerance is in drawing units: `ARC_TOLERANCE_TICKS` ÷ the units' ticks per unit.

Algorithm: de Boor on homogeneous coordinates `(w·x, w·y, w)`. Start with 4 samples per non-empty knot span (so S-curves are not skipped). Bisect each interval while the midpoint's distance to the chord exceeds the tolerance, to depth 20. Return `'TOO_COMPLEX'` past `DXF_LIMITS.splinePoints`. SPLINE codes: 70 (bit 1 closed, bit 4 rational), 71 degree, 40 knots, 41 weights, 10/20 control points, 11/21 fit points.

- [ ] **Step 1: Write the failing tests**

```ts
it('rational quadratic quarter circle r 10" (weights 1, √2/2, 1) → every point within 1/64" of the circle', () => {
  const pts = flattenSpline(
    {
      degree: 2,
      knots: [0, 0, 0, 1, 1, 1],
      control: [
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      weights: [1, Math.SQRT1_2, 1],
      closed: false,
    },
    127 / 8128,
  );
  expect(pts[0]).toEqual({ x: 10, y: 0 });
  expect(pts.at(-1)).toEqual({ x: 0, y: 10 });
  for (const p of pts)
    expect(Math.abs(Math.sqrt(p.x ** 2 + p.y ** 2) - 10) * 8128).toBeLessThanOrEqual(127);
});
it('a SPLINE entity becomes a path with a DXF_SPLINE_APPROXIMATED warning that suggests "spline explode"', () => {
  /* … */
});
it('fit points only → DXF_SPLINE_UNSUPPORTED (error) and no path', () => {
  /* … */
});
it('10 001 points needed → DXF_TOO_BIG', () => {
  /* tolerance 1e-12 on a long spline */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/render/src/dxf/read/spline.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** as described.

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/render/src/dxf/read && git commit -m "feat(render): flatten DXF splines within 1/64 inch"
```

### Task 7: Loops, nesting, layer profiles and `readDxf`

**Files:**

- Create: `packages/render/src/dxf/read/{loops.ts,pieces.ts,profile.ts,index.ts}`, `fixtures/dxf/{README.md,*.dxf}`, `scripts/dxf/make-fixtures.py`
- Modify: `packages/render/src/index.ts` (export `readDxf`, `DxfImportProfile`, `OPENGLAZIER_DXF_PROFILE`, `LASER_MEASURE_PROFILE`, `DxfReadError`, `type DxfPreview`)
- Test: `packages/render/src/dxf/read/read.test.ts`

**Interfaces:**

- Consumes: Task 5–6 paths, `ImportedPiece` (Task 1, type only), `normalise`, `pointInRing`, `ringArea`, `bbox`, `union`, `difference`, `toTicks`, `EDGEWORK_KINDS`.
- Produces:

```ts
export const LAYER_ROLES = ['outline', 'holes', 'cutouts', 'ignore'] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];
export type DxfUnit = 'in' | 'ft' | 'mm' | 'cm' | 'm';
export const DxfImportProfile = z.object({
  units: z.enum(['auto', 'in', 'ft', 'mm', 'cm', 'm']).default('auto'),
  layers: z
    .array(z.object({ match: z.string().min(1).max(255), role: z.enum(LAYER_ROLES) }))
    .max(100)
    .default([]), // case-insensitive, `*` wildcard, first match wins
  defaultRole: z.enum(LAYER_ROLES).default('outline'),
  joinToleranceTicks: z.int().min(1).max(2032).default(127),
  extendCornersTicks: z.int().min(0).max(8128).default(0),
  minHoleDiameterTicks: z.int().min(0).max(8128).default(1016),
  glass: z
    .object({ type: z.string().min(1), thicknessTicks: z.int().positive().max(MAX_COORD_TICKS) })
    .default({ type: 'clear', thicknessTicks: 3048 }),
  edgework: z.enum(EDGEWORK_KINDS).default('flat-polish'),
});
export const OPENGLAZIER_DXF_PROFILE: DxfImportProfile; // CUT outline, HOLES holes, CUTOUTS cutouts, DIMS/TEXT ignore, default ignore
export const LASER_MEASURE_PROFILE: DxfImportProfile; // SYNTHETIC: default outline, DIM* and TEXT* ignore, extendCornersTicks 4064 (1/2"); TODO(real-data) from IN-3
export interface DxfPreview {
  readonly units: { readonly declared: DxfUnit | null; readonly used: DxfUnit | null };
  readonly layers: readonly {
    readonly name: string;
    readonly role: LayerRole;
    readonly entities: Readonly<Record<string, number>>;
  }[];
  readonly pieces: readonly ImportedPiece[];
  readonly diagnostics: readonly Diagnostic[];
}
export function readDxf(text: string, profile: DxfImportProfile): DxfPreview; // throws DxfReadError only
```

$INSUNITS mapping: 1 → in, 2 → ft, 4 → mm, 5 → cm, 6 → m. Anything else, or none, is unknown. Ticks per unit: 8128, 97536, 320, 3200, 320000, through `toTicks(v · k, 'nearest')`. If `profile.units` is `auto` and the file declares none: `DXF_UNITS_UNKNOWN` (error) and no pieces.

Loop building (`loops.ts`), in ticks:

1. Closed paths are loops.
2. Open paths' end points are clustered on a grid of cell `joinToleranceTicks` (checking the 9 neighbour cells).
3. A cluster joining exactly 2 ends links them, at the first end's point.
4. With `extendCornersTicks > 0`, two dangling ends of **straight** segments whose lines intersect within that distance of both ends move to the intersection (rounded `nearest`), with `DXF_CORNER_EXTENDED` (warning, at the corner).
5. Walk the links. Each dangling end → one `DXF_OPEN_LOOP` (error), with the point and the distance to the nearest other end in `formatMeasured` form (1/16"). 3+ ends in one cluster → `DXF_BRANCHING` (error).

Nesting (`pieces.ts`):

- Containment uses `pointInRing` of a loop's first vertex plus a smaller `|ringArea|`. Depth is the number of outline-role loops around a loop.
- An outline-role loop at even depth is a piece; at odd depth it is a cut-out of its smallest container. Depth ≥ 2 → a piece of its own with `DXF_ISLAND` (warning).
- `cutouts`-role loops are cut-outs. A circle (CIRCLE, or a 2-vertex bulge-1 loop) on a `holes` or `outline` layer inside a piece is a hole feature, unless its diameter is under `minHoleDiameterTicks`, which is `DXF_TINY_CIRCLE_IGNORED` (info).
- Not inside any piece → `DXF_HOLE_OUTSIDE_PANEL` / `DXF_CUTOUT_OUTSIDE_PANEL` (warning, dropped).
- `union([piece], []).length !== 1` → `DXF_SELF_INTERSECTING` (error). A cut-out crossing its outline (`difference([cut], [outer])` non-empty) → `DXF_CUTOUT_CROSSES_EDGE` (error).
- No piece at all → `DXF_NO_OUTLINE` (error). More than 50 → `DXF_TOO_MANY_PIECES` (error).
- Each piece is translated so its `bbox` min is (0,0), normalised, and the pieces are sorted by original (minX, minY). A piece wider than `MAX_COORD_TICKS` → `DXF_TOO_LARGE` (error).

Fixtures (written by `scripts/dxf/make-fixtures.py` with ezdxf 1.4.5, so an independent writer produces our inputs). Every file is SYNTHETIC and listed in `fixtures/dxf/README.md` with these spot values:

| File                    | Content                                                                                                                                                                                            | Spot values (ticks)                                                                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lwpoly-arch-in.dxf`    | R2000, `$INSUNITS` 1; GLASS: closed LWPOLYLINE (0,0)(36,0)(36,60 b ⅓)(0,60); HOLES: CIRCLE (18,6) r ¼; CUTOUTS: LWPOLYLINE rect (14,20)–(22,24)                                                    | 1 piece; outer (0,0)(292608,0)(292608,487680 b ⅓)(0,487680); hole (146304,48768) Ø 4064; cut-out (113792,162560)–(178816,195072)                                                                      |
| `polyline-r12-mm.dxf`   | R12 POLYLINE 2D, 600 × 400 mm, one corner r 50 mm (bulge tan 22.5°), no `$INSUNITS`                                                                                                                | `auto` → `DXF_UNITS_UNKNOWN`; `mm` → bbox 192000 × 128000                                                                                                                                             |
| `lines-arcs-mm.dxf`     | R2000, mm; A: 600 × 400 from 4 reversed, shuffled LINEs with ends moved 0.01 mm + inner 100 × 50 LINE rect at (250,175); B: 300 × 300 at x 700 whose top is an ARC centre (850,300) r 150, 0°→180° | 2 pieces, A first; A's vertices within 4 ticks of (0,0)(192000,0)(192000,128000)(0,128000) (the 0.01 mm moves); 1 cut-out at (80000,56000), 32000 × 16000; B (0,0)(96000,0)(96000,96000 b≈1)(0,96000) |
| `spline-in.dxf`         | a 10" quarter-round: 2 LINEs + the rational SPLINE of Task 6                                                                                                                                       | 1 piece; `DXF_SPLINE_APPROXIMATED`                                                                                                                                                                    |
| `insert-mirror-in.dxf`  | block PANE (10 × 20 rect + CIRCLE (2,2) r ¼) inserted at (0,0) and at (30,0) rot 90 xscale −1                                                                                                      | 2 pieces; piece 2 is 20" × 10" with its hole at (146304, 65024): 2" from the right and top edges                                                                                                      |
| `open-corner-in.dxf`    | a 10" square of 4 LINEs; the corner at (10,10) is short by 1/8" on one line and 3/8" on the other (a FlexiCAD straightened-edge style corner)                                                      | default profile: 2 × `DXF_OPEN_LOOP`, the first "at 10", 9 7/8"" with the nearest end 3/8" away (√(⅛² + ⅜²) = 0.395"); laser profile: 1 piece + `DXF_CORNER_EXTENDED`                                 |
| `vertical-plane-in.dxf` | LWPOLYLINE with normal (1,0,0)                                                                                                                                                                     | `DXF_NOT_FLAT`                                                                                                                                                                                        |
| `corrupt-truncated.dxf` | `lwpoly-arch-in.dxf` cut mid-entity                                                                                                                                                                | `DXF_CORRUPT`                                                                                                                                                                                         |

- [ ] **Step 1: Write the failing tests** (`read.test.ts` loads each fixture with `node:fs`)

```ts
it('lwpoly-arch-in.dxf → 1 piece with the README values', () => {
  const p = readDxf(
    fixture('lwpoly-arch-in.dxf'),
    profile({
      layers: [
        { match: 'GLASS', role: 'outline' },
        { match: 'HOLES', role: 'holes' },
        { match: 'CUTOUTS', role: 'cutouts' },
      ],
    }),
  );
  expect(p.units).toEqual({ declared: 'in', used: 'in' });
  expect(p.pieces[0]?.outer.vertices).toEqual([
    { x: 0, y: 0, bulge: 0 },
    { x: 292608, y: 0, bulge: 0 },
    { x: 292608, y: 487680, bulge: 1 / 3 },
    { x: 0, y: 487680, bulge: 0 },
  ]);
  expect(p.pieces[0]?.holes).toEqual([{ center: { x: 146304, y: 48768 }, diameterTicks: 4064 }]);
});
it('no $INSUNITS + auto → DXF_UNITS_UNKNOWN and no pieces; units "mm" → 192000 × 128000', () => {
  /* Review Focus 1 */
});
it("lines-arcs-mm.dxf → A then B, the inner LINE rect is A's cut-out, B's top bulge ≈ 1 (1e-12)", () => {
  /* … */
});
it('open-corner-in.dxf → 2 × DXF_OPEN_LOOP, the first at 10", 9 7/8" with the nearest end 3/8" away (default); LASER_MEASURE_PROFILE closes it with DXF_CORNER_EXTENDED', () => {
  /* Review Focus 3 */
});
it('three LINEs ending at one point → DXF_BRANCHING', () => {
  /* … */
});
it('a 0.05" CIRCLE inside a piece (a measurement point as a circle) → DXF_TINY_CIRCLE_IGNORED, no hole', () => {
  /* … */
});
it('a figure-8 outline → DXF_SELF_INTERSECTING; a donut with an island → 2 pieces + DXF_ISLAND', () => {
  /* … */
});
it('ELLIPSE on an outline layer → DXF_ENTITY_UNSUPPORTED; on an ignored layer → only counted', () => {
  /* … */
});
it('layer roles: "hole*" matches "HOLES-2"; the first match wins; the layer table lists counts per type', () => {
  /* … */
});
it('DxfImportProfile rejects joinToleranceTicks 2033 and an unknown role', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/render/src/dxf/read/read.test.ts`
Expected: FAIL.

- [ ] **Step 3: Generate the fixtures, then implement.**

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/w -w /w python:3.12-slim \
  sh -c 'pip install -q --root-user-action=ignore ezdxf==1.4.5 && python scripts/dxf/make-fixtures.py fixtures/dxf'
```

Expected: 8 files written, and `git status` shows only `fixtures/dxf/`. The script deletes `$INSUNITS` from the R12 file's header if ezdxf wrote it. Then implement `loops.ts`, `pieces.ts`, `profile.ts` and `readDxf`.

- [ ] **Step 4: Run the tests to verify they pass** (same command as Step 2). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/render fixtures/dxf scripts/dxf/make-fixtures.py && git commit -m "feat(render): DXF import: loop joining, corner extension, nesting, layer profiles and SYNTHETIC ezdxf fixtures"
```

### Deviations (Tasks 5–7, as built)

- `Path` has no `circle` field: a CIRCLE is a closed 2-point path joined by half-circle arcs, the same form as a polyline circle, so `pieces.ts` detects both one way.
- `toPaths(file, ticksPerUnit)` takes the units chosen by `readDxf` (default inches) for the spline and flatness tolerances. Its diagnostics carry `layer`, so `readDxf` drops findings on ignored layers. Findings are deduped per layer + code (+ entity type for `DXF_ENTITY_UNSUPPORTED`).
- z that varies by at most 1/64" counts as flat (laser measures write noisy z).
- Extra codes: `DXF_DEGENERATE_ENTITY` (warning, zero radius or sweep), `DXF_BLOCK_MISSING` (warning), `DXF_TOO_MANY_VERTICES` (error, a loop over flat-glass `RingInput`'s 5000). `DXF_TOO_LARGE` also covers `|bulge| > 100` (RingInput's cap; huge bulges overflow arc centres to NaN). Blocks nested deeper than 8 are `DXF_TOO_BIG`; INSERTs count towards the entity cap so INSERT-only fan-outs stop. SPLINE degree is capped at 25, and a spline with 2500+ knot spans is `DXF_TOO_BIG` before evaluation.
- Ends join only within one layer role. More than 100 open ends give one `DXF_OPEN_LOOP` summary and skip corner extension (both are O(n²)). More than 500 closed outlines is `DXF_TOO_MANY_PIECES` before nesting.
- Layer globs support `*` only (`?` is literal); `layerRoles(profile)` returns a memoised lookup instead of `roleOf`.
- Fixtures: `open-corner-in.dxf` uses open per-edge LWPOLYLINEs (the FlexiCAD shower export) instead of LINEs; `reverse-extrusion-mm.dxf` (Proliner "Reverse Extrusion Direction") is added, so there are 9 files. `fixtures.test.ts` checks them at path level, `read.test.ts` end to end.

### Task 8: Round trip, flat-glass DXF goldens and the ezdxf audit

**Files:**

- Create: `packages/render/src/dxf/read/round-trip.test.ts`, `packages/render/src/dxf/__golden__/flat-{arch-top-mirror,backsplash-96x18,sneeze-guard-48x30}.dxf`, `scripts/dxf/audit.py`, `scripts/dxf-audit.sh`
- Modify: `.github/workflows/ci.yml` (one step in `verify`, after Test)

**Interfaces:**

- Consumes: `writeDxf`, `readDxf`, `OPENGLAZIER_DXF_PROFILE`, `FLAT_TEMPLATES`, `solveById`.
- Produces: `scripts/dxf-audit.sh [files…]` (default: every `__golden__/*.dxf` and every `fixtures/dxf/*.dxf` except `corrupt-*`). It exits non-zero on any ezdxf `recover` or `audit` **error**, or on any fix whose code is not in `ALLOWED_FIXES = {110}` (`shortcut: the writer emits no handles; ezdxf repairs the LAYER table head handle. Add handles if a CAM package refuses the file.`).

- [ ] **Step 1: Write the failing tests**

```ts
it('writeDxf → readDxf: outer, bulges, shape holes, holes and catalogue cut-outs within 1 tick', () => {
  // panel: 20" × 30" with a 0.5-bulge top, a 4"×2" shape hole, hole Ø 1/2" at (3",3"), cutout def 'slot' 4"×1" at (8",10"); minX = 0
  const [p] = readDxf(
    writeDxf([panel], { includeCutouts: true, cutouts }),
    OPENGLAZIER_DXF_PROFILE,
  ).pieces;
  expectRingWithin(p.outer, normalise(panel.shape).outer, 1); // each vertex |Δ| ≤ 1 tick, |Δbulge| ≤ 1e-9
  expect(p.holes).toEqual([{ center: { x: 24384, y: 24384 }, diameterTicks: 4064 }]);
  expect(p.cutouts).toHaveLength(2); // the shape hole (CUT layer, nested) and the slot (CUTOUTS layer)
});
it('two panels side by side → 2 pieces, each re-origined to (0,0) and equal', () => {
  /* … */
});
it.each(['arch-top-mirror', 'backsplash-96x18', 'sneeze-guard-48x30'])(
  'flat template %s: golden DXF, and reading it back gives one piece per panel with the same area',
  async (id) => {
    const dxf = writeDxf(solve(id).panels, { includeCutouts: true });
    await expect(dxf).toMatchFileSnapshot(`../__golden__/flat-${id}.dxf`);
    /* pieces.length === panels.length; |area(piece) − area(panel.shape)| ≤ perimeter × 1 tick */
  },
);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/render/src/dxf/read/round-trip.test.ts`
Expected: FAIL (no goldens yet, so the first run writes them; fix any round-trip mismatch in Task 7's code, not in the test).

- [ ] **Step 3: Implement the audit.** `audit.py`: for each file, `ezdxf.readfile` must succeed, then check `recover.readfile` + `doc.audit()` errors and fixes as above, printing `file: OK (n entities)`. The CI step:

```yaml
- name: DXF audit (ezdxf, an independent reader)
  run: python3 -m venv /tmp/ezdxf && /tmp/ezdxf/bin/pip install -q ezdxf==1.4.5 && /tmp/ezdxf/bin/python scripts/dxf/audit.py
```

`scripts/dxf-audit.sh` runs the same in `python:3.12-slim` via `docker run --rm`.

- [ ] **Step 4: Run the tests and the audit**

Run: `pnpm exec vitest run packages/render/src/dxf/ && bash scripts/dxf-audit.sh`
Expected: PASS, then 11 lines `…: OK`, exit 0 (4 goldens and 7 fixtures). Measured today: `20x30.dxf` gives readfile OK, 0 errors, 1 fix (code 110).

- [ ] **Step 5: Commit**

```bash
git add packages/render scripts .github/workflows/ci.yml && git commit -m "test(render): DXF write→read round trip within 1 tick, flat-glass DXF goldens, ezdxf audit in CI"
```

---

## Lane C: api

### Task 9: Contract, migration, DXF profiles and the panel library

**Files:**

- Create: `docs/contracts/flat-glass.md` (v1), `packages/contracts/src/flat-glass.ts`, `apps/api/prisma/migrations/0006_flat_glass/migration.sql`, `apps/api/src/modules/flat-glass/{routes.ts,service.ts,flat-glass.test.ts}`
- Modify: `packages/contracts/src/index.ts` (export), `packages/contracts/src/design.ts` + `docs/contracts/design.md` (`moduleId` gains `"flat-glass"`), `apps/api/prisma/schema.prisma` (block `// ── flat-glass (0006_flat_glass) ──`), `apps/api/src/app.ts` (register routes), `apps/api/src/contract.test.ts` (one block)

**Interfaces:**

- Consumes: the catalog CRUD pattern (`version` on PUT, 409 on stale or name clash), `DxfImportProfile` (render), `Piece` (core), `fieldError`, `ValidationError`.
- Produces (contract v1):

| Route                                    | Request                                            | Response                                                                        |
| ---------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /api/dxf-import-profiles`           |                                                    | `200 DxfImportProfileDto[]` (saved only; built-ins live in the web from render) |
| `POST /api/dxf-import-profiles`          | `{ name, profile }`                                | `201` · `400` (paths under `profile.`) · `409` (name taken)                     |
| `PUT /api/dxf-import-profiles/:id`       | `{ name, profile, version }`                       | `200` (version + 1) · `400` · `404` · `409`                                     |
| `DELETE /api/dxf-import-profiles/:id`    |                                                    | `204` · `404`                                                                   |
| `GET/POST/PUT/DELETE /api/panel-library` | `{ name, piece }` (+ `version`)                    | the same shapes; `piece` validated by flat-glass `Piece` (paths under `piece.`) |
| `POST /api/dxf-imports/preview`          | multipart `file` (≤ 10 MiB), `profile` (JSON text) | `200 DxfPreviewDto` · `400` · `413` · `422 DXF_*` · `422 CPU_TIMEOUT` (Task 10) |

`DxfPreviewDto = { source: { fileKey, fileName }, units, layers, pieces, diagnostics, input: FlatGlassInput | null, result: DesignResult | null, resultHash: string | null }`.

```ts
export const DxfImportProfileDtoSchema,
  DxfImportProfileInputSchema,
  PanelLibraryItemDtoSchema,
  PanelLibraryItemInputSchema,
  DxfPreviewSchema; // + inferred types
export const DXF_MAX_BYTES = 10 * 1024 * 1024;
```

Tables: `dxf_import_profiles(id uuid v7, name text unique, profile jsonb, created_at, updated_at, version int, created_by uuid?)` and `panel_library(… name unique, piece jsonb …)`.

- [ ] **Step 1: Write the failing tests** (`flat-glass.test.ts`, `buildDbTestApp` + `completeSetup`)

```ts
it('profiles: create 201 → list → PUT with version 0 → version 1 → stale PUT 409 → DELETE 204 → 404', async () => {
  /* … */
});
it('a bad profile answers 400 with path profile.joinToleranceTicks', async () => {
  /* 2033 */
});
it('a duplicate profile name answers 409', async () => {
  /* … */
});
it('panel library: a piece with a 2-vertex straight custom ring answers 400 at piece.shape.outer.vertices', async () => {
  /* … */
});
it('panel library: a valid piece round-trips byte-equal', async () => {
  /* … */
});
```

Plus `contract.test.ts`: every new route, its success schema and one refusal.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter api exec vitest run src/modules/flat-glass src/contract.test.ts`
Expected: FAIL (404s).

- [ ] **Step 3: Implement** the migration, the Prisma models, `service.ts` (Prisma, like `catalog/service.ts`; zod errors → `ValidationError` with prefixed paths) and `routes.ts`.

- [ ] **Step 4: Run the tests to verify they pass** (same command). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docs/contracts packages/contracts apps/api && git commit -m "feat(flat-glass): contract flat-glass.md v1, DXF import profiles and panel library CRUD (0006_flat_glass)"
```

### Task 10: The `dxf.import` CpuPool task and the preview route

**Files:**

- Modify: `apps/api/src/shared/cpu/tasks.ts`, `apps/api/src/modules/flat-glass/{routes.ts,service.ts,flat-glass.test.ts}`, `apps/api/src/app.ts` (`activeRules: () => DESIGN_DEFAULT_RULES`), `apps/api/src/modules/design/parity.test.ts` (flat templates)

**Interfaces:**

- Consumes: `readDxf`, `DxfReadError`, `flatInputFromImport`, `solveById`, `resultHash`, `ObjectStorage.put`, `DomainError`, `SolveContext` (the same `CATALOG` and units as `save-design.ts`).
- Produces:

```ts
// tasks.ts
readonly 'dxf.import': {
  readonly in: { readonly bytes: Uint8Array; readonly profile: DxfImportProfile; readonly source: { fileKey: string; fileName: string }; readonly ctx: SolveContext };
  readonly out: Omit<DxfPreviewDto, 'source'>;
};
// service.ts
preview(file: { fileName: string; bytes: Uint8Array }, profileJson: string): Promise<DxfPreviewDto>;
```

The task decodes with `new TextDecoder('utf-8')` and calls `readDxf`. A `DxfReadError` is rethrown as `DomainError(code, message)` (worker.ts already carries those over the thread). If the preview has pieces and no error diagnostics, the task builds `flatInputFromImport(pieces, { glass: profile.glass, edgework: profile.edgework, source })` and solves it. Otherwise `input`, `result` and `resultHash` are null. The service stores the bytes first (`storage.put(bytes, 'application/dxf')`, whose key is the sha256) and passes `timeoutMs` from its deps (default 5000).

- [ ] **Step 1: Write the failing tests**

```ts
it('lwpoly-arch-in.dxf preview → 1 piece; result panel cut 292608 × 536448; source.fileKey = sha256 of the file', async () => {
  /* … */
});
it('POST /api/designs with the preview input → 201 flat-glass with the preview resultHash', async () => {
  /* … */
});
it.each([
  ['corrupt-truncated.dxf', 'DXF_CORRUPT'],
  ['AC1032 bytes', 'DXF_IS_DWG'],
  ['vertical-plane-in.dxf (no pieces)', null],
])('%s', async () => {
  // whole-file codes → 422 problem+json with that code; a file with only per-entity errors → 200 with input null
});
it('a file over 10 MiB → 413 before the CpuPool', async () => {
  /* … */
});
it('a parse over the time limit → 422 CPU_TIMEOUT', async () => {
  /* service deps timeoutMs: 1 */
});
it('parity: every flat template solved in the CpuPool has the core golden hash', async () => {
  /* extends parity.test.ts */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter api exec vitest run src/modules/flat-glass src/modules/design/parity.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** the task, the service method and the route (multipart as in `import.routes.ts`, with `limits: { fileSize: DXF_MAX_BYTES, files: 1, fields: 2 }`). `app.ts` switches to `DESIGN_DEFAULT_RULES`, so new shower and flat designs both snapshot every module's params.

- [ ] **Step 4: Run the tests and the gate**

Run: `pnpm --filter api exec vitest run src/modules && pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck`
Expected: PASS. depcheck stays green: `routes.ts` imports no design module.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(flat-glass): DXF preview through the CpuPool (parse + solve), file kept in storage, merged default rules"
```

### Deviations (Tasks 8–10, as built)

- The writer emits one handle (`5` / `2`) on the LAYER table head, so ezdxf's `recover` and `audit` report 0 errors and 0 fixes; `audit.py` allows no fixes at all (no `ALLOWED_FIXES`). `scripts/dxf-audit.sh` audits 12 files: 4 goldens and the 8 readable fixtures.
- The round trip checks every flat-glass **and** shower template panel by panel (each vertex within 1 tick, bulges within 1e-9, drilled holes exact, cut-out count), which is stronger than the area check.
- Profiles and pieces are validated in `service.ts` (contracts may import only `core/units`, and routes may not import design modules) and stored with their defaults filled in. The service reuses catalog's `resource`, `crudRoutes` and `readForm`, now exported.
- `DxfPreviewDto.source` is `{ fileKey, fileName }`; `input.source` adds `kind: "dxf"`. The file name is cut to 255 characters (the input schema's cap). `profile` is a required form field (send `{}` for the defaults). Over 10 MiB answers `413 REQUEST_REJECTED`, as the other uploads do.
- The preview solves with the same `activeRules`, `units` and catalogue as `POST /api/designs`, so its `resultHash` is the saved one (tested).

---

## Lane D: web

### Task 11: The flat-glass designer page

**Files:**

- Create: `apps/web/src/features/design/{FlatGlassDesignerPage.tsx,flat-form.ts,flat-form.test.ts}`, `apps/web/src/routes/flat-glass.test.tsx`
- Modify: `apps/web/src/router.tsx` (route `designs/flat-glass`, search `{ template?: string; design?: string }`), `apps/web/src/mocks/design-handlers.ts` (solve with `DESIGN_DEFAULT_RULES` for new designs)

**Interfaces:**

- Consumes: `DESIGN_MODULES['flat-glass'].templates()`, `FLAT_DEFAULT_RULES`, `useLiveSolve`, `Viewer3D`, `drawPanelSvg`, `Diagnostics`, `designApi`, `downloadDxf`, `parseLength`, `formatMeasured`, `formatCut`.
- Produces:

```ts
export interface FlatField {
  readonly key: string;
  readonly label: string;
  readonly ticks: number | undefined;
  readonly optional: boolean;
}
export function fieldsOf(input: FlatGlassInput): readonly FlatField[]; // keys like 'pieces.0.width', 'wall.width', 'wall.outlets.1.x'
export function setField(
  input: FlatGlassInput,
  key: string,
  ticks: number | undefined,
): FlatGlassInput;
export function addPiece(input: FlatGlassInput, kind: PieceShape['kind']): FlatGlassInput; // ids p1, p2 … (the next free)
export function addOutlet(
  input: FlatGlassInput,
  kind: 'single-gang' | 'double-gang',
): FlatGlassInput;
export function FlatGlassDesignerPage(): JSX.Element;
```

The page follows `ShowerDesignerPage`: templates, measures in the install's units, live solve, 3D, one SVG per panel, cut list, hardware, diagnostics, Save (POST then PUT with `version` and `clientHash`; 409 → "Changed elsewhere — reload"), and DXF download.

- Pieces mode: add/remove pieces (shape kind, qty, thickness, edgework, holes x/y/Ø, rect cut-outs). Custom pieces show their outline read-only.
- Wall mode: width, height, panel count, fixing, outlets.
- `?design=<id>` loads a stored design with `designApi.get`, which is how an imported design opens.
- "Save piece to library" (`POST /api/panel-library`) and "Add from library".

- [ ] **Step 1: Write the failing tests**

```ts
it('fieldsOf/setField round-trip wall.width; setField on pieces.1.height edits only piece 2', () => {
  /* … */
});
it('backsplash template → cut list shows three rows 31 7/8" × 17 3/4" and no blocking problems', async () => {
  /* render route */
});
it('typing wall width "100" → each panel 33 3/16" (formatCut rounds down)', async () => {
  /* 269917 ticks */
});
it('?design=<id> loads the stored flat design and Save sends PUT with its version', async () => {
  /* MSW */
});
```

Add the flat templates to `e2e/shower-parity.spec.ts`'s module/template loop: the hashes match in Chromium, Firefox and WebKit.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter web exec vitest run src/features/design/flat-form.test.ts src/routes/flat-glass.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement** the page and its helpers.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command, then `pnpm --filter web e2e:docker -- shower-parity.spec.ts`
Expected: PASS; the parity spec passes in all three engines.

- [ ] **Step 5: Commit**

```bash
git add apps/web && git commit -m "feat(web): /designs/flat-glass designer for pieces and glass/mirror walls with live solve, 3D, drawings and save"
```

### Task 12: The DXF import page

**Files:**

- Create: `apps/web/src/features/design/{DxfImportPage.tsx,flat-api.ts}`, `apps/web/src/mocks/flat-glass-handlers.ts`, `apps/web/src/routes/dxf-import.test.tsx`, `apps/web/e2e/flat-glass.spec.ts`
- Modify: `apps/web/src/router.tsx` (route `designs/import-dxf`), `apps/web/src/mocks/browser.ts` and `apps/web/src/test/server.ts` (add `...flatGlassHandlers`)

**Interfaces:**

- Consumes: Task 9's contract and zod, `OPENGLAZIER_DXF_PROFILE`, `LASER_MEASURE_PROFILE`, `DxfImportProfile`, `drawPanelSvg`, `designApi.create`.
- Produces:

```ts
export const flatApi: {
  profiles(): Promise<DxfImportProfileDto[]>;
  saveProfile(
    i: DxfImportProfileInput,
    id?: string,
    version?: number,
  ): Promise<DxfImportProfileDto>;
  preview(file: File, profile: DxfImportProfile): Promise<DxfPreviewDto>;
  library(): Promise<PanelLibraryItemDto[]>;
  saveToLibrary(i: PanelLibraryItemInput): Promise<PanelLibraryItemDto>;
};
export function DxfImportPage(): JSX.Element;
```

Flow: pick a file and a profile (built-ins first, then saved) → preview. The page shows:

- the declared and used units, with a units select that overrides them;
- the layer table (name, entity counts, a role select per layer);
- diagnostics, with errors first;
- one SVG per resulting panel, and the cut list.

Changing a role or the units re-runs the preview. "Save as profile…" stores the edited profile. "Create design" is disabled while any error is present; it POSTs `{ moduleId: 'flat-glass', input }` and navigates to `/designs/flat-glass?design=<id>`. A hint under the file picker gives the export settings: FlexiCAD "Turn all elements to horizontal" + "Project elements to Z=0", explode splines; Proliner Output "Contours", Format "Lines & Arcs" or "2D Polylines".

The MSW mock refuses whatever the api refuses: no file or an empty one → 400 at `file`; a profile that fails `DxfImportProfile` → 400 at `profile.*`; a file starting with `AC10` → 422 `DXF_IS_DWG`. Otherwise the handler runs the real `readDxf` and the solve (the code the CpuPool runs) and takes the file key from `crypto.subtle.digest('SHA-256')`, so the mock's previews are real.

- [ ] **Step 1: Write the failing tests**

```ts
it('upload lwpoly-arch-in.dxf with the OpenGlazier-style roles → 1 panel 36" × 66", Create enabled', async () => {
  /* MSW */
});
it('polyline-r12-mm.dxf → DXF_UNITS_UNKNOWN shown and Create disabled; picking mm → 1 panel 23 9/16" × 15 11/16"', async () => {
  // 192000 ticks = 23.622" and 128000 = 15.748"; formatCut rounds down to 1/16"
});
it('setting layer CUTOUTS to "ignore" re-previews with no cut-out', async () => {
  /* … */
});
it('a DWG answers 422 DXF_IS_DWG and the page says "Export a DXF from your measuring software"', async () => {
  /* … */
});
```

`e2e/flat-glass.spec.ts` (mock): backsplash template → 3 cut-list rows; import `lwpoly-arch-in.dxf` → Create → the designer shows `36"` × `66"` and 3D. Plus one `e2e:real` case: the same import against the real api and Postgres.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter web exec vitest run src/routes/dxf-import.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement** the page, `flatApi` and the mock.

- [ ] **Step 4: Run the tests and the e2e**

Run: the same command, then `pnpm --filter web e2e:docker -- flat-glass.spec.ts && pnpm e2e:real`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web && git commit -m "feat(web): DXF import wizard with layer roles, units override, diagnostics preview, profiles and create-design"
```

### Deviations (Tasks 11–12, as built)

- A saved flat-glass design opens at `/designs/flat-glass/$designId` (the shower pattern), not `?design=<id>`; "Create design" and `/designs` rows go there. `/designs` offers every shower and flat-glass template in one grouped picker, plus "Import a DXF".
- `FlatField.key` is the value's JSON path in the input (`wall.width.valueTicks`, `pieces.0.features.1.center.x`), so `setField` is one generic setter; a stale key changes nothing. Fields carry a `section` (`wall`, `outlets`, `pieces.<i>`). Extra helpers: `addHole`, `addCutout`, `setShapeKind`, `addLibraryPiece`, `nextId`.
- `designer-shell.tsx` (`useDesignDraft`, `SaveBar`, `LengthInput`, `Views`, `ResultColumn`, `CutList`) is extracted from `ShowerDesignerPage`; both designers use it. The cut list also counts shape-hole cut-outs.
- The form edits shape, sizes, qty, sizes-from, glass, thickness, edgework (one kind per piece), holes and rectangular cut-outs; walls edit width, height, panel count, fixing, glass and outlets. Per-edge edgework, notches, corner clips and per-panel wall widths come from JSON or DXF only. Custom (imported) outlines are read-only.
- `flatApi.saveProfile` only POSTs ("Save as profile"); saved profiles are not edited in the web yet.
- The import page draws the file as read in the browser (render now exports `readGroups`, `toPaths` and `UNIT_TICKS`), each layer in its role colour, with a ring at the point a `DXF_OPEN_LOOP` or `DXF_CORNER_EXTENDED` message names. `shortcut:` the point is parsed from the message, since the contract's `Diagnostic` has none.
- Built-in profiles: "Laser measure (Flexijet / Proliner)" (the default) and "OpenGlazier DXF". Changing a layer's role puts an exact-name rule first. "Create design" names the design after the file and sends no `clientHash`.
- The mock design create snapshots `DESIGN_DEFAULT_RULES` (the same one-line change as 05a Task 18). jsdom cannot send its own Blobs in a fetch body, so `dxf-import.test.tsx` uses Node's `File` and `FormData`, and the mock tests `typeof file === 'string'` instead of `instanceof Blob`.
- e2e (mock): the import → create case uses `open-corner-in.dxf` (corner extension is the Flexijet case); the parity spec solves both modules' templates with `DESIGN_DEFAULT_RULES`. e2e:real: `phase5b.spec.ts` imports `open-corner-in.dxf` through Caddy as 05a Task 18's saved owner (`OWNER_STATE`) and checks the browser hash equals the stored one.

---

## Phase exit (05b)

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build && bash scripts/dxf-audit.sh
```

Expected: exit 0, `packages/core` coverage ≥ 90%, and every audited DXF `OK`. Then check roadmap Phase 5's flat-glass and DXF exit criteria:

- 96" wall, 3 panels, 2 outlets (Task 3);
- the LWPOLYLINE, POLYLINE, LINE, ARC and CIRCLE fixtures in inches and mm, with layer roles, import as flat-glass designs (Tasks 7, 10, 12);
- export → re-import within 1 tick (Task 8).

When the owner's Flexijet exports arrive (IN-3), add them to `fixtures/dxf/real/` with expected sizes, and turn `LASER_MEASURE_PROFILE` into a real "Flexijet" profile.

## Open questions for the owner (none block the build)

1. Can you send 2–3 FlexiCAD DXF exports (a mirror, a shower panel from the Shower module, anything with a cut-out) and tell us whether you export in mm or inches? They become fixtures and set the Flexijet profile's layer names and corner tolerance.
2. In your FlexiCAD exports, do the corners of a glass piece meet, or does each edge stop short (the straightened-edge export)? This decides whether the 1/2" corner extension is on by default.
3. For mirror walls and backsplashes, what gaps does your fabricator use at the wall ends and between panels, and what outlet cut-out size (box size plus clearance)? All of them are SYNTHETIC today: 1/8", 1/16", 2 1/2" × 4 1/4".
