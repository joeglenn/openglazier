# ADR 011: Fastify over NestJS

- Status: Accepted
- Date: 2026-12-23

## Context

The plan first named NestJS. Nest relies on `emitDecoratorMetadata`, which esbuild and Vitest don't emit, so an ESM (`"type": "module"`) repo would need an SWC plugin. Its modules, guards and interceptors add ceremony that one user's app doesn't need. No Nest code had been written, so switching was free.

## Decision

- Use **Fastify 5** with `fastify-type-provider-zod` (zod schemas from `packages/contracts` validate and type every route).
- A **hand-written composition root**, `apps/api/src/main.ts`, builds services with constructors and passes them down. No DI container.
- Cross-cutting concerns:
  - auth is one `onRequest` hook with an explicit public-route allowlist, checked by a route-table test;
  - problem+json comes from `setErrorHandler` → `toProblemDetails`;
  - audit is an explicit call in the services that change money or documents.

## Consequences

Fewer moving parts, native ESM, and fast tests through `app.inject`. The DI discipline that Nest enforced is kept by code review and dependency-cruiser instead.
