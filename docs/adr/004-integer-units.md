# ADR 004: Integer ticks and integer CAD cents

- Status: Accepted (revised 2026-12-23; replaces integer nanometres and half-even rounding)
- Date: 2026-12-22

## Context

Floating-point lengths and money accumulate rounding errors, which become wrong glass sizes and invoices that are off by a cent. The first choice, integer nanometres, overflowed 2^53 as soon as two coordinates were multiplied: a 60" × 80" panel is about 3.1e18 nm². CRA requires tax to round half-up, not half-even.

## Decision

- **Length** is an integer count of **ticks of 1/8128 inch** (3.125 µm). 8128 is the smallest unit in which every 1/64" (127 ticks) and every whole mm (320 ticks) is exact.
  - JS `number` (safe integer), Postgres `integer`/`bigint`, columns `*_ticks`, JSON a number.
  - Areas in ticks² stay exact while they are ≤ 2^53, which is any rectangle up to about 973 ft × 973 ft.
- **Money** is integer cents (`bigint`), **CAD only**: `shortcut: CAD only, add currency when a USD customer appears`. JSON `{ "cents": "<string>" }`.
- **One rounding rule per use:**
  - Money × a rate rounds **half-up on the magnitude** (away from zero), per CRA RC4022.
  - `parseLength` rounds decimals half-up and **rejects** inexact fractions such as 1/3 and 1/128.
  - Display of a measured length uses `nearest` (ties away from zero) to 1/16, 1/32 or 1/64.
  - Cut sizes on drawings, cut lists and POs use `down` (toward zero), so glass is never oversize.
- `Length` and `Money` in `@openglazier/core/units` are the only way to build these values. Input goes through `parseLength`, never `Number()`.

## Consequences

Arithmetic, areas and cross products are exact. Clipper2 runs on integer coordinates. Conversions to display strings happen in one place, and the two display modes make the rounding direction explicit wherever a size is printed.
