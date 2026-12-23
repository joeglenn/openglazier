# ADR 004: Integer nanometres and integer cents

- Status: Accepted
- Date: 2026-12-22

## Context

Floating-point lengths and money accumulate rounding errors that end up as wrong glass sizes and invoices that are off by a cent.

## Decision

Store lengths as integer nanometres (`bigint` in Postgres, safe-integer `number` in JS): 1" = 25,400,000 nm, so every binary inch fraction to 1/64" and every whole µm is exact. Store money as integer cents (`bigint`) with half-even rounding only at tax and presentation boundaries. `Length` and `Money` in `packages/units` are the only way to construct these values.

## Consequences

Arithmetic is exact. Conversions to display strings happen in one place. Callers must parse user input through `parseLength` rather than `Number()`.
