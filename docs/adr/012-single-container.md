# ADR 012: One all-in-one container

- Status: Accepted
- Date: 2026-12-23

## Context

The owner runs one install on one VPS. A multi-service compose stack means several images, a compose file and a deploy script to keep in step, for no benefit at this scale.

## Decision

- Ship **one amd64 image**, `ghcr.io/joeglenn/openglazier`. Multi-arch is not needed.
- **s6-overlay** supervises three services in it:
  - `postgres` 16 (Unix socket and loopback only);
  - `app`, the Node process with HTTP, pg-boss workers and the `CpuPool`, on `127.0.0.1:3000`;
  - `caddy` (on-demand TLS, serves the built SPA, proxies `/api/*`).
- **PDFs** are rendered in the app by headless Chromium (`puppeteer-core` + the image's `chromium` package), with JavaScript disabled and a pool of 1–2 reused pages. There is no separate PDF service.
- **One volume, `/data`:** `pgdata/`, `files/`, `caddy/` (certificates), `backups/`, `config/`.
- **First run:** `docker run -d --name openglazier -p 80:80 -p 443:443 -v openglazier:/data ghcr.io/joeglenn/openglazier:latest`, then open the address and follow the setup wizard.
  - On a public VPS, run with `--network host` instead of `-p`. Docker's userland proxy (for example, IPv6 into an IPv4-only container) would rewrite public clients to the private bridge gateway and bypass the private-only plain-HTTP rule (ADR-009).
  - `-p` is supported only with `"userland-proxy": false` and `"ip6tables": true` in the Docker daemon config.
- **Secrets:** `APP_ENCRYPTION_KEY` and the database password come from env, or else are generated on first boot into `/data/config` (mode 0600) and reused.
- **Upgrade:** pull the new tag and recreate the container. The entrypoint takes a `pg_dump` to `/data/backups` before running pending migrations.
- **Rollback:** run the previous tag. If the failed upgrade ran a contract migration (one that isn't backward-compatible), restore its pre-upgrade dump first; the entrypoint refuses to start otherwise.
- **Postgres major upgrades** are a documented manual dump-and-restore: `shortcut: manual pg major upgrade, automate with pg_upgrade if it happens more than once`.
- **Offsite backups:** restic runs inside the container as a pg-boss cron, configured in Settings or env.
- **Healthcheck:** `/readyz`.
- **Dev and test** keep Testcontainers. `infra/compose` is dev-only, for a local Postgres.

## Consequences

Install and upgrade are one command each. Everything to back up is under `/data`. Postgres, Caddy and Chromium share one container's resources; at one user that is fine. A Postgres major-version upgrade is a manual step.

## Amendments (Phase 13, 2026-12-23)

These replace the matching points above; [phase 13's plan](../plans/phase-13-image-and-go-live.md) has the reasons and measurements.

- **Base image:** `debian:trixie-slim`, with Debian's security-supported `chromium-headless-shell` (its Mesa/LLVM stack purged), Postgres 16 binaries copied from the digest-pinned `postgres:16-trixie`, the Node binary from its official image, and Caddy and restic built from their released module sources with a patched Go toolchain (their official binaries carried HIGH Go CVEs; Phase 13 Task 14). Alpine was measured and rejected (no Postgres 16 on the branch that still gets Chromium fixes; Chromium alone 888 MB).
- **Postgres listens on the Unix socket only** (`listen_addresses=''`), not on loopback: with `--network host` the container's loopback is the host's. The database password is always generated into `/data/config/db-password`; an env-supplied one is not supported.
- **An env `APP_ENCRYPTION_KEY`** on a volume without a key file is written to the file once; afterwards the env value must match the file, or the container refuses to start.
- **Migration runner:** the image has no Prisma CLI. `og-migrate` (POSIX sh + `psql`) applies each pending `migration.sql` in one transaction, after a verified pre-migration dump with a `.migrations` sidecar, and writes the same `_prisma_migrations` rows as `prisma migrate deploy`. `prisma` is an `apps/api` devDependency.
- **Contract migrations** are marked by a `_contract` folder-name suffix instead of a `-- og:contract` line, because an older image sees only the names in `_prisma_migrations`.
- **Chromium sandbox:** off by default in the image (`CHROMIUM_NO_SANDBOX=1`) so the plain `docker run` works under Docker's default seccomp profile; JavaScript stays off and only our templates render. `-e CHROMIUM_NO_SANDBOX=0 --security-opt seccomp=unconfined` opts back in.
- **Restore is a one-off container** on a stopped volume (`docker run --rm -v openglazier:/data --entrypoint og-restore <image> …`), never `docker exec` into the running one. One `flock` on `/data/.lock`, held by the `postgres` service, keeps a second container off the volume.
- **Backups:** restic configuration comes from env only, and `/data/config` (the key) is in the offsite backup.
