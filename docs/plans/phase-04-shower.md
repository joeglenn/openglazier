# Phase 4: Shower Designer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** The owner designs frameless, semi-frameless and sliding showers (inline, 90° corner, neo-angle, knee walls, out-of-square walls) and gets exact glass cut sizes, hardware, diagnostics, a drawing, DXF, 3D with a door swing, and a live price.

**Architecture:** A `shower` design module in `packages/core/src/design-modules/shower/`, registered in `DESIGN_MODULES`. It is a pure pipeline: `parse input → topology → panel sizing (deductions) → out-of-square → notches → hardware placement → validation → scene/plan`. Each stage is its own file and returns diagnostics instead of throwing. The Phase 3 shell, `CpuPool` solve, browser worker, drawings, DXF and costing are reused unchanged.

**Tech Stack:** TypeScript strict, zod 4, fast-check, three.js (door animation), Prisma seed, Playwright.

**Spec:** [`../spec.md`](../spec.md) (§1.1 rows D6, D12, D13, D15, D17; §2.6 design engine and rule kinds; §7 golden and real-world fixtures). Roadmap: [`../roadmap.md`](../roadmap.md), Phase 4. Builds on [`phase-03-geometry-core.md`](phase-03-geometry-core.md) (`Panel`, `RuleSet`, `validate`, `DesignModule`, `applyFeatures`, `doorWeightGrams`).

## Global Constraints

