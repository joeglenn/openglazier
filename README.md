# OpenGlazier

Free, self-hosted business software for a glass installer: glass design with 3D, pricing and quoting,
online acceptance and payment, ordering, scheduling, a field app, job diary, invoicing and reporting.
Single owner, single company. Licensed under AGPL-3.0.

> Status: early development. Nothing here is usable yet.

## Development

Requires Node 22 and pnpm (version pinned in `package.json`).

```sh
pnpm install
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck
```

## Layout

- `apps/api`, `apps/worker`, `apps/web`: deployable applications.
- `packages/*`: pure libraries (`units`, `geometry`, `design-engine`, `design-modules`, `pricing`,
  `contracts`) plus shared `tsconfig` and `eslint-config`. Layering rules live in
  `.dependency-cruiser.cjs`.
- `infra/`: Docker Compose stack and Caddy config.
- `docs/adr/`: architecture decisions. `docs/plans/`: implementation plan.

## Licence

[GNU Affero General Public License v3.0](LICENSE).
