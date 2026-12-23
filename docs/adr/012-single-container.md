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