- Every length is integer ticks. 1" = 8128; ¼" = 2032; ½" = 4064; 1/8" = 1016; 3/8" = 3048.
- The seeded SYNTHETIC shower rules (every value editable in Settings → Design rules; `TODO(real-data)` until the owner's fabricator deductions arrive, spec §10 IN-2):
  - gaps: wall↔glass ¼", hinge-wall ¼", door↔panel ¼", glass-glass-90 ¼", glass-glass-135 ¼", under door ½";
  - default door width 24";
  - out-of-square tolerance 1/8" (bow = max width − min width);
  - slider overlap 2";
  - knee-wall gap ¼" per side;
  - notch radius 3/16";
  - hinges: 2 for doors up to 76" tall, 3 above;
  - clamps: 2 per fixed edge up to 36", 3 up to 60", 4 above.
- Cut sizes round **down** for display (`formatCut`); the solver works in exact ticks and never rounds a size.
- The module id is `shower`, version `1`. Bump `version` whenever a golden changes.
- 90% line and branch coverage on `packages/core`.
- Lint, typecheck, test and depcheck must pass after every task, run locally before pushing; CI runs the same gate.

## Review Focus

1. **Measures entered "out of order"** (top width smaller than bottom width, or right height lower than left): the panel is shaped narrow at the top or low on the right, the right way round, never mirrored (Task 4).
2. **A 0" or missing return width:** a `RETURN_ZERO_WIDTH` or `MEASURE_MISSING` error on that element, and no zero-width panel in the result (Task 2).
3. **A door wider than the opening minus the gaps:** a `DOOR_WIDER_THAN_OPENING` error, and no negative fixed panel (Task 3).
4. **Metric input on an imperial install** (`1524mm` opening): exactly the same panels as `60"` (Task 3).
5. **Hardware the owner added without a weight rating:** a `HINGE_RATING_UNKNOWN` warning, not a silent pass and not an error (Task 6).

---

## File structure

```
packages/core/src/design-modules/shower/
  schema.ts            # ShowerInput (zod)
  rules.ts             # SHOWER_DEFAULT_RULES (SYNTHETIC)
  topology.ts          # elements + junctions + topology diagnostics
  size-panels.ts       # deductions → cut sizes
  out-of-square.ts     # straight cut vs shaped panel, top-line levelling
  notches.ts           # knee-wall notch, triple notch, nibs
  sliders.ts           # bypass and barn sliders, headers
  hardware.ts          # placement, styles, compatibility
  scene.ts             # SceneGraph + PlanView, door hinge axis
  templates.ts         # 6 templates
  module.ts            # DesignModule<ShowerInput>
  __golden__/*.json
  __fixtures__/real/README.md   # TODO(real-data)
packages/core/src/design-modules/index.ts       # + shower
packages/render/src/scene3d/animate.ts           # door swing
apps/api/prisma/seed/hardware-generic.ts         # generic shower hardware
e2e/phase4-shower.spec.ts
```

---

### Task 1: Input schema and default rules

**Files:**

- Create: `packages/core/src/design-modules/shower/schema.ts`, `rules.ts`
- Test: `packages/core/src/design-modules/shower/schema.test.ts`

**Interfaces:**

- Consumes: `Measure`, `RuleSet`, `EdgeworkKind`.
- Produces:

```ts
export const MeasureInput: z.ZodObject<{
  valueTicks: z.ZodNumber /* int */;
  accuracy: z.ZodEnum<['accurate', 'approximate']>;
}>;
export const ShowerElement = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('fixed'),
    id: z.string(),
    widthTicks: z.number().int().positive().optional(),
  }), // omitted = takes the remainder
  z.object({
    kind: z.literal('door'),
    id: z.string(),
    widthTicks: z.number().int().positive().optional(),
    hingeOn: z.enum(['wall', 'glass']),
    hingeSide: z.enum(['left', 'right']),
  }),
  z.object({
    kind: z.literal('return'),
    id: z.string(),
    depth: MeasureInput.optional(),
    angleDeg: z.number().gt(0).lt(180).default(90),
  }),
  z.object({ kind: z.literal('slider'), id: z.string() }),
  z.object({ kind: z.literal('transom'), id: z.string(), height: MeasureInput }),
]);
export const ShowerInput = z.object({
  layout: z.enum(['inline', 'corner-90', 'neo-angle', 'custom']),
  system: z.enum(['frameless', 'semi-frameless', 'sliding-bypass', 'sliding-barn']),
  glass: z.object({ type: z.string(), thicknessTicks: z.number().int().positive() }),
  hardwareStyleId: z.string().optional(),
  elements: z.array(ShowerElement).min(1), // in plan order, left to right, facing the shower
  opening: z.object({
    widthTop: MeasureInput.optional(),
    widthMid: MeasureInput.optional(),
    widthBottom: MeasureInput.optional(),
    heightLeft: MeasureInput.optional(),
    heightRight: MeasureInput.optional(),
    finishedHeightTicks: z.number().int().positive(), // glass height from the curb
  }),
  kneeWall: z
    .object({ side: z.enum(['left', 'right']), height: MeasureInput, thickness: MeasureInput })
    .optional(),
  edgework: z.enum(['flat-polish', 'pencil']).default('flat-polish'),
});
export type ShowerInput = z.infer<typeof ShowerInput>;
export const SHOWER_DEFAULT_RULES: RuleSet; // SYNTHETIC, TODO(real-data). params: shower.doorWidthTicks 195072, shower.outOfSquareToleranceTicks 1016, shower.sliderOverlapTicks 16256, shower.kneeWallGapTicks 2032, shower.notchRadiusTicks 1524
```

Measures are optional in the schema, so that a missing measure becomes a diagnostic in Task 2, not a zod error.

- [ ] **Step 1: Write the failing tests**

```ts
it('accepts the 60" door + panel template', () =>
  expect(ShowerInput.safeParse(DOOR_PANEL_60).success).toBe(true));
it('rejects a fractional tick and a negative width', () => {
  expect(ShowerInput.safeParse(withWidthTop(DOOR_PANEL_60, 1.5)).success).toBe(false);
  expect(ShowerInput.safeParse(withDoorWidth(DOOR_PANEL_60, -1)).success).toBe(false);
});
it('accepts an input with no measures yet (diagnostics come later)', () =>
  expect(
    ShowerInput.safeParse({ ...DOOR_PANEL_60, opening: { finishedHeightTicks: 585_216 } }).success,
  ).toBe(true));
it('SHOWER_DEFAULT_RULES parses as a RuleSet', () =>
  expect(RuleSet.safeParse(SHOWER_DEFAULT_RULES).success).toBe(true));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/schema.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the schema and rules as above.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): input schema and SYNTHETIC default rules"
```

---

### Task 2: Topology and junctions

**Files:**

- Create: `packages/core/src/design-modules/shower/topology.ts`
- Test: `topology.test.ts`

**Interfaces:**

- Consumes: `ShowerInput`, `JunctionKind`, `Diagnostic`.
- Produces:

```ts
export interface Junction {
  readonly leftId: string | 'wall-left';
  readonly rightId: string | 'wall-right';
  readonly kind: JunctionKind;
}
export interface Topology {
  readonly elements: ShowerInput['elements'];
  readonly junctions: readonly Junction[];
  readonly diagnostics: readonly Diagnostic[];
}
export function buildTopology(input: ShowerInput): Topology;
```

Codes: `DOORS_HINGED_TOGETHER` (two adjacent doors hinged on each other), `DOOR_HINGED_ON_NOTHING` (`hingeOn: 'wall'` away from a wall), `RETURN_ZERO_WIDTH`, `MEASURE_MISSING` (with `measureId`), `SLIDER_NEEDS_TWO_PANELS`.

- [ ] **Step 1: Write the failing tests**

```ts
it('door (wall hinge, left) + fixed → junctions [hinge-wall, door-panel, wall-glass]', () =>
  expect(buildTopology(DOOR_PANEL_60).junctions.map((j) => j.kind)).toEqual([
    'hinge-wall',
    'door-panel',
    'wall-glass',
  ]));
it('corner-90: fixed + return → the return joins at glass-glass-90', () => {
  /* … */
});
it('two doors hinged on each other → DOORS_HINGED_TOGETHER', () => {
  /* … */
});
it('a return with depth 0 → RETURN_ZERO_WIDTH on that element', () =>
  expect(buildTopology(withReturnDepth(CORNER, 0)).diagnostics).toContainEqual(
    expect.objectContaining({ code: 'RETURN_ZERO_WIDTH', target: { panelId: 'r1' } }),
  ));
it('a return with no depth → MEASURE_MISSING measureId r1.depth', () => {
  /* … */
});
it('no widthTop and no widthBottom → MEASURE_MISSING opening.width', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/topology.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

The junction kind comes from the neighbour pair: wall/door with a wall hinge → `hinge-wall`, door/fixed → `door-panel`, fixed/wall → `wall-glass`, and any element followed by a return → `glass-glass-<angle>` (90, 135 or 180, otherwise the nearest of these).

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): element topology, junctions and topology diagnostics"
```

---

### Task 3: Panel sizing from deductions

**Files:**

- Create: `packages/core/src/design-modules/shower/size-panels.ts`
- Test: `size-panels.test.ts`

**Interfaces:**

- Consumes: `Topology`, `RuleSet` (deductions), `rect`.
- Produces:

```ts
export interface SizedPanel {
  readonly id: string;
  readonly role: Panel['role'];
  readonly widthTicks: number;
  readonly heightTicks: number;
}
export function sizePanels(
  input: ShowerInput,
  topo: Topology,
  rules: RuleSet,
): { readonly panels: readonly SizedPanel[]; readonly diagnostics: readonly Diagnostic[] };
```

Rules:

- The run width is the opening width minus every junction gap along the run.
- A door takes its `widthTicks`, or the rules' default door width.
- Fixed panels with no width share the remainder equally. Ticks that don't divide evenly go to the leftmost panel.
- Door height = `finishedHeightTicks` − the under-door gap. Fixed height = `finishedHeightTicks`.
- A remainder of ≤ 0 → `DOOR_WIDER_THAN_OPENING` (error), and that panel is omitted.

- [ ] **Step 1: Write the failing tests (golden, SYNTHETIC hand calc)**

```ts
// 60" opening, door 24" on a wall hinge + fixed panel, ¼" gaps at 3 junctions, 72" finished height, ½" under door.
// Door 24" × 71 1/2" = 195 072 × 581 152. Panel 60 − ¾ − 24 = 35 1/4" × 72" = 286 512 × 585 216.
it('golden: 60" door + panel', () =>
  expect(size(DOOR_PANEL_60).panels).toEqual([
    { id: 'd1', role: 'door', widthTicks: 195_072, heightTicks: 581_152 },
    { id: 'p1', role: 'fixed', widthTicks: 286_512, heightTicks: 585_216 },
  ]));
it('1524mm on an imperial install gives the same panels as 60"', () =>
  expect(size(withWidth(DOOR_PANEL_60, 1524 * 320)).panels).toEqual(size(DOOR_PANEL_60).panels));
it('a 60" door in a 60" opening → DOOR_WIDER_THAN_OPENING, no negative panel', () => {
  const r = size(withDoorWidth(DOOR_PANEL_60, 60 * 8128));
  expect(r.diagnostics.map((d) => d.code)).toContain('DOOR_WIDER_THAN_OPENING');
  expect(r.panels.every((p) => p.widthTicks > 0)).toBe(true);
});
it('property: every sized panel is positive, and widths + gaps = the opening', () => {
  /* opening 30"–120", door 18"–36" */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/size-panels.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** as specified in Interfaces.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): panel sizing from junction deductions"
```

---

### Task 4: Out of square, out of plumb and top-line levelling

**Files:**

- Create: `packages/core/src/design-modules/shower/out-of-square.ts`
- Test: `out-of-square.test.ts`

**Interfaces:**

- Consumes: `SizedPanel[]`, `ShowerInput.opening`, `RuleSet` (`params["shower.outOfSquareToleranceTicks"]`).
- Produces: `export function fitToOpening(input: ShowerInput, panels: readonly SizedPanel[], rules: RuleSet): { readonly panels: readonly (SizedPanel & { readonly shape: Shape })[]; readonly diagnostics: readonly Diagnostic[] };`
  - Bow = max − min of the given widths.
  - Bow ≤ tolerance: rectangles sized from the **minimum** width (a straight cut).
  - Bow > tolerance: the wall-side panel becomes a trapezoid whose wall edge follows the top and bottom widths. The trapezoid has its narrow end where the measure is smaller.
  - Left ≠ right height: panel tops are levelled to one line (top-line levelling), so each panel's height follows the floor under it, interpolated linearly.
  - Any approximate measure used → `MEASURE_APPROXIMATE` warning.

- [ ] **Step 1: Write the failing tests**

```ts
// widths 60 / 60 1/16 / 59 15/16: bow 1/8 ≤ tolerance → straight cut at 59 15/16 → panel 35 3/16" = 286 004 ticks
it('bow within tolerance → rectangle from the minimum width', () => {
  const r = fit(withWidths(DOOR_PANEL_60, '60', '60 1/16', '59 15/16'));
  expect([isRect(r.panels[1]!.shape), r.panels[1]!.widthTicks]).toEqual([true, 286_004]);
});
// widths top 60, bottom 59 3/4: bow 1/4 > 1/8 → trapezoid, top 35 1/4" (286 512), bottom 35" (284 480)
it('bow over tolerance → trapezoid with the exact top and bottom widths', () => {
  const r = fit(withWidths(DOOR_PANEL_60, '60', undefined, '59 3/4'));
  expect(edgeWidthsTopBottom(r.panels[1]!.shape)).toEqual([286_512, 284_480]);
});
it('top < bottom ("out of order") → narrow at the TOP, not mirrored', () => {
  const r = fit(withWidths(DOOR_PANEL_60, '59 3/4', undefined, '60'));
  expect(edgeWidthsTopBottom(r.panels[1]!.shape)).toEqual([284_480, 286_512]);
});
it('right height 1/4" lower than left → the panel tops are level', () => {
  /* the max y of every panel's shape is equal */
});
it('an approximate width → MEASURE_APPROXIMATE warning', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/out-of-square.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Only the panel against the out-of-square wall changes shape. The door stays rectangular, because a door must swing true.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): out-of-square straight cut vs shaped panel, top-line levelling"
```

---

### Task 5: Notches: knee wall, triple notch and nibs

**Files:**

- Create: `packages/core/src/design-modules/shower/notches.ts`
- Test: `notches.test.ts`

**Interfaces:**

- Consumes: the shaped panels, `ShowerInput.kneeWall`, `applyFeatures`, the notch radius rule.
- Produces: `export function addNotches(input: ShowerInput, panels: readonly (SizedPanel & { shape: Shape })[], rules: RuleSet): { readonly panels: readonly Panel[]; readonly diagnostics: readonly Diagnostic[] };`
  - Knee-wall notch on the panel at the knee-wall side: width = thickness + 2 × the knee-wall gap, depth = height + the knee-wall gap, at the bottom corner on that side, with the rule's radius at the inside corner.
  - Triple notch (a panel over a knee wall that turns a corner): three notches as `Feature`s.
  - A knee wall as tall as the glass, or taller → `KNEE_WALL_ABOVE_GLASS` error.

- [ ] **Step 1: Write the failing tests**

```ts
// 34" × 72" panel, knee wall 4 1/4" thick × 36" tall, ¼" gaps → notch 4 1/2" × 36 1/4", r 3/16"
// area = 2448 − 163.125 + fillet 0.00754 in² ≈ 2284.88 in²
it('knee-wall notch area matches the hand calc', () => {
  const p = notch(KNEE_34x72).panels[0]!;
  expect(area(p.shape) / 8128 ** 2).toBeCloseTo(2284.88, 2);
});
it('notch radius below the minimum → NOTCH_RADIUS_TOO_SMALL (from validation)', () => {
  /* rules with radius 1/16" */
});
it('knee wall 72" on a 72" panel → KNEE_WALL_ABOVE_GLASS', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/notches.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Express notches as `Feature`s of kind `'notch'` so that edgework lengths and pricing (`notch:knee-wall`) pick them up.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): knee-wall and triple notches"
```

---

### Task 6: Hardware placement, styles and compatibility

**Files:**

- Create: `packages/core/src/design-modules/shower/hardware.ts`
- Test: `hardware.test.ts`

**Interfaces:**

- Consumes: `Panel[]`, `Junction[]`, `CatalogSnapshot.hardware` (`HardwareSpec`), `PlacementRule`, `doorWeightGrams`.
- Produces:

```ts
export interface HardwareStyle {
  readonly id: string;
  readonly name: string;
  readonly byRole: Readonly<Partial<Record<HardwareSpec['role'], string>>>;
} // role → SKU
export function placeHardware(
  panels: readonly Panel[],
  topo: Topology,
  style: HardwareStyle,
  ctx: SolveContext,
): {
  readonly bom: readonly BomLine[];
  readonly panels: readonly Panel[] /* with hinge/clamp cutouts */;
  readonly ratings: ReadonlyMap<string, number | undefined>;
  readonly diagnostics: readonly Diagnostic[];
};
```

The `ratings` map feeds `ValidationContext.hingeRatingGrams`. A hinge pair is rated at 2 × the single-hinge `ratingGrams` for 2 hinges, and 3 × for 3. A style missing a role it needs → `STYLE_MISSING_ROLE`.

- [ ] **Step 1: Write the failing tests**

```ts
it('a 71 1/2" door gets 2 hinges; a 78" door gets 3', () => {
  /* bom qty for the hinge SKU */
});
it('a 35 1/4" fixed panel with 2 wall-glass edges gets 2 clamps per edge (≤ 36")', () => {
  /* … */
});
it('3/8" 32"×76" door (37 362 g) on light hinges rated 15 kg each (30 kg pair) → DOOR_TOO_HEAVY', () => {
  /* … */
});
it('the same door on 22.5 kg hinges (45 kg pair) → no weight error', () => {
  /* … */
});
it('an owner-added hinge with no ratingGrams → HINGE_RATING_UNKNOWN warning only', () => {
  const d = solve(withHinge(DOOR_32x76, UNRATED_HINGE)).diagnostics;
  expect(d.filter((x) => x.code === 'HINGE_RATING_UNKNOWN').map((x) => x.severity)).toEqual([
    'warning',
  ]);
  expect(d.some((x) => x.code === 'DOOR_TOO_HEAVY')).toBe(false);
});
it('switching style changes every hinge and clamp SKU in one call', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/hardware.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Hinge offsets from the top and bottom come from `PlacementRule.edgeOffsetTicks`. A hinge or clamp with a `cutoutDefId` adds a `cutout` feature to its panel.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): hardware placement, one-click styles, hinge rating checks"
```

---

### Task 7: Sliders and semi-frameless headers

**Files:**

- Create: `packages/core/src/design-modules/shower/sliders.ts`
- Test: `sliders.test.ts`

**Interfaces:**

- Consumes: `Topology`, `RuleSet` (`slider-overlap`, `header` gaps).
- Produces: `export function sizeSliders(input: ShowerInput, topo: Topology, rules: RuleSet): { readonly panels: readonly SizedPanel[]; readonly bom: readonly BomLine[]; readonly diagnostics: readonly Diagnostic[] };`. It is used instead of `sizePanels` when `system` is `sliding-bypass` or `sliding-barn`. Bypass: 2 panels, each (opening − 2 wall gaps + overlap) / 2. Barn: 1 panel = opening + 2 × overlap. A track length line goes in the BOM.

- [ ] **Step 1: Write the failing tests**

```ts
it('bypass 60": two 30 3/4" panels (249 936 ticks each)', () =>
  expect(sizeSliders(BYPASS_60, topo, rules).panels.map((p) => p.widthTicks)).toEqual([
    249_936, 249_936,
  ]));
it('barn 30" opening: one 34" panel', () => {
  /* … */
});
it('a slider with one panel → SLIDER_NEEDS_TWO_PANELS', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/sliders.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** as specified in Interfaces.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core && git commit -m "feat(shower): bypass and barn sliders, header sizing"
```

---

### Deviations (Tasks 1–7, branch `p4a-shower-engine`)

- **Rounding (all tasks):** `toTicks(v, 'down' | 'up' | 'nearest')` in `units/length.ts` is the one way a computed length enters a result: `down` for glass, `up` for clearances. Results hold integers only; every stage's tests and `pipeline.test.ts` (with a fast-check fuzz) scan for non-integers.
- **Task 1:** the schema adds `kneeWall.steps` (up to 2 lower, deeper steps: a double or triple notch), `nibs[]` (corner notches the owner places) and unique, non-`wall-*` element ids. `MeasureInput` allows 0, so a 0" return is a diagnostic, and caps at `MAX_COORD_TICKS`. The rules add `hinge-glass`, `glass-glass-180` and `header` gaps (¼", SYNTHETIC), plus placements: hinges 7" from the ends, clamps 4", one pull mid-edge. `gapTicks`/`paramTicks` turn a missing rule into a `RULE_MISSING` error and a 0 gap. Test inputs live in `fixtures.test-support.ts`, which `tsconfig.build.json` excludes.
- **Task 2:** the junction kind is picked in this order: a door's hinge side (`hinge-wall`/`hinge-glass`), then a wall (`wall-glass`), a return's angle, two sliders (`slider-overlap`), a door (`door-panel`), otherwise `glass-glass-180`. Extra codes: `SYSTEM_ELEMENT_MISMATCH` (sliding systems take sliders only; hinged systems take none) and `BARN_NEEDS_ONE_PANEL`. Transoms sit above the run and have no junctions. `measuresOf(input)` lists the measures with their ids.
- **Task 3:** `SizedPanel` gains `xTicks` (its left edge along its run). A return is its own run: depth minus both of its junction gaps. The front run also deducts the corner gap (SYNTHETIC, `TODO(real-data)`). With no width-less fixed panel, a width-less door takes the remainder (an inline door). `DOOR_WIDER_THAN_OPENING` drops every front panel, because a door wider than its opening is oversize glass. Extra codes: `WIDTHS_DONT_FILL_OPENING`, `PANEL_TOO_SMALL` and `RULE_MISSING`. Semi-frameless and sliding systems take the `header` gap off the glass height (`glassHeight`).
- **Task 4:** y = 0 is the lowest curb point and the top line is `glassHeight`. The shaped panel is the fixed panel at a wall end, trying the left end first; if none is there, `OUT_OF_SQUARE_NO_FIXED_PANEL` (a warning) and a straight cut. When `widthMid` is narrower than the straight wall edge gives, both ends shrink. Doors and sliders stay rectangles clear of the highest curb under them. Curb rises round up. A panel with no glass left → `PANEL_TOO_SMALL`. `MEASURE_APPROXIMATE` is emitted here, so Task 9 must not pass the same measures to `validate()` again.
- **Task 5:** the notch width is thickness + **one** knee-wall gap. The plan's own hand calc (4 ½" for 4 ¼") disagreed with "2 ×"; `TODO(real-data)`: confirm with the fabricator. `KNEE_WALL_ABOVE_GLASS` fires when height + gap ≥ glass height. The triple notch is a stair-step round a bench (nested corner notches), not a knee wall turning a corner. Extra codes: `KNEE_WALL_ON_DOOR`, `KNEE_WALL_STEPS_OUT_OF_ORDER` and `NIB_PANEL_UNKNOWN`. `Panel.shape` stays the outline, and `addNotches` runs `applyFeatures` only for its diagnostics.
  - **Geometry change (`features.ts`):** a notch side flush with an end of its edge is open. It runs past the corner with no fillet, so no sliver of glass is left standing. Nested notches at the same corner do not raise `FEATURES_OVERLAP`.
  - The area test asserts `[exact, exact + 0.003 in²]`, because the fillet's chords put `toBeCloseTo(2284.88, 2)` 0.0053 in² out.
