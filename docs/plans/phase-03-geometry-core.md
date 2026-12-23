# Phase 3: Geometry Core, Designer Shell, Drawings, DXF and 3D Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** A designer shell that solves a minimal `test-panel` module live in the browser and authoritatively on the server, and produces validation diagnostics, a live price, an SVG shop drawing, a DXF file and a 3D view. Every later designer plugs into it.

**Architecture:** The geometry, the design-rule schema, validation and the module SPI are pure code in `packages/core` (folders `geometry/`, `design-engine/`, `design-modules/`). `packages/render` turns a `DesignResult` into SVG (`drawings/`), DXF (`dxf/`) and a three.js scene (`scene3d/`). The api solves on save in the `CpuPool` (`design.solve`); the browser solves the same code in a Comlink Web Worker. A deterministic `resultHash` proves that both give the same result. `design` is a fully layered context.

**Tech Stack:** TypeScript strict, zod 4, fast-check, `clipper2-js` (integer `Path64`), Comlink, three.js + react-three-fiber, `dxf-parser` (tests only), Piscina, Fastify, Prisma, React + Mantine, Playwright.

**Spec:** [`../spec.md`](../spec.md) (§1.1 rows D2, D4, D5, D11–D14, D16, D17; §1.7 row O9; §1.2 row Q4; §2.1 dependency rules; §2.5 Length rounding; §2.6 design engine; §4 threading; §5 diagnostics; §7). Roadmap: [`../roadmap.md`](../roadmap.md), Phase 3.

## Global Constraints

