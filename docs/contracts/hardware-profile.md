# Hardware profile contract (v1)

Owner: the design context (`apps/api/src/modules/design/infrastructure/hardware-profile.ts`). Zod: `HardwareProfile` in `@openglazier/core/design-engine` (`rules.ts` + `hardware.ts`). Lengths are integer ticks (1/8128"), weights integer grams.

A hardware profile is how an owner's instance uses real hardware data (rule overrides, hardware items, styles and cutouts) while the repo keeps SYNTHETIC defaults. It is private to the instance: it is never committed. The SYNTHETIC example is `packages/core/src/design-modules/shower/__fixtures__/hardware-profile.synthetic.json`.

## Loading

```
openglazier load-hardware-profile < profile.json
```

Owner-only: it needs a shell on the instance (in the all-in-one image, `docker exec -i <container> openglazier load-hardware-profile < profile.json`). There is no HTTP route.

- Exit 0: stored in `instance_settings.hardware_profile` and audited (`settings.hardware-profile.load`, with name, version and counts).
- Exit 1, one line per problem, nothing stored: not JSON; a zod issue as `path: message` (e.g. `items.0.capacities.0.count: …`); OpenGlazier not set up yet; `version` not above the loaded profile's.

## What it changes

New designs pin `rules = defaults overridden by the profile`, with the profile's hardware in `rules.hardware` (see [design.md](./design.md), `rules`). A saved design keeps the rules it pinned, so loading a profile never moves a saved design; it re-solves and prices as before. A design with no `hardwareStyleId` uses the profile's `defaultStyleId`. Its style picker lists the generic style plus the profile's.

## Format

| Field            | Type                     | Notes                                                                                                                                                                                                                                               |
| ---------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | string, 1–200            |                                                                                                                                                                                                                                                     |
| `version`        | int ≥ 1                  | Each load must raise it.                                                                                                                                                                                                                            |
| `defaultStyleId` | string?                  | Omitted: the generic style.                                                                                                                                                                                                                         |
| `rules`          | object?                  | `{ deductions?, placements?, validation?, params? }`. A deduction replaces the default with the same junction + `hardwareStyle` + `glassTicks` + `joint`; a placement replaces the same role + `module`; `validation` and `params` override by key. |
| `styles`         | `{ id, name, byRole }[]` | `byRole`: `hinge`, `clamp`, `pivot`, `handle`, `channel`, `header`, `track` → SKU. Regular and tight clearance templates are two styles, each keying its own deductions.                                                                            |
| `items`          | HardwareSpec[]           | Below. An item with a generic SKU replaces it.                                                                                                                                                                                                      |
| `cutouts`        | `{ id, name, shape }[]`  | `shape: { outer: { vertices: { x, y, bulge }[] }, holes? }`, origin at the fitting's centre, x in from the glass edge, y along it.                                                                                                                  |

Unknown keys at the top level and in `rules` are rejected; unknown keys inside items, styles and cutouts are dropped.

### HardwareSpec

| Field                              | Notes                                                                                                                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sku`, `role`, `styleIds`          | As the catalogue.                                                                                                                                                                             |
| `ratingGrams?`                     | One hinge's rating; n hinges are rated n × it when there are no `capacities`.                                                                                                                 |
| `capacities?`                      | `{ count: 1–3, maxGrams, maxWidthTicks, glassTicks? }[]`: the solver hangs a door on the fewest hinges whose row carries its weight and width (`HINGE_CAPACITY_EXCEEDED` otherwise). Never 4. |
| `glassTicks?`                      | `{ min, max }`, inclusive; other glass is `HARDWARE_GLASS_RANGE`.                                                                                                                             |
| `cutoutDefId?`, `holes?`, `notch?` | Cut into the glass the fitting is on, at each fitting. `holes`: `{ xTicks, yTicks, diameterTicks }` in the cutout frame. `notch`: `{ widthTicks, depthTicks }` on the edge.                   |
| `panelCutoutDefId?`, `panelHoles?` | Cut into the glass a door hinges off, opposite each hinge (omitted: the door's own `cutoutDefId` / `holes`; `[]` for none).                                                                   |

### Shower rule keys a profile usually sets

- Deductions (`junction`): `wall-glass`, `hinge-wall`, `hinge-glass`, `door-panel`, `glass-glass-90|135|180` (with `joint: "mitre"` for mitred returns), `under-door`, `door-top`, `header`, `door-header`, `panel-top`, `panel-bottom`. `gapTicks` may be negative (an add-on). `hardwareStyle` keys preset-angle hinges and fitting styles (clamps vs channel); `glassTicks` keys a thickness.
- Placements: `hinge` (offsets measured from the curb), `clamp` with `module: "shower"` (bands with their own `edgeOffsetTicks`), `pivot`, `handle`.
- Validation: `transomMaxWidthTicks`, `transomMaxHeightTicks` (operable transoms).
- Params: `shower.handleInsetTicks`, `shower.handleHeightTicks`, `shower.transomClearanceTicks`, `shower.transomHeadGapTicks`, `shower.closingAngleGapTicks.<deg>` (custom closing angles, 90–180).