- **Task 6:** clamps go on the curb edge, each `wall-glass` edge and each glass-to-glass joint (once, on the right-hand panel). So the 35 ¼" × 72" panel gets 2 + 4. Doors get a pull at mid-height on the strike edge. Compatibility means the SKU exists (`HARDWARE_UNKNOWN`) and has the right role (`HARDWARE_ROLE_MISMATCH`); `styleIds` is not checked. Geometry errors from hardware cutouts are reported per panel. Not placed yet: hinge holes in the fixed panel a glass-hinged door hangs from, and slider or transom fittings.
- **Task 7:** `sizeSliders(input, topo, rules, style)` takes the style for the track SKU, and `BomLine` gains `lengthTicks`. The bypass track is the opening width; the barn track is 2 × the panel width. Slider height = `glassHeight` − the under-door gap. `headerLine(input, rules, style)` gives the semi-frameless header: the opening less 2 wall gaps.

### Deviations (Tasks 8–9, branch `p4b-shower-ui`)

- **SPI (additive):** `SceneGraph.panels[].hinge` gains `swingDeg` (signed turn about axis a→b when open; −90 for a left hinge, +90 for a right, both out toward the room) and `fittings` (`{ role: 'hinge' | 'clamp' | 'handle', at }` in panel-local ticks); `SceneGraph.rails` holds headers and tracks in plan ticks with `heightTicks`. `placeHardware` returns `fittings` for every placed fitting, with or without a cutout.
- **`showerScene(panels, topo, fittings, rails)`**, not `(panels, topo, layout)`: the plan is laid out from the element order and return angles, so `layout` is unused; it takes the fitted `ShapedPanel`s for `xTicks`. `fitToOpening` now sets `xTicks` to where the shaped panel's local 0 sits (it moved left for a left-leaning panel). Plan points are integer ticks; transforms are inches, with cos/sin snapped to 2⁻²⁰ so every JS engine gives the same `resultHash`. The second bypass slider sits 1" back.
- **`buildScene`:** a hinged panel sits in a `door:<id>` group carrying its placement; `setDoorSwing(group, scene, t)` (exported from `@openglazier/render/scene3d`) turns `panel:<id>` about the hinge line with module-level scratch vectors (no allocation per frame). Fittings and rails are metal boxes. The viewer animates over 800 ms with `requestAnimationFrame` and stops when the door arrives; `prefers-reduced-motion` jumps in one frame.
- **Drawings:** `drawPlanSvg(result)` (top view with swing arcs) and `drawElevationSvg(result, { units })` (front view from the scene transforms, cut sizes via `formatCut`) in `packages/render`.
- **Task 9:** eight templates (`inline-door`, `door-panel`, `door-panel-return-90`, `neo-angle`, `sliding-bypass`, `sliding-barn`, `knee-wall-notched` with a triple notch, `steam-transom`); hashes pinned in `__golden__/shower.json` `{ version, hashes }` rather than one result file each. Diagnostics from all stages are de-duplicated; `validate()` gets no measures (topology and `fitToOpening` already report them). Unknown `hardwareStyleId` → `HARDWARE_STYLE_UNKNOWN`. Labour: one line per panel role from a SYNTHETIC minutes table.
- **Generic hardware is in core** (`GENERIC_SHOWER_CATALOG`, `GENERIC_STYLE`, SYNTHETIC, hinge rated 20 kg), not a Prisma seed: the browser and the server solve with it until designs snapshot the catalogue. The api's active rules are `SHOWER_DEFAULT_RULES` (the engine defaults plus the shower's).
- **Web:** `/designs/shower?template=` (and `/designs` redirects there). Save is real: POST, then PUT with `version` and `clientHash`; 409 → "Changed elsewhere — reload"; `clientHashMatches=false` → a developer warning and the server's result. DXF downloads the stored design. MSW mock of the design api in `mocks/design-handlers.ts`.
- **Cross-engine:** `e2e/shower-parity.spec.ts` runs in Chromium, Firefox and WebKit (Playwright projects `firefox`, `webkit`, solve/hash only). It drives the real `design.worker.ts` from a page outside the app, because under the MSW service worker Firefox never delivers a dedicated worker's module scripts in the dev server.
- **Not done:** DXF/costing e2e from the plan's Task 9 sketch (no price book wiring yet) (knee-wall clamps: fixed, see the Task 6 fix below).