- All coordinates and lengths are integer **ticks** (`TICKS_PER_INCH = 8128`, `TICKS_PER_MM = 320`). Angles and bulges are plain `number`s, because they are not lengths.
- `core` folder layering: `units` ← `geometry` ← `design-engine` ← `design-modules`, enforced by dependency-cruiser folder rules. `render` imports `core` only.
- The design engine is pure: no I/O, no `Date`, no `Math.random`, no `process`, no `fetch`. It returns `Diagnostic[]` for every expected problem and never throws for user input.
- Display rounding: a **measured** length rounds to the nearest 1/16" (cutouts 1/32"). A **cut size** on drawings, cut lists and DXF labels rounds **down** to 1/16".
- Validation defaults (all editable): hole edge to glass edge ≥ max(¼", 2 × thickness); hole diameter ≥ thickness; notch inside radius ≥ 3/16"; door weight ≤ hinge-pair rating at a glass density of 2.5 g/cm³; oven limits 96" × 130"; mandatory measures present; glass-wall measures sum to the wall minus clearances within 1/32".
- `module.version` is bumped whenever a module's golden output changes, and a test asserts this.
- 90% line and branch coverage on `packages/core`.
- Lint, typecheck, test and depcheck must pass after every task.

## Review Focus

1. **A hole placed exactly at the minimum edge distance** must pass, and one tick closer must fail. Off-by-one at the boundary means bad glass orders (Task 4).
2. **Metric input on an imperial install** (`924mm`): it must store 295 680 ticks exactly and display `36 3/8"` (Task 10).
3. **A browser solve that times out or throws** (a bad module or a huge input) must show an error diagnostic and keep the UI responsive. The last good result stays on screen (Task 7).
4. **A custom polygon with duplicate consecutive vertices or a zero-length edge** is normalised before drawing or DXF, and never writes a degenerate entity (Task 1, Task 9).
5. **A feature placed outside the panel, or overlapping another feature,** is a diagnostic naming both feature ids, not an exception (Task 3).

---

## File structure

```
packages/core/src/geometry/
  types.ts  ring.ts  measure.ts  clip.ts  features.ts  normalise.ts
packages/core/src/design-engine/
  diagnostics.ts  rules.ts  validation.ts  weight.ts  spi.ts  registry.ts  hash.ts  canonical-json.ts
packages/core/src/design-modules/
  index.ts                         # DESIGN_MODULES registry (const map)
  test-panel/{schema,solve,templates}.ts
packages/core/src/units/format.ts  # formatMeasured(), formatCut()
packages/core/src/units/parse.ts   # (exists) + unicode fraction/minus/'' normalisation
packages/render/src/drawings/svg.ts
packages/render/src/dxf/writer.ts
packages/render/src/scene3d/build.ts
packages/pricing/src/from-design.ts          # toPricingInput()
apps/api/src/shared/cpu/tasks.ts             # + 'design.solve', 'dxf.write', 'svg.draw'
apps/api/src/modules/design/
  domain/design.ts  application/save-design.ts  infrastructure/design.repo.ts  interface/routes.ts  index.ts
apps/api/prisma/migrations/0004_design/migration.sql
apps/web/src/workers/design.worker.ts
apps/web/src/features/design/{useLiveSolve.ts,DesignerShell.tsx,Inspector.tsx,Viewer3D.tsx,DiagnosticsPanel.tsx,CostingPanel.tsx}
e2e/phase3-designer.spec.ts
```

---

### Task 1: Geometry primitives

**Files:**

- Create: `packages/core/src/geometry/{types,ring,measure,normalise}.ts`
- Test: `packages/core/src/geometry/ring.test.ts`, `measure.test.ts`, `normalise.test.ts`

**Interfaces:**

- Consumes: `TICKS_PER_INCH`.
- Produces:

```ts
export interface Vec2 {
  readonly x: number;
  readonly y: number;
} // ticks
export interface Vertex extends Vec2 {
  readonly bulge: number;
} // tan(θ/4) of the arc to the next vertex; 0 = straight
export interface Ring {
  readonly vertices: readonly Vertex[];
} // outer CCW, holes CW
export interface Shape {
  readonly outer: Ring;
  readonly holes: readonly Ring[];
}
export function rect(wTicks: number, hTicks: number, at?: Vec2): Shape;
export function cross(o: Vec2, a: Vec2, b: Vec2): number; // exact integer for |coords| ≤ 100 ft
export function area2(r: Ring): number; // twice the signed straight-edge area, exact
export function area(s: Shape): number; // ticks², arc segments included, rounded half away from zero
export function edgeLengths(r: Ring): readonly number[]; // per edge, arcs by arc length, rounded
export function perimeter(r: Ring): number;
export function bbox(s: Shape): {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
};
export function pointInRing(p: Vec2, r: Ring): 'inside' | 'outside' | 'boundary'; // straight edges; arcs tessellated at 1/64"
export function normalise(s: Shape): Shape; // drops duplicate consecutive vertices and zero-length edges; fixes winding
```

- [ ] **Step 1: Write the failing tests**

```ts
const IN = 8128;
it('property: area(rect(w,h)) is exact for w, h ≤ 120"', () =>
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 120 * IN }),
      fc.integer({ min: 1, max: 120 * IN }),
      (w, h) => {
        expect(area(rect(w, h))).toBe(w * h);
        expect(Number.isSafeInteger(w * h)).toBe(true);
      },
    ),
  ));
it('cross product of 100 ft coordinates stays a safe integer', () => {
  const F = 100 * 12 * IN;
  expect(Number.isSafeInteger(cross({ x: 0, y: 0 }, { x: F, y: F - 1 }, { x: F - 1, y: F }))).toBe(
    true,
  );
});
it('a semicircle-topped 24" × 12" + r12" arch has area 288 + 72π in²', () => {
  expect(area(arch(24 * IN, 12 * IN)) / IN ** 2).toBeCloseTo(288 + 72 * Math.PI, 3);
});
it('edgeLengths of rect 20"×30" are [20,30,20,30]"', () =>
  expect(edgeLengths(rect(20 * IN, 30 * IN).outer).map((l) => l / IN)).toEqual([20, 30, 20, 30]));
it('pointInRing: corner → boundary, centre → inside, far → outside', () => {
  /* … */
});
it('normalise drops a duplicate vertex and a zero-length edge', () => {
  expect(normalise(withDuplicate(rect(IN, IN))).outer.vertices).toHaveLength(4);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/geometry/`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

Arc segment area is `r²(θ − sin θ)/2`, signed by the bulge. Only the arc terms use floats; the result is rounded once at the end.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(geometry): exact integer polygon/arc primitives in ticks"
```

---

### Task 2: Offsets and booleans with clipper2

**Files:**

- Create: `packages/core/src/geometry/clip.ts`
- Modify: `packages/core/package.json` (`clipper2-ts`)
- Test: `packages/core/src/geometry/clip.test.ts`

**Interfaces:**

- Consumes: `Shape`, `area`, `normalise`.
- Produces: `offset(s: Shape, deltaTicks: number): Shape[]`, `union(a: readonly Shape[], b: readonly Shape[]): Shape[]` and `difference(a: readonly Shape[], b: readonly Shape[]): Shape[]`. Arcs are tessellated at a 1/64" chord tolerance before clipping, and results are straight-edged.

- [ ] **Step 1: Write the failing tests**

```ts
it('union of two overlapping 120" squares has the exact integer area', () => {
  const a = rect(120 * IN, 120 * IN);
  const b = rect(120 * IN, 120 * IN, { x: 60 * IN, y: 0 });
  expect(area(union([a], [b])[0]!)).toBe(180 * IN * 120 * IN);
});
it('a 2" square hole cut from a 10" square leaves 96 in²', () =>
  expect(
    area(
      difference([rect(10 * IN, 10 * IN)], [rect(2 * IN, 2 * IN, { x: 4 * IN, y: 4 * IN })])[0]!,
    ),
  ).toBe(96 * IN * IN));
it('property: offset(−d) then (+d) of a convex rect returns the rect', () => {
  /* d ∈ [1, 2"], w, h ∈ [6", 120"] */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/geometry/clip.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Use clipper2-ts `Path64`/`Paths64` with `JoinType.Miter` for offsets, and `booleanOpWithPolyTree` so holes stay with their outer. clipper2-js (last release Jan 2024) is unmaintained; clipper2-ts (BSL-1.0, tracks PolyClipping/Clipper2) keeps coordinates as JS numbers, uses BigInt only in intermediates, and throws past 2^53. Every geometry coordinate is capped at `MAX_COORD_TICKS` = 100 ft = 9 753 600 ticks (module schemas enforce it), so cross products stay below ≈1.9e14, far under 2^53 ≈ 9.0e15. The union test above also checks that the returned coordinates are safe integers. Also exports `intersect` (Task 3's overlap check needs it).

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(geometry): clipper2 offset/union/difference on integer ticks"
```

---

### Task 3: Panel features and diagnostics

**Files:**

- Create: `packages/core/src/geometry/diagnostic.ts`, `packages/core/src/design-engine/diagnostics.ts`, `packages/core/src/geometry/features.ts`
- Test: `packages/core/src/geometry/features.test.ts`

**Interfaces:**

- Consumes: `Shape`, `difference`, `pointInRing`.
- Produces:

```ts
// geometry/diagnostic.ts (re-exported by design-engine/diagnostics.ts)
export interface Diagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string; // SCREAMING_SNAKE, stable
  readonly message: string;
  readonly target?: {
    readonly panelId?: string;
    readonly featureIds?: readonly string[];
    readonly measureId?: string;
  };
}
// features.ts
export type EdgeworkKind = 'none' | 'flat-polish' | 'pencil' | 'bevel' | 'seamed' | 'mitre';
export type Feature =
  | {
      readonly kind: 'hole';
      readonly id: string;
      readonly center: Vec2;
      readonly diameterTicks: number;
    }
  | {
      readonly kind: 'notch';
      readonly id: string;
      readonly edge: number;
      readonly offsetTicks: number;
      readonly widthTicks: number;
      readonly depthTicks: number;
      readonly radiusTicks: number;
    }
  | {
      readonly kind: 'corner-clip';
      readonly id: string;
      readonly corner: number;
      readonly legTicks: number;
    }
  | {
      readonly kind: 'cutout';
      readonly id: string;
      readonly defId: string;
      readonly at: Vec2;
      readonly rotation: 0 | 90 | 180 | 270;
    };
export interface CutoutDef {
  readonly id: string;
  readonly name: string;
  readonly shape: Shape;
} // origin at its reference point
export function applyFeatures(
  base: Shape,
  features: readonly Feature[],
  defs: ReadonlyMap<string, CutoutDef>,
): { readonly shape: Shape; readonly diagnostics: readonly Diagnostic[] };
```

Put `Diagnostic` in `packages/core/src/geometry/diagnostic.ts` (geometry must not import design-engine), and re-export it from `design-engine/diagnostics.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
it('a hole outside the panel → FEATURE_OUTSIDE_PANEL error targeting that feature, shape unchanged', () => {
  const r = applyFeatures(
    rect(20 * IN, 30 * IN),
    [{ kind: 'hole', id: 'h1', center: { x: 40 * IN, y: 5 * IN }, diameterTicks: IN / 2 }],
    new Map(),
  );
  expect(r.diagnostics).toEqual([
    expect.objectContaining({
      severity: 'error',
      code: 'FEATURE_OUTSIDE_PANEL',
      target: { featureIds: ['h1'] },
    }),
  ]);
  expect(area(r.shape)).toBe(20 * IN * 30 * IN);
});
it('two overlapping holes → FEATURES_OVERLAP naming both', () => {
  /* target.featureIds = ['h1','h2'] */
});
it('a corner clip of 1" legs removes 0.5 in²', () => {
  /* area = 600 in² − 0.5 in² */
});
it('an unknown cutout def → CUTOUT_DEF_MISSING, not a throw', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/geometry/features.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Each feature becomes a cutter `Shape`, subtracted with `difference`. Notches are built from the edge's direction vector, with `radiusTicks` arcs at the inside corners (bulge `tan(22.5°)` for 90° fillets).

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(geometry): holes, notches, clips and cutouts with diagnostics"
```

---

### Task 4: Design rules and validation

**Files:**

- Create: `packages/core/src/design-engine/{rules,validation,weight}.ts`
- Test: `packages/core/src/design-engine/rules.test.ts`, `validation.test.ts`, `weight.test.ts`

**Interfaces:**

- Consumes: `Panel` (defined here), `Feature`, `Diagnostic`, `edgeLengths`, `pointInRing`.
- Produces:

```ts
export type JunctionKind = 'wall-glass' | 'glass-glass-90' | 'glass-glass-135' | 'glass-glass-180' | 'hinge-wall' | 'hinge-glass' | 'door-panel' | 'under-door' | 'header' | 'slider-overlap';
export const DeductionRule: z.ZodObject<{ junction: …; hardwareStyle: z.ZodOptional<z.ZodString>; gapTicks: z.ZodNumber /* int ≥ 0 */ }>;
export const PlacementRule: z.ZodObject<{ role: z.ZodEnum<['hinge', 'clamp', 'pivot', 'handle']>; bands: z.ZodArray</* { upToTicks: int>0, count: int≥1 } */>; edgeOffsetTicks: z.ZodNumber }>;
export const ValidationThresholds: z.ZodObject<{ holeEdgeMinTicks; holeEdgeThicknessFactor; notchMinRadiusTicks; ovenMaxShortTicks; ovenMaxLongTicks; sumToleranceTicks; densityMgPerCm3 }>;
export const RuleSet: z.ZodObject<{ version: z.ZodNumber; deductions; placements; validation; params: z.ZodRecord<z.ZodString, z.ZodNumber> /* module-specific integer values, e.g. shower.doorWidthTicks */ }>;
export type RuleSet = z.infer<typeof RuleSet>;
export const DEFAULT_RULES: RuleSet; // holeEdgeMinTicks 2032 (¼"), factor 2, notchMinRadiusTicks 1524 (3/16"), oven 96"×130", sumToleranceTicks 254 (1/32"), density 2500 mg/cm³
export interface Measure {
  readonly id: string;
  readonly label: string;
  readonly valueTicks: number;
  readonly accuracy: 'accurate' | 'approximate';
}
export interface Panel {
  readonly id: string;
  readonly role: 'fixed' | 'door' | 'return' | 'slider' | 'transom' | 'lite';
  readonly shape: Shape;
  readonly glass: { readonly type: string; readonly thicknessTicks: number };
  readonly edgework: readonly EdgeworkKind[];
  readonly features: readonly Feature[];
  readonly cutSize: { readonly widthTicks: number; readonly heightTicks: number };
}
export interface ValidationContext {
  readonly rules: RuleSet;
  readonly hingeRatingGrams?: ReadonlyMap<string, number | undefined>; // panelId → rating of its hinge pair; undefined = unknown
  readonly requiredMeasures: readonly string[];
  readonly measures: readonly Measure[];
  readonly sumChecks?: readonly { readonly totalId: string; readonly partIds: readonly string[]; readonly clearanceTicks: number }[];
}
export type ValidationRule = (panels: readonly Panel[], ctx: ValidationContext) => readonly Diagnostic[];
export const VALIDATION_RULES: readonly ValidationRule[];
export function validate(panels: readonly Panel[], ctx: ValidationContext): readonly Diagnostic[];
export function doorWeightGrams(p: Panel): bigint; // floor(area · thickness · density), in bigint
```

Codes: `HOLE_TOO_CLOSE_TO_EDGE`, `HOLE_TOO_SMALL`, `NOTCH_RADIUS_TOO_SMALL`, `DOOR_TOO_HEAVY`, `HINGE_RATING_UNKNOWN` (warning), `PANEL_EXCEEDS_OVEN`, `MEASURE_MISSING`, `MEASURES_DONT_ADD_UP`, `MEASURE_APPROXIMATE` (warning).

- [ ] **Step 1: Write the failing tests (one per rule, boundaries included)**

```ts
const T = 3 * 1016; // 3/8" = 3048 ticks
it('hole edge distance exactly max(¼", 2t) = ¾" passes; one tick less fails', () => {
  expect(codes(validate([panelWithHoleAt(6096 + R)], ctx))).not.toContain('HOLE_TOO_CLOSE_TO_EDGE');
  expect(codes(validate([panelWithHoleAt(6096 + R - 1)], ctx))).toContain('HOLE_TOO_CLOSE_TO_EDGE');
});
it('hole diameter = thickness passes, one tick less fails', () => {
  /* … */
});
it('notch radius 3/16" passes, 3/16" − 1 tick fails', () => {
  /* … */
});
it('3/8" 32"×76" door weighs 37 362 g', () =>
  expect(doorWeightGrams(door(32 * IN, 76 * IN, T))).toBe(37_362n));
it('that door on a 30 kg hinge pair → DOOR_TOO_HEAVY; on 45 kg → ok; rating unknown → HINGE_RATING_UNKNOWN warning', () => {
  /* … */
});
it('97" × 130" panel → PANEL_EXCEEDS_OVEN; 96" × 130" passes', () => {
  /* … */
});
it('missing required measure → MEASURE_MISSING with measureId', () => {
  /* … */
});
it('96" wall = 3 panels + 2 × 1/8" clearances ± 1/32" passes; off by 1/16" → MEASURES_DONT_ADD_UP', () => {
  /* … */
});
it('RuleSet rejects a negative gap and a fractional tick', () => {
  expect(RuleSet.safeParse(withGap(-1)).success).toBe(false);
  expect(RuleSet.safeParse(withGap(1.5)).success).toBe(false);
});
it('DEFAULT_RULES parses', () => expect(RuleSet.parse(DEFAULT_RULES)).toEqual(DEFAULT_RULES));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-engine/`
Expected: FAIL.

- [ ] **Step 3: Implement**

The weight is `area2/2 · thickness · density` in `bigint`, divided by `3200n ** 3n` (ticks³ per cm³) and by 1000 (mg → g), with floor division.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(design-engine): rule schema, seeded defaults and validation specifications"
```

---

### Task 5: Module SPI, registry, `resultHash` and the `test-panel` module

**Files:**

- Create: `packages/core/src/design-engine/{spi,hash,canonical-json}.ts`, `packages/core/src/design-modules/{index.ts,registry.ts,test-panel/schema.ts,test-panel/solve.ts,test-panel/templates.ts}`
- Modify: `.dependency-cruiser.cjs` (`design-modules` may import `geometry`)

`registry.ts` (`DESIGN_MODULES`, `solveById`) lives in `design-modules`, not `design-engine`: the engine may not import the modules it registers. `index.ts` re-exports it.

- Test: `packages/core/src/design-engine/hash.test.ts`, `packages/core/src/design-modules/test-panel/solve.test.ts`

**Interfaces:**

- Consumes: `Panel`, `RuleSet`, `validate`, `applyFeatures`.
- Produces (spec §2.6):

```ts
export type ModuleId = 'test-panel' | 'shower' | 'flat-glass' | 'entrance' | 'railing';
export interface Template<I> {
  readonly id: string;
  readonly name: string;
  readonly input: I;
}
export interface CatalogSnapshot {
  readonly cutouts: ReadonlyMap<string, CutoutDef>;
  readonly hardware: ReadonlyMap<string, HardwareSpec>;
}
export interface HardwareSpec {
  readonly sku: string;
  readonly role: 'hinge' | 'clamp' | 'pivot' | 'handle' | 'channel' | 'header' | 'track';
  readonly ratingGrams?: number;
  readonly cutoutDefId?: string;
  readonly styleIds: readonly string[];
}
export interface SolveContext {
  readonly rules: RuleSet;
  readonly catalog: CatalogSnapshot;
  readonly units: 'imperial' | 'metric';
}
export interface BomLine {
  readonly sku: string;
  readonly qty: number;
  readonly panelId?: string;
}
export interface LabourLine {
  readonly code: string;
  readonly minutes: number;
}
export interface SceneGraph {
  readonly panels: readonly {
    readonly panelId: string;
    readonly transform: readonly number[] /* 4×4 column-major, inches */;
    readonly hinge?: { readonly axis: readonly [Vec2, Vec2] };
  }[];
}
export interface PlanView {
  readonly segments: readonly {
    readonly panelId: string;
    readonly from: Vec2;
    readonly to: Vec2;
  }[];
}
export interface DesignResult {
  readonly panels: readonly Panel[];
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[];
  readonly scene: SceneGraph;
  readonly plan: PlanView;
}
export interface DesignModule<I> {
  readonly id: ModuleId;
  readonly version: number;
  readonly inputSchema: z.ZodType<I>;
  templates(): readonly Template<I>[];
  solve(input: I, ctx: SolveContext): DesignResult;
}
export function canonicalJson(v: unknown): string; // sorted keys, no whitespace, bigint as "123n"
export function resultHash(r: DesignResult): string; // FNV-1a 64-bit over canonicalJson, 16 hex chars
export function solveById(id: ModuleId, rawInput: unknown, ctx: SolveContext): DesignResult; // zod-parses input; a bad input → a result with one INPUT_INVALID error per issue, no throw
export const DESIGN_MODULES: { readonly 'test-panel': DesignModule<TestPanelInput> }; // shower, flat-glass, entrance and railing are added in Phases 4–7
```

`TestPanelInput = { widthTicks, heightTicks, glass: { type, thicknessTicks }, edgework: EdgeworkKind[4], features: Feature[], measures: Measure[] }`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['', 'cbf29ce484222325'],
  ['a', 'af63dc4c8601ec8c'],
])('fnv1a64(%j) = %s', (s, h) => expect(fnv1a64(s)).toBe(h));
it('canonicalJson sorts keys at every depth', () =>
  expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}'));
it('test-panel 20"×30" → one panel, cut size 20"×30", no errors', () => {
  const r = solveById('test-panel', TEMPLATE_20x30, ctx);
  expect([
    r.panels.length,
    r.panels[0]?.cutSize,
    r.diagnostics.filter((d) => d.severity === 'error'),
  ]).toEqual([1, { widthTicks: 20 * IN, heightTicks: 30 * IN }, []]);
});
it('an invalid input → INPUT_INVALID errors, not a throw', () => {
  expect(solveById('test-panel', { widthTicks: -1 }, ctx).diagnostics[0]?.code).toBe(
    'INPUT_INVALID',
  );
});
it('golden: resultHash of the 20"×30" template is pinned', () => {
  expect(resultHash(solveById('test-panel', TEMPLATE_20x30, ctx))).toBe(GOLDEN_HASH_V1); // set on the first green run; changing it requires bumping version
});
it('module.version matches the golden file', () =>
  expect(DESIGN_MODULES['test-panel'].version).toBe(GOLDEN.version));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-engine/hash.test.ts packages/core/src/design-modules/`
Expected: FAIL.

- [ ] **Step 3: Implement**

The FNV-1a 64-bit offset basis is `0xcbf29ce484222325n` and the prime is `0x100000001b3n`. Hash over UTF-8 bytes (`TextEncoder`), with `bigint` arithmetic masked to 64 bits. Store `GOLDEN_HASH_V1` and the result JSON in `test-panel/__golden__/20x30.json`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(design-engine): module SPI, registry, deterministic resultHash, test-panel module"
```

---

### Task 6: Server solve in the `CpuPool` and the `design` context

**Files:**

- Create: `apps/api/prisma/migrations/0004_design/migration.sql`, `apps/api/src/modules/design/{domain/design.ts,application/save-design.ts,infrastructure/design.repo.ts,interface/routes.ts,index.ts}`
- Modify: `apps/api/src/shared/cpu/tasks.ts` (`'design.solve'`), `.dependency-cruiser.cjs` (check `routes-no-solve` covers `interface/`)
- Test: `apps/api/src/modules/design/save-design.test.ts`

**Interfaces:**

- Consumes: `CpuPool`, `solveById`, `resultHash`, `CpuTimeoutError`.
- Produces:

```ts
'design.solve': { in: { readonly moduleId: ModuleId; readonly input: unknown; readonly ctx: SerializedSolveContext }; out: { readonly result: DesignResult; readonly hash: string } };
export class DesignTimeoutError extends DomainError {} // code 'DESIGN_TIMEOUT', 422
export interface SaveDesignCommand {
  readonly id?: string;
  readonly version?: number;
  readonly moduleId: ModuleId;
  readonly input: unknown;
}
export function saveDesign(cmd: SaveDesignCommand): Promise<{ readonly id: string; readonly version: number; readonly resultHash: string; readonly diagnostics: readonly Diagnostic[] }>;
// POST /api/designs, PUT /api/designs/:id, GET /api/designs/:id
```

`SerializedSolveContext` is a plain-object form of `SolveContext` (Maps become arrays of entries) that can be cloned to a worker.

- [ ] **Step 1: Write the failing tests**

```ts
it('saving stores input, result, result_hash, module_version and rules_version', async () => {
  /* … */
});
it('a solve over 5 s → 422 DESIGN_TIMEOUT problem+json', async () => {
  const app = await appWithCpu(
    slowPool /* a CpuPool fake whose run rejects with CpuTimeoutError */,
  );
  const r = await app.inject({
    method: 'POST',
    url: '/api/designs',
    payload: body,
    cookies,
    headers: csrf,
  });
  expect([r.statusCode, r.json().code]).toEqual([422, 'DESIGN_TIMEOUT']);
});
it('a stale version → 409 "changed on another device"', async () => {
  /* … */
});
it('depcheck: importing design-modules in interface/routes.ts fails', () => {
  /* run depcruise on a probe file; expect routes-no-solve */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/design/`
Expected: FAIL.

- [ ] **Step 3: Implement**

`domain/design.ts` holds the aggregate, the version check and the module-version stamp. `save-design.ts` loads the active rules and the catalogue snapshot, calls `cpu.run('design.solve', …)` and persists through the repo in one transaction.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api .dependency-cruiser.cjs && git commit -m "feat(design): authoritative solve on save in the CpuPool"
```

---

### Task 7: Browser solve in a Comlink worker

**Files:**

- Create: `apps/web/src/workers/design.worker.ts`, `apps/web/src/features/design/useLiveSolve.ts`
- Test: `apps/web/src/features/design/useLiveSolve.test.ts`, `apps/api/src/modules/design/parity.test.ts`

**Interfaces:**

- Consumes: `solveById`, `resultHash`, `SerializedSolveContext`.
- Produces:

```ts
// design.worker.ts (exposed via Comlink)
export interface DesignWorkerApi {
  solve(
    requestId: number,
    moduleId: ModuleId,
    input: unknown,
    ctx: SerializedSolveContext,
  ): { readonly requestId: number; readonly result: DesignResult; readonly hash: string };
}
// useLiveSolve.ts
export function useLiveSolve(
  moduleId: ModuleId,
  input: unknown,
  ctx: SerializedSolveContext,
  opts?: { readonly debounceMs?: number; readonly timeoutMs?: number },
): {
  readonly result: DesignResult | null; // the last good result
  readonly hash: string | null;
  readonly pending: boolean;
  readonly error: Diagnostic | null; // WORKER_TIMEOUT or WORKER_CRASHED
};
```

The debounce defaults to 50 ms and the timeout to 5 000 ms. A response whose `requestId` is lower than the latest one sent is dropped.

- [ ] **Step 1: Write the failing tests**

```ts
it('parity: the same input gives the same hash in the browser worker code and in the server CpuPool', async () => {
  const server = await pool.run('design.solve', {
    moduleId: 'test-panel',
    input: TEMPLATE_20x30,
    ctx,
  });
  const browser = workerApi.solve(1, 'test-panel', TEMPLATE_20x30, ctx); // the worker module imported directly
  expect(browser.hash).toBe(server.hash);
});
it('drops a stale response', async () => {
  /* fake worker: request 1 resolves after request 2 → result is request 2's */
});
it('a hung worker → WORKER_TIMEOUT error, last good result kept, worker restarted', async () => {
  /* fake timers */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/web/src/features/design/useLiveSolve.test.ts apps/api/src/modules/design/parity.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`new Worker(new URL('../../workers/design.worker.ts', import.meta.url), { type: 'module' })` wrapped by Comlink. On timeout, `worker.terminate()` and create a new one.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web apps/api && git commit -m "feat(web): live design solve in a Comlink Web Worker with stale-result and timeout handling"
```

---

### Task 8: Length formatting and SVG shop drawing

**Files:**

- Create: `packages/core/src/units/format.ts`, `packages/render/src/drawings/svg.ts`
- Deferred to Task 6: `apps/api/src/shared/cpu/tasks.ts` (`'svg.draw'`), which needs the CpuPool
- Test: `packages/core/src/units/format.test.ts`, `packages/render/src/drawings/svg.test.ts`

**Interfaces:**

- Consumes: `Length`, `DesignResult`, `Panel`.
- Produces:

```ts
export function formatMeasured(
  ticks: number,
  den?: 16 | 32 | 64,
  units?: 'imperial' | 'metric',
): string; // Length.toFractionalInches(den, 'nearest'); metric → '924 mm' (nearest whole mm, ties away from zero)
export function formatCut(ticks: number, den?: 16 | 32 | 64, units?: 'imperial' | 'metric'): string; // Length.toFractionalInches(den, 'down'); metric → toward zero to 0.5 mm
export interface DrawingOptions {
  readonly units: 'imperial' | 'metric';
  readonly showCutouts: boolean;
}
export function drawPanelSvg(p: Panel, opts: DrawingOptions): string; // outline, holes, cutouts, dimension chains, edgework legend, cut-size labels
```

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [Length.inches(0, 1, 2).ticks, '1/2"'],
  [295_680, '36 3/8"'], // 924 mm, nearest 1/16
  [-4064, '-1/2"'],
])('formatMeasured(%s) = %s', (t, s) => expect(formatMeasured(t)).toBe(s));
it('formatCut rounds down: 35 31/32" → 35 15/16"', () =>
  expect(formatCut(Length.inches(35, 31, 32).ticks)).toBe('35 15/16"'));
it('formatCut keeps an exact 1/16', () =>
  expect(formatCut(Length.inches(35, 15, 16).ticks)).toBe('35 15/16"'));
it('golden SVG for the 20"×30" template', () =>
  expect(drawPanelSvg(panel20x30, opts)).toMatchFileSnapshot('__golden__/20x30.svg'));
it('the drawing labels the cut size with formatCut', () =>
  expect(drawPanelSvg(panel20x30, opts)).toContain('>20"<'));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/units/format.test.ts packages/render/src/drawings/`
Expected: FAIL.

- [ ] **Step 3: Implement**

Use plain string templates; there is no DOM in a pure package. The scale is 1 SVG unit = 1/16". Dimension chains go along the bottom and the left; hole positions are dimensioned from the nearest corner.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core packages/render apps/api && git commit -m "feat(render): measured vs cut-size formatting and SVG shop drawings"
```

---

### Task 9: DXF writer

**Files:**

- Create: `packages/render/src/dxf/writer.ts`
- Deferred to Task 6: `apps/api/src/shared/cpu/tasks.ts` (`'dxf.write'`), which needs the CpuPool
- Test: `packages/render/src/dxf/writer.test.ts`

**Interfaces:**

- Consumes: `Panel`, `normalise`.
- Produces: `export function writeDxf(panels: readonly Panel[], opts: { readonly includeCutouts: boolean; readonly cutouts?: ReadonlyMap<string, CutoutDef> }): string;` (a `Panel` names its cutouts by `defId`, so drawing them needs the defs; `DrawingOptions` gets the same optional `cutouts`). It writes DXF R2000 with layers `CUT`, `HOLES`, `CUTOUTS`, `DIMS` and `TEXT`; `$INSUNITS = 1` (inches); `LWPOLYLINE` with bulges for outlines; `CIRCLE` for holes. Finished size only (O9 shortcut).

- [ ] **Step 1: Write the failing tests**

```ts
it('round-trips through dxf-parser within 1 tick', () => {
  const parsed = new DxfParser().parseSync(
    writeDxf([panel20x30WithArch], { includeCutouts: true }),
  );
  const poly = parsed.entities.find((e) => e.layer === 'CUT');
  expect(maxVertexErrorTicks(poly, panel20x30WithArch.shape.outer)).toBeLessThanOrEqual(1);
});
it('includeCutouts:false writes no CUTOUTS entities', () => {
  /* … */
});
it('a ring with a duplicate vertex writes no zero-length segment', () => {
  /* … */
});
it('golden DXF for the 20"×30" template', () => {
  /* toMatchFileSnapshot */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/render/src/dxf/`
Expected: FAIL.

- [ ] **Step 3: Implement**

Write coordinates as `ticks / 8128` with 6 decimals. Add `dxf-parser` as a dev dependency of `@openglazier/render`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/render apps/api && git commit -m "feat(render): DXF R2000 writer with true arcs, finished size only"
```

---

### Task 10: Input parsing for the designer

**Files:**

- Modify: `packages/core/src/units/parse.ts`
- Test: `packages/core/src/units/parse.test.ts`

**Interfaces:**

- Consumes: the existing `parseLength(input: string, defaultUnit: LengthUnit)`.
- Produces: the same signature, still returning its `Result` type and still rejecting inexact fractions (1/3, 1/128). `normalise()` already maps `−` (U+2212) → `-`, `''` → `"` and the vulgar fractions `¼ ½ ¾ ⅛ ⅜ ⅝ ⅞` → ` n/d`, and the inch-mark pattern already takes `inches`/`inch`; the only change is that it also takes `in.`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['36⅜', 36 * 8128 + 3048],
  ['36 3/8', 36 * 8128 + 3048],
  ['36-3/8"', 36 * 8128 + 3048],
  ["36''", 36 * 8128],
  ['36 inches', 36 * 8128],
  ['−36', -36 * 8128],
  ['924mm', 295_680],
])('parseLength(%j, "in") = %s ticks', (s, t) => expect(okTicks(parseLength(s, 'in'))).toBe(t));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/units/parse.test.ts`
Expected: FAIL on the new rows only.

- [ ] **Step 3: Implement**

Add the replacements in `normalise()`. Negative values still parse; the designer schemas reject negative sizes, not the parser.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(units): accept unicode fractions, minus and spelled-out inches"
```

---

### Deviations (Tasks 1–5, 8–10, branch `p3a-geometry-core`)

- **clipper2-ts, not clipper2-js** (Task 2): see Task 2 Step 3 for the numeric bound.
- **`Panel.shape` is the designed outline with true arcs**; features stay in `Panel.features`. Validation, the SVG and the DXF apply notches and corner clips to get the cut outline (which tessellates arcs at 1/64"), and draw holes and cutouts separately.
- **Extra diagnostic codes** (Task 3): `FEATURE_INVALID` (bad edge or corner index, an arc edge, a fillet too big for the notch) and `FEATURES_SPLIT_PANEL` (cuts that leave more than one piece; the shape is returned unchanged).
- **`registry.ts` moved to `design-modules`** (Task 5), and `.dependency-cruiser.cjs` lets `design-modules` import `geometry`; `.dependency-cruiser.cjs` also gets `onlyImports('render', ['core'])` for the new package.
- **Golden file** (Task 5): `__golden__/20x30.json` holds `{ version, hash, result }`. When the output changes, re-pin the hash and bump `version`; a test checks the module's version matches the file.
- **`doorWeightGrams(p, densityMgPerCm3?)`** takes the density from the rule set (default 2500); it weighs the outline area, so holes make it err heavy.
- **CpuPool task entries** (`svg.draw`, `dxf.write`) are left to Task 6.

### Deviations (Tasks 7 and 11, branch `p3b-browser-viewer`)

- **`useLiveSolve` takes a `SolveContext`, not a `SerializedSolveContext`** (Task 7): structured clone carries its `Map`s to the worker, so no serialized form is needed in the browser. Task 6 defines one for JSON if the api needs it. The parity test in `apps/api` is left to Task 6.
- **Latest input wins by cancelling, not only by dropping** (Task 7): a new request that finds an older solve still running terminates the worker and starts a fresh one; stale responses are dropped too. The hook also returns `retry()` (fresh worker), and a worker that cannot start or fires `error` becomes `WORKER_CRASHED`.
- **Plain three.js, no react-three-fiber or drei** (Task 11): one component with on-demand rendering (no frame loop) needs neither, and fiber 9 pins `react <19.4`. `buildScene` is exported from `@openglazier/render/scene3d`, so the api never loads three.
- **`buildScene(r, mode, { units, cutouts, tint })`** (Task 11): cuts the finished glass with `applyFeatures` (arcs at the core 1/64" tolerance, not 1/32"), adds cut-size dimension lines on `DIMENSION_LAYER` and a cylinder per scene hinge axis. Other hardware has no position in the SPI yet.
- **e2e lives in `apps/web/e2e/designer.spec.ts`** with the other e2e specs; WebGL runs on SwiftShader (`--use-angle=swiftshader --enable-unsafe-swiftshader`). `scripts/assert-lazy-three.mjs` fails the build if three reaches the initial bundle.

### Deviations (Task 6, branch `p3c-design-context`)

- **No `SerializedSolveContext`**: Piscina clones `SolveContext` (and its `Map`s) by structured clone, as Comlink does in the browser. `design.solve` also returns `moduleVersion`, so the main thread never imports `design-modules`.
- **Routes** (contract `docs/contracts/design.md` v1): create, list, get, `PUT` input with `version`, `POST /:id/solve`, `GET /:id/drawing.svg` and `/:id/drawing.dxf` (streamed from the CpuPool, not stored files). Every write takes an optional `clientHash`; a mismatch is logged and the server result is stored.
- **Pinning is the rules snapshot**: `designs.rules` is copied from the active rules at creation and used by every later solve. Only one version of a module's code ships, so a re-solve after a module upgrade stamps the new `module_version` (and writes a revision) when the hash moves.
- **Active rules are `DEFAULT_RULES`** and the catalogue snapshot is empty until Settings and the catalog context provide them (`shortcut:` comments in `app.ts` and `save-design.ts`).
- **`AppDeps.cpu`**: the CpuPool is now an app dependency; `buildDbTestApp` makes one per test app. Run from source, `createCpuPool` adds the `@openglazier/source` condition to the threads, because the tasks now import workspace packages at runtime.
- **Tests** are `save-design.test.ts` (storage, 409, race, parity log, pinning, timeout, drawings, depcheck probe) and `parity.test.ts`; the route-by-route check is in `contract.test.ts`.

### Deviations (Task 12, branch `p3d-pricing-designer-polish`)

- **`toPricingInput(r, book)`**, not `(r, labourRateMinutes?)`: the book says which hardware is bought by the lin ft (a cut piece buys whole feet); labour is the sum of `r.labour`. Glass area and edge length come from the cut outline (notches, clips and holes off, cutouts priced per piece); one edgework kind all round prices the cut perimeter, mixed kinds price the designed edges (`shortcut:`). Notch keys use the feature id's stem (`hinge-2` → `notch:hinge`, `knee-wall-1` → `notch:knee-wall`); holes over 2" are `hole:over-2in`; the 1–2" key is `hole:1in-2in`, as in the SAMPLE Prairie book. `.dependency-cruiser.cjs` lets `pricing` import core `geometry` and `design-engine`.
- **The catalogue snapshot is the price books.** A design pins every supplier's active book at creation (`designs.catalog`, migration `0004b_design_catalog`, with `designs.name`); with none it pins the SAMPLE book (`SAMPLE_BOOK` in `packages/pricing`, prices for the generic hardware) and the price carries a `CATALOG_SAMPLE` info. The books merge into one (`mergeBooks`, first supplier wins a key, `shortcut:` one minimum billable area). The **solve** catalogue stays `GENERIC_SHOWER_CATALOG`, because the shower module picks SKUs by `GENERIC_STYLE`; snapshot hardware and cutouts once styles come from the catalogue (`shortcut:` in `save-design.ts`).
- **Price summary is server-side** (`priceSummary` in `packages/pricing`, shared with the web mock): `price { cost, sell, marginBp, warnings, diagnostics }` on every design, `sell` on list rows, computed on read from the pinned books and the SYNTHETIC options (50% markup, 25% minimum margin, $85/h; `shortcut:` in `app.ts` until Settings). A book line the design cannot use is `PRICE_FAILED` at $0, not a 500. Contract `design.md` v1.1.
- **No generic `DesignerShell`/zod-walking inspector**: the shower designer is the shell. The price panel shows the last save's price ("save to update it" while edited); live browser pricing would need the snapshot in the browser.
- **Routes:** `/designs` is the list (name, module, updated, price; new from a template); `/designs/shower?template=` starts one, and the first save moves to `/designs/shower/:id`, which opens a saved design with its own rules. Names are editable (`name` on create and update).
- **Designer layout (owner review):** 3D first and large (60vh), elevation and plan side by side under it with headings; a phone shows one view at a time (segmented control). Inputs sit in Opening / Glass / Door / Hardware style sections (only Opening open on a phone) with placeholders saying what a blank does. The hardware table drops its Length column when nothing has a length; the result hash sits behind a Details disclosure.

### Task 11: Scene3D and the viewer

**Files:**

- Create: `packages/render/src/scene3d/build.ts`, `apps/web/src/features/design/Viewer3D.tsx`
- Test: `packages/render/src/scene3d/build.test.ts`, `e2e/phase3-designer.spec.ts` (screenshot)

**Interfaces:**

- Consumes: `DesignResult.panels`, `DesignResult.scene`, three.js.
- Produces: `export function buildScene(r: DesignResult, mode: 'colour' | 'outline'): THREE.Group;`, with one child `Mesh` per panel (`ExtrudeGeometry` from the shape with holes, depth = thickness), named `panel:<id>`. `<Viewer3D result mode />` renders it with orbit controls.

- [ ] **Step 1: Write the failing tests**

```ts
it('one mesh per panel, named panel:<id>, depth = thickness in inches', () => {
  const g = buildScene(result20x30, 'colour');
  const m = g.getObjectByName('panel:p1') as THREE.Mesh;
  m.geometry.computeBoundingBox();
  expect(m.geometry.boundingBox!.max.z - m.geometry.boundingBox!.min.z).toBeCloseTo(0.375, 6);
});
it('a panel with one hole has one shape hole', () => {
  /* … */
});
```

Add to `e2e/phase3-designer.spec.ts`: a screenshot of the 20"×30" template viewer matches `phase3-viewer.png` (Playwright `toHaveScreenshot`, `maxDiffPixelRatio: 0.01`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/render/src/scene3d/`
Expected: FAIL.

- [ ] **Step 3: Implement**

Tessellate arcs at 1/32" for rendering only. The units are inches in three.js space. Colour mode uses `MeshPhysicalMaterial` with transmission 0.9; outline mode uses `EdgesGeometry`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/render apps/web e2e && git commit -m "feat(render): three.js scene from DesignResult and the 3D viewer"
```

---

### Task 12: `toPricingInput` and the designer shell UI

**Files:**

- Create: `packages/pricing/src/from-design.ts`, `apps/web/src/features/design/{DesignerShell,Inspector,DiagnosticsPanel,CostingPanel}.tsx`
- Test: `packages/pricing/src/from-design.test.ts`, `e2e/phase3-designer.spec.ts`

**Interfaces:**

- Consumes: `DesignResult`, `PricingInput`, `priceDesign`, `useLiveSolve`, `parseLength`, `formatMeasured`, `Viewer3D`, `drawPanelSvg`.
- Produces:
  - `export function toPricingInput(r: DesignResult, labourRateMinutes?: number): PricingInput;`. The glass key is `${type}|${thicknessTicks}`. Each edge with edgework becomes a process `edge:<kind>` with its `lengthTicks`. Holes become `hole:upto-1in` or `hole:1-2in` by diameter, notches `notch:<role>`, cutouts `cutout:<defId>`, clips `clip:corner`.
  - The `DesignerShell` route `/design/:moduleId/:id?`. The inspector form is generated from `inputSchema`: length fields use `parseLength` and show `formatMeasured`. Clicking an edge in the SVG cycles its edgework. Cutouts are placed by drag-and-drop from the library. The diagnostics and live costing panels are shown, and saving calls `PUT /api/designs/:id`.

- [ ] **Step 1: Write the failing tests**

```ts
it('20"×30" with flat polish all round and 2 hinge notches → glass 600 in², edge:flat-polish 100", notch:hinge ×2', () => {
  const p = toPricingInput(resultWithNotches);
  expect(p.glass[0]).toMatchObject({
    glassKey: 'clear|3048',
    areaTicks2: 20 * IN * 30 * IN - notchArea,
  });
  expect(p.glass[0]?.processes).toContainEqual({
    key: 'edge:flat-polish',
    qty: 1,
    lengthTicks: perimeterWithNotches,
  });
  expect(p.glass[0]?.processes).toContainEqual({ key: 'notch:hinge', qty: 2 });
});
```

```ts
// e2e/phase3-designer.spec.ts
test('test-panel: type 924mm width → shows 36 3/8", live price updates, save → reload → same hash', async ({
  page,
}) => {
  /* … */
});
test('a hole dragged too close to the edge shows HOLE_TOO_CLOSE_TO_EDGE in the diagnostics panel', async ({
  page,
}) => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/pricing/src/from-design.test.ts && pnpm exec playwright test e2e/phase3-designer.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Generate the form from zod by walking the `inputSchema` (`z.object` → fieldset, `number` fields whose names end with `Ticks` → length input). Don't add a form-generator dependency.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS (unit), and Playwright `3 passed` (including the Task 11 screenshot).

- [ ] **Step 5: Commit**

```bash
git add packages/pricing apps/web e2e && git commit -m "feat(design): designer shell with live diagnostics, live costing and toPricingInput"
```

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
```

Expected: exit 0, with `packages/core` coverage ≥ 90%. Then check the roadmap's Phase 3 exit criteria and push.
