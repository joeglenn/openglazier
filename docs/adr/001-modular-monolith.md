# ADR 001: Modular monolith

- Status: Accepted (revised 2026-12-23)
- Date: 2026-12-22

## Context

OpenGlazier has one user on one server. Microservices would add network failure modes, deployment overhead and distributed transactions, and buy no scaling.

## Decision

- One deployable app, `apps/api`, holds HTTP, the pg-boss workers and one Piscina `CpuPool` in a single process. A `ROLE` switch (`all` | `web` | `worker`) can split it later with no code change. `apps/web` is the SPA.
- The api is organised into about a dozen bounded contexts under `src/modules/<context>/` (spec §2.3).
  - Full hexagonal layering (`domain`, `application`, `infrastructure`, `interface`) only where real invariants live: `sales`, `billing`, `procurement`, `design`.
  - CRUD contexts use `routes.ts` + `service.ts` with Prisma directly.
- Ports and adapters only at external edges (payments, SMS, mail, accounting, routing, storage, PDF, LLM, jobs).
- A context imports another only through its `index.ts`. dependency-cruiser enforces this and the package layering (spec §2.1).

## Consequences

One build, one database, in-process calls. The boundaries are kept by tooling, not by the network. CRUD contexts are tied to Prisma, which is fine because their tests run against a real Postgres.