### Deviations (Task 6 fix, branch `p3d-pricing-designer-polish`)

- **Knee-wall clamps:** clamps go only on the stretch of an edge the notches leave standing (the longest one), and are counted by that cut length. The knee-wall template's p1 drops from 6 clamps to 4 (19" of curb, 35 3/4" of wall), so the shower module is **version 2** and `__golden__/shower.json` re-pins `knee-wall-notched`; the other seven hashes are unchanged. A design saved by v1 re-solves with its pinned rules and records module version 2 (`save-design.test.ts`). Not done: clamps on the knee wall's top face.

### Task 8: Scene, plan view and door-swing animation

**Files:**

- Create: `packages/core/src/design-modules/shower/scene.ts`, `packages/render/src/scene3d/animate.ts`
- Test: `scene.test.ts`, `packages/render/src/scene3d/animate.test.ts`

**Interfaces:**

- Consumes: `Panel[]`, `Topology`, `SceneGraph`, `PlanView`, `buildScene`.
- Produces: `export function showerScene(panels: readonly Panel[], topo: Topology, layout: ShowerInput['layout']): { readonly scene: SceneGraph; readonly plan: PlanView };` (a door gets `hinge.axis`), and `export function setDoorSwing(group: THREE.Group, scene: SceneGraph, t: number): void;` (t ∈ [0, 1] → 0°…90° about the hinge axis).

