# ADR 002: TypeScript everywhere

- Status: Accepted
- Date: 2026-12-22

## Context

The design engine must run identically in the browser (live design) and on the server (authoritative solve, PDF, DXF). Sharing schemas between API and web removes a class of drift bugs.

## Decision

Use TypeScript (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, ESM) for the API, worker, web app and all packages. Zod schemas in `packages/contracts` are the single source of truth for DTOs. Lint with typescript-eslint `strictTypeChecked`; `any` is banned.

## Consequences

One language and toolchain. Pure packages compile for both Node and the browser. Strict flags cost some verbosity at boundaries.
