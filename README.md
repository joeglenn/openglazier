# OpenGlazier

Free, self-hosted business software for a glass installer. It covers:

- glass designers with interactive 3D (shower, flat-glass, entrance & partition, railing);
- pricing from supplier price sheets, quoting, online acceptance and payment;
- ordering, scheduling, a field PWA and a job diary;
- invoicing, QuickBooks Online sync and reporting.

It is built for **one owner, one company**, and licensed under AGPL-3.0-only.

> **Status:** early development, not usable yet.
>
> - Built so far: Phase 0 (the scaffold, plus exact units, money, tax, errors and the state machine).
> - Next: Phase 1 (platform). See the [roadmap](docs/roadmap.md).
> - **CI runs on GitHub Actions** (public repo) and must be green. It runs the same gate as the local one.

## Documents

- [`docs/spec.md`](docs/spec.md): the product spec. Feature inventory, architecture, data model, threading, errors, security, testing, operations.
- [`docs/roadmap.md`](docs/roadmap.md): phases, scope, exit criteria and estimates.
- [`docs/plans/`](docs/plans/): one implementation plan per phase, written just in time (Phases 1–4 exist).
- [`docs/contracts/`](docs/contracts/): API contracts shared by the api and web branches.
- [`docs/adr/`](docs/adr/): decisions that are expensive to reverse.
- The original single plan (`docs/plans/2026-12-22-openglazier-plan.md`) was split into the spec and the roadmap and then deleted. It is still in git history.

## Quick start (dev box)

Requirements: Node 22, pnpm (version pinned in `package.json`) and Docker with Compose v2 (for the dev Postgres and Testcontainers). No root needed.

```sh
pnpm install
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck   # the gate
pnpm -w build
```

Run the dev stack:

```sh
pnpm dev        # dev Postgres, migrations, the api (tsx watch) on 127.0.0.1:3000, the SPA on :8640; prints the setup token
pnpm dev:down   # stops Postgres and deletes the dev database and .dev-data/
```

- The first run writes `infra/compose/.env` with fresh secrets (from `.env.example`). Change `POSTGRES_PORT` there, or set `WEB_PORT`, if a port is taken.
- Each checkout gets its own compose project (`og-dev-<folder>`), so worktrees do not share a database.
- Open the SPA from the LAN or tailnet. Plain HTTP is accepted only from private and tailnet addresses. Every api restart issues a new setup token and logs it.

End-to-end tests (Docker only, no browser libraries needed on the host):

```sh
pnpm --filter @openglazier/web e2e:docker   # the UI against the MSW mock
pnpm e2e:real   # builds, then the real api + Postgres behind real Caddy (infra/caddy/Caddyfile), torn down after
```

`pnpm e2e:real` runs setup → login → TOTP → settings → lockout and checks Caddy's headers and routing. It also runs in CI. `OG_SHOTS=/some/dir` keeps its screenshots.

Production is one container (ADR-012), built in Phase 13:

```sh
docker run -d --name openglazier -p 80:80 -p 443:443 -v openglazier:/data ghcr.io/joeglenn/openglazier:latest
```

## Layout

- `apps/api`: Fastify HTTP, pg-boss workers and the Piscina `CpuPool` in one process. `apps/web`: React SPA + PWA.
- `packages/core`: pure, with the folders `units`, `geometry`, `design-engine` and `design-modules`, imported as `@openglazier/core/<folder>`.
- `packages/pricing`, `packages/render`, `packages/documents`, `packages/contracts`: the other pure libraries.
- `packages/tsconfig`, `packages/eslint-config`: shared config.
- `.dependency-cruiser.cjs` holds the layering rules.
- `infra/compose`: dev-only Postgres. `infra/caddy`: the Caddy config for the all-in-one image.
- `fixtures/price-sheets`: SYNTHETIC supplier sheets for the import tests.

## Decisions

ADRs cover the choices that are expensive to reverse:

- [001](docs/adr/001-modular-monolith.md) modular monolith;
- [004](docs/adr/004-integer-units.md) ticks and CAD cents;
- [005](docs/adr/005-queue-in-postgres.md) jobs in Postgres;
- [006](docs/adr/006-pwa-over-native.md) PWA;
- [009](docs/adr/009-single-user-post-install-domain.md) single user and post-install domain;
- [010](docs/adr/010-object-storage.md) filesystem storage;
- [011](docs/adr/011-fastify-over-nest.md) Fastify;
- [012](docs/adr/012-single-container.md) one container.

Numbers 002, 003, 007 and 008 were folded into this section, so the numbers have gaps.

- **TypeScript everywhere** (was ADR-002).
  - One language for the api, the web app and every package, so the design engine runs the same in the browser and on the server.
  - Strict mode (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESM, typescript-eslint `strictTypeChecked`, no `any`.
  - Zod schemas in `packages/contracts` are the single source of truth for DTOs.
- **PostgreSQL 16 is the only system of record** (was ADR-003). Data, background jobs (pg-boss) and sessions all live in it, through Prisma. Uploaded files live on the filesystem behind the `ObjectStorage` port (ADR-010). One database to back up and restore.
- **AGPL-3.0-only** (was ADR-007). Anyone may run, modify and host it, and anyone offering it over a network must share their changes. The full text is in [`LICENSE`](LICENSE).
- **Clean room** (was ADR-008).
  - Built from a functional feature inventory written in our own words. Never copy a commercial product's code, UI assets, text, screenshots, logos or name.
  - Research material (site crawls, reviews) is kept outside this repo.
  - Vendor hardware data is keyed in or imported from files the owner is licensed to use, never scraped.
  - Fixtures are SYNTHETIC or the owner's own data.

## Licence

[GNU Affero General Public License v3.0](LICENSE).