- [ ] **Step 1: Write the failing tests**

```ts
it('plan view of a corner-90 has 2 segments at 90° to each other', () => {
  /* dot product of segment directions = 0 */
});
it('neo-angle returns sit at 135°', () => {
  /* … */
});
it('setDoorSwing(t=1) rotates the door mesh 90° about its hinge axis; t=0 restores it', () => {
  setDoorSwing(g, scene, 1);
  expect(angleAboutAxis(g.getObjectByName('panel:d1')!, axis)).toBeCloseTo(Math.PI / 2, 6);
  setDoorSwing(g, scene, 0);
  expect(angleAboutAxis(g.getObjectByName('panel:d1')!, axis)).toBeCloseTo(0, 6);
});
it('t outside [0,1] is clamped', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/scene.test.ts packages/render/src/scene3d/animate.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

The door group's pivot is the hinge axis. The animation only sets the rotation, so it allocates nothing per frame.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core packages/render && git commit -m "feat(shower): 3D scene, plan view and door-swing animation"
```

---

### Task 9: Module assembly, templates, generic hardware and the end-to-end check

**Files:**

- Create: `packages/core/src/design-modules/shower/{module.ts,templates.ts,__golden__/*.json,__fixtures__/real/README.md}`, `apps/api/prisma/seed/hardware-generic.ts`
- Modify: `packages/core/src/design-modules/index.ts` (register `shower`)
- Test: `packages/core/src/design-modules/shower/module.test.ts`, `e2e/phase4-shower.spec.ts`

**Interfaces:**

- Consumes: Tasks 1–8, `validate`, `DESIGN_MODULES`, `resultHash`.
- Produces:
  - `export const showerModule: DesignModule<ShowerInput>;` (id `shower`, version `1`).
  - Six templates: `inline-door`, `door-panel`, `door-panel-return-90`, `neo-angle`, `sliding-bypass`, `knee-wall-notched`.
  - `seedGenericHardware(prisma): Promise<void>`: generic wall-mount and glass-to-glass hinges, U-channel, wall and glass clamps, a pull, a header and a bypass track, each with editable geometry and `ratingGrams`. Every name is prefixed `GENERIC –`, and the seed is idempotent.
  - `__fixtures__/real/README.md` says: "`TODO(real-data)`: drop `<job>.json` files `{ input, expectedCutSizes }` here; `module.test.ts` checks each within ±1/32"."

- [ ] **Step 1: Write the failing tests**

```ts
it.each(TEMPLATE_IDS)('golden: template %s', (id) => {
  const r = solveById('shower', templateInput(id), ctx);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(canonicalJson(r)).toBe(readGolden(id)); // regenerated only with a version bump
});
it('version matches the goldens', () => expect(showerModule.version).toBe(GOLDEN_VERSION));
it('real fixtures: each within ±1/32" (254 ticks)', () => {
  for (const f of realFixtures())
    for (const [i, s] of f.expectedCutSizes.entries())
      expect(Math.abs(cut(f, i) - s)).toBeLessThanOrEqual(254);
}); // zero fixtures today: passes trivially (TODO(real-data))
it('solve never throws on fuzzed input', () =>
  fc.assert(
    fc.property(arbShowerish(), (x) => {
      expect(() => solveById('shower', x, ctx)).not.toThrow();
    }),
  ));
```

```ts
// e2e/phase4-shower.spec.ts
test('60" door + panel template → drawing, 3D, DXF and a price from the SYNTHETIC book', async ({
  page,
}) => {
  /* open /design/shower/new?template=door-panel; expect panel labels 24" × 71 1/2" and 35 1/4" × 72";
     click "Download DXF" → a file with 2 CUT polylines; the costing panel shows a sell > cost; 3D canvas visible */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/module.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`solve` = `buildTopology` → (`sizeSliders` | `sizePanels`) → `fitToOpening` → `addNotches` → `placeHardware` → `validate` → `showerScene`. Concatenate the diagnostics from every stage in that order. Labour minutes come from a fixed table per element kind (SYNTHETIC, editable later).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec vitest run packages/core/src/design-modules/shower/ && pnpm exec playwright test e2e/phase4-shower.spec.ts`
Expected: PASS, and Playwright `1 passed`.

- [ ] **Step 5: Commit**

```bash
git add packages/core apps/api e2e && git commit -m "feat(shower): module, six templates, generic hardware seed, e2e"
```

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
```

Expected: exit 0, with `packages/core` coverage ≥ 90%. Check the roadmap's Phase 4 exit criteria, then push. When the owner's real jobs arrive (spec §10 IN-2), add them under `__fixtures__/real/` and replace the SYNTHETIC rule values.
