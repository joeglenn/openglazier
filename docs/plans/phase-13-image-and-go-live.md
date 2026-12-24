# Phase 13: Single Image and Go-Live Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting. Record anything you change from this plan under a **Deviations (as built)** heading in your task.

**Goal:** one `docker run` on a clean host gives a working OpenGlazier, and it keeps working: the data, the login and the generated secrets survive recreating the container; every upgrade takes a verified dump before it migrates; a rollback after an expand migration just works and one after a contract migration is refused until its dump is restored; nightly backups go offsite with restic, including the encryption key; the whole thing restores onto a new host; and an `ops-check` emails the owner when backups go stale. Then it goes live on the DigitalOcean droplet, with the hand-deployed preview instance's data moved into it.

The plan has two parts:

- **Part A (Tasks 1–14): agents build and prove it on the dev box with Docker.** No sudo, no cloud account, no DNS. Every exit criterion that can be proved there is proved there.
- **Part B (Tasks 15–16): go-live.** These steps need the owner's money, accounts, DNS or credentials. They are an explicit owner checklist with monthly costs, then one go-live session (agent + owner) that runs the checks on the droplet.

**Architecture:** one amd64 image, `ghcr.io/joeglenn/openglazier`, built by `infra/image/Dockerfile`.

- **Base: `debian:trixie-slim`.** It carries:
  - Debian's security-supported `chromium-headless-shell` package;
  - Postgres 16 binaries copied from the official `postgres:16-trixie` image (a PGDG build, no apt repo, no Perl);
  - the Node 22 binary from `node:22-trixie-slim`;
  - the Caddy and restic binaries from their official images;
  - s6-overlay v3 from its release tarballs.

  Alpine was measured and rejected (see Research).

- **s6-overlay supervises five s6-rc services:**

  | Service     | Type    | What it does                                                                                                                                                      |
  | ----------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `init-data` | oneshot | `/data` layout and ownership, the one-container lock check, generated secrets, `initdb` on first boot, the Postgres major-version guard                           |
  | `postgres`  | longrun | Postgres 16 on a **Unix socket only** (no TCP listener), tuned for 8 GB; holds the `/data/.lock` flock for the container's lifetime; ready via `pg_isready`       |
  | `migrate`   | oneshot | Ensures the role and database, then `og-migrate`: the contract-rollback guard, a verified pre-migration `pg_dump`, then each pending migration in one transaction |
  | `app`       | longrun | `node /app/dist/main.js` as user `og` (HTTP on `127.0.0.1:3000`, pg-boss workers, the `CpuPool`, Chromium PDFs)                                                   |
  | `caddy`     | longrun | `infra/caddy/Caddyfile` as user `caddy` (port 80/443 via a file capability), the SPA from `/srv`, `/api/*` and `/readyz` to the app, on-demand TLS                |

  A failing oneshot stops the container (`S6_BEHAVIOUR_IF_STAGE2_FAILS=2`), so a refused migration never leaves a half-started app.

- **`/data` holds everything:**
  - `pgdata/` (postgres, 0700);
  - `files/` (the `ObjectStorage` root);
  - `caddy/` (certificates);
  - `backups/` (dumps and backup status);
  - `config/` (`app-encryption-key`, `db-password`, 0600).
- **Migrations without the Prisma CLI.** `og-migrate` is a POSIX-sh runner that applies `prisma/migrations/*/migration.sql` with `psql --single-transaction` and writes the same `_prisma_migrations` rows `prisma migrate deploy` writes. A Testcontainers test proves it gives the same schema and the same rows. Dropping the CLI, its engines and `effect` from the image saves 107 MB, and it is the difference between 841 MB and over 900 MB (Research, Size budget).
- **Backups:**
  - `og-backup` (sh) takes a verified `pg_dump -Fc -Z0`, then runs restic for `backups/`, `files/` and `config/` (**the key travels with the data**);
  - a pg-boss cron runs it nightly;
  - `openglazier`'s Settings → Backups shows its status and has "Back up now".
- **Restore:** `og-restore` runs as a one-off container on a stopped volume. It takes:
  - a dump file;
  - `--from-restic [snapshot]`, for a new host or a restore drill;
  - `--import <dir>` (dump + files + key), for the preview instance and Postgres major upgrades.
- **Host scripts:**
  - `infra/scripts/og-host.sh` (`start | upgrade | rollback | drill`) and `smoke.sh` run on the droplet, and on the dev box with `-p` instead of `--network host`;
  - `bootstrap-vps.sh` prepares a fresh Ubuntu droplet;
  - three GitHub workflows build, scan, test and publish the image.

**Tech Stack:** Docker (BuildKit), s6-overlay 3.2.3.2, Debian 13 "trixie", Postgres 16 (PGDG binaries), Node 22, Caddy 2.11, restic 0.20, Chromium headless shell (Debian), POSIX sh, Vitest (image tests drive `docker` from Node), Playwright 1.66.1 (the existing e2e-real suite, pointed at the image), Trivy 0.77 (pinned image, no action), OWASP ZAP baseline (nightly).

The phase adds **no npm dependency**. `prisma` moves from `dependencies` to `devDependencies` in `apps/api`, and the image binaries come from pinned images and checksummed tarballs.

**Spec:** [`../spec.md`](../spec.md):

- §0.4;
- §2.1 (the `infra/image` layout);
- §2.2 (runtime and deployment);
- §2.7 (domain, TLS, plain HTTP);
- §4 (housekeeping crons, graceful shutdown);
- §6 items 2, 3, 7, 10 and 11;
- §7 (the image smoke test, E2E 1 and 3, the save p95);
- §8 (hosting, backups and restore, upgrade and rollback, monitoring);
- §11;
- rows **A11** (VPS side) and **A12**.

Roadmap: [Phase 13](../roadmap.md#phase-13-package-as-a-single-image--go-live-on-do). [ADR-012](../adr/012-single-container.md) (amended in Task 1), ADR-009 and ADR-010.

**Base:** a freshly fetched `origin/main` at `d19bfea` or later (history was rewritten on 2026-12-23: never use an older SHA). Phase 9 is merged, with its Deviations. Phases 10 and 11 may merge while this phase runs; they own migrations `0011_*` and `0012_*` and touch nothing here except `main.ts`, `queues.ts` and the roadmap (rebase and keep both sides).

Used as-is from main:

- `loadConfig` reads `APP_ENCRYPTION_KEY` from env or `$OG_CONFIG_DIR/app-encryption-key` (default `/data/config`) and refuses anything but 64 hex characters (`config.ts`).
- `healthRoutes` serves `/healthz`, `/readyz` (`{ db, storage, pdf }`, 503 unless all are `ok`) and `/internal/tls-allowed` (`health.routes.ts`); `PUBLIC_ROUTES` already lists all three.
- `requestIsHttps` and `clientIp` trust `X-Forwarded-*` only from `TRUSTED_PROXIES`, `127.0.0.1/32` and `::1/128` by default (`shared/http/client-ip.ts`). The cookie gets `Secure` only over HTTPS (`auth-hook.ts`).
- `createChromiumPdfRenderer` launches with `--disable-dev-shm-usage` and has a `noSandbox` option (`CHROMIUM_NO_SANDBOX=1`).
- `seal`/`open` (AES-256-GCM, `shared/crypto.ts`). Today **only `users.totp_secret_enc` is sealed** (`auth.service.ts`).
- `deriveKey(key, 'storage-url')` signs file URLs.
- The CLI (`cli.ts`) has `runCli(argv, io)` with `setup-token`, `reset-password`, `seed-sample`, `sweep-reminders`, `load-hardware-profile` and `import-price-sheet`; `bin` is `openglazier`.
- `createCrmService(prisma).customers.create(input)` and `.sites.create(customerId, input)`, plus `CustomerInputSchema` (`packages/contracts/src/crm.ts`).
- `MailTransport.send(MailMessage)` (`shared/mail/mail-transport.ts`) and `reminders_sent` (unique `(subject_kind, subject_id, key)`, `0010`).
- `JobQueue`, `QUEUE_OPTIONS`, `createQueues` and `startWorkers`, plus `boss.schedule(name, cron)` in `main.ts`.
- `startTestDb()` (Testcontainers `postgres:16-alpine`, then `prisma migrate deploy`) and `buildDbTestApp`/`completeSetup` (`test-app.ts`).
- `infra/caddy/Caddyfile` (on-demand TLS with `ask`, the private-only `:80` block, HSTS), used today by `infra/compose/e2e-real.yml` with `caddy:2.10-alpine`.
- `pnpm e2e:real` (`infra/scripts/e2e-real.sh`: Mailpit, then a second pass with `OG_NO_SMTP=1`), the Playwright image `mcr.microsoft.com/playwright:v1.66.1-noble`, and `e2e-real/owner.ts` (`OWNER_STATE`).
- `pnpm --filter @openglazier/api deploy --prod --legacy <dir>` was proven on the hand-deployed preview instance.

## Global Constraints

- **The repo is public.**
  - Never write a real hostname, IP address, tailnet name or the owner's name. Use `glass.example.com`, "the dev box", "the droplet", "the preview instance" and "the owner".
  - The only addresses in code are loopback, the existing private ranges in `config.ts`/`client-ip.ts`, and the RFC 5737 / RFC 3849 documentation blocks in `image-test/https.test.ts`, each with a comment naming its RFC.
  - Never name the hardware manufacturer or the private glass supplier.
  - Before every push, run the shared brief's banned-name grep on the diff, and grep it for IPs, tailnet names and host names: zero hits beyond the allowed ones.
- **The dev box has no sudo.** Everything runs through Docker (Docker 29, Compose v2, the containerd image store).
  - Containers, volumes and networks get the prefix `og-it-<pid>-` (tests) or `og-p13-<branch>` (manual runs), and are removed in `afterAll`/`trap`.
  - Never `docker system prune`, `docker builder prune` or `docker volume prune`: other children share the daemon.
  - Never bind host ports below 1024; tests publish `127.0.0.1:186xx`.
- **Load:** an image build uses about 4 cores for 5–8 minutes. At most two image builds run at once (lanes A and C), and at most 4 heavy children run on the dev box.
- **No new npm dependency.** Image binaries come from images pinned **by digest** (`name:tag@sha256:…`) and from s6-overlay tarballs verified by `ADD --checksum`.
  - Every GitHub Action stays pinned by commit SHA, as `ci.yml` does.
  - **Trivy runs as a digest-pinned container, never `aquasecurity/trivy-action`/`setup-trivy`**: their tags were hijacked in March 2026 ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)).
- **No migration in this phase.** Phase 10 takes `0011_*` and Phase 11 `0012_*`. From the first released image on, migrations follow expand/contract:
  - a migration that drops, renames or retypes anything ends its folder name in **`_contract`**;
  - an expand migration adds only nullable or defaulted columns, so the previous image keeps working on it;
  - Task 1's rule test enforces both.
- **Data safety comes before convenience.**
  - Nothing ever overwrites an existing `app-encryption-key`, `db-password` or `pgdata`.
  - Secrets and `initdb` are written atomically (temp then `mv`).
  - No DDL runs before a verified dump exists.
  - A migration either applies completely or not at all.
  - Every refusal prints the exact command that fixes it.
- **Shell:**
  - `og-migrate` is POSIX `sh`: it also runs inside the `postgres:16-alpine` Testcontainer (BusyBox `ash`).
  - The other image scripts are POSIX `sh` too. Host scripts may use `bash`.
  - Every script passes `shellcheck` (`koalaman/shellcheck:v0.11.0` in Docker).
  - Exit codes: `0` ok, `1` failed, `64` usage, `75` refused (restore first), `78` configuration.
- **Secrets never reach logs, the repo or chat.** The restic password, B2 keys, SMTP, Stripe and Twilio secrets live only in the host's `/etc/openglazier/env` (0600, passed with `--env-file`). Tests use throwaway values made at run time. `GET /api/settings/backups` masks any credentials in the repository string.
- **Contract first:** Task 1 writes `docs/contracts/ops.md` v1 and `packages/contracts/src/ops.ts` before any route. `contract.test.ts` hits both new routes, and the MSW mock refuses what the api refuses.
- **Gate after every task:** `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck`, plus `pnpm -w build` before reporting. Image tasks also run `pnpm --filter @openglazier/api test:image` (Task 10 adds it; before that, the task's own `docker` commands). After every rebase, run `pnpm --filter @openglazier/api exec prisma generate` before lint.
- **Integrator-owned files touched** (smallest edit; call them out in the report):
  - `apps/api/package.json`: `prisma` → `devDependencies`, plus the `test:image` script;
  - `apps/api/src/{config,main,cli,app}.ts`;
  - `apps/api/src/shared/jobs/{queues,job-queue}.ts`;
  - `apps/api/src/contract.test.ts` (one `describe` before `covers every route`);
  - `infra/caddy/Caddyfile`;
  - `infra/compose/e2e-real.yml` (`caddy:2.11-alpine`);
  - `infra/scripts/e2e-real.sh`;
  - `.github/workflows/ci.yml`;
  - a new root `.dockerignore`;
  - `apps/web/src/routes/settings.tsx`;
  - `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts`;
  - `apps/web/e2e-real/phase9.spec.ts` (one `test.skip` line);
  - `docs/spec.md`, `docs/adr/012-single-container.md`, `docs/roadmap.md`, `README.md`.

## Review Focus

1. **Recreating the container on the same volume.** Expected:
   - no second `initdb`;
   - `config/app-encryption-key` and `config/db-password` are byte-identical;
   - the owner logs in with the same password and TOTP code;
   - a customer made before is still there;
   - no new setup token is printed.

   Test: Task 10 (`boot.test.ts`).

2. **`APP_ENCRYPTION_KEY` in env differs from the stored key** (the owner pasted the wrong one when recreating). Expected:
   - `init-data` exits 78 with "APP_ENCRYPTION_KEY differs from /data/config/app-encryption-key; the TOTP secret and signed links need the stored key";
   - the container stops and nothing is written.

   With env and no file (a first boot with a supplied key), the env value is written to the file once, so the volume and its backups carry it. Test: Task 10.

3. **A crash during first boot.** Expected:
   - `initdb` runs into `pgdata.init/` and is renamed only when complete, so a leftover `pgdata.init/` is deleted and redone on the next boot;
   - a secret is written to `name.tmp` and renamed;
   - a non-empty `pgdata/` without `PG_VERSION` refuses (78) instead of being wiped.

   Test: Task 10 (kill the container during first boot, then boot again).

4. **Two containers on one volume** (an upgrade started without stopping the old container, or a drill pointed at the live volume). Expected:
   - the second container's `init-data` finds `/data/.lock` held (the running `postgres` service holds it through an inherited `flock` fd) and exits 75: "Another OpenGlazier container is using this volume. Stop it first: docker stop openglazier";
   - `og-restore` refuses the same way;
   - Postgres's own `postmaster.pid` check cannot see across PID namespaces, so the lock is what prevents two postmasters on one data directory.

   Test: Task 10.

5. **Backup before migrate.** With a pending migration, expected:
   - `pre-<version>-<utc>.dump` exists, `pg_restore -l` reads it, and a `pre-<version>-<utc>.migrations` sidecar lists the pending names, all before the first DDL;
   - if the dump fails (for example, the disk is full), nothing is migrated, `migrate` exits 1, the container stops, and the previous image still runs on the untouched schema.

   Test: Task 4 (the Testcontainers run with a read-only backups directory) and Task 10.

6. **A migration fails halfway.** Expected:
   - `psql --single-transaction` rolls the whole file back;
   - no `_prisma_migrations` row is written;
   - the container stops with the psql error;
   - the previous tag runs.

   A row with `finished_at IS NULL` (Prisma's own failed state, possible in a preview database) makes `og-migrate` refuse with its name. Test: Task 4.

7. **Rollback.** Expected:
   - after an expand migration, the previous image starts on the newer schema and logs "the database has 1 migration this image does not know (expand only): starting";
   - after a contract migration, it exits 75 with the exact `og-restore` command naming the `pre-…dump` whose sidecar lists that migration, and "changes made since that upgrade are lost";
   - after the restore, it starts with the pre-upgrade data.

   Test: Task 4 (guard logic) and Task 10 (`upgrade.test.ts`, real images).

8. **Restore onto a new host, including the key.** Expected:
   - `og-restore --from-restic latest` on an empty volume restores `config/` (key + db password), `files/` and the newest dump;
   - `openglazier verify-key` passes, and the owner logs in with password **and TOTP**;
   - a logo uploaded before is served.

   With a wrong key (the `--import` case), `verify-key` fails with "APP_ENCRYPTION_KEY does not open the stored TOTP secret" and `og-restore` exits 1. Test: Task 10 (`restore.test.ts`).

9. **A Postgres major-version mismatch** (an old image run on a volume upgraded to 17, or the reverse). Expected:
   - `init-data` exits 78: "The data directory is PostgreSQL 17; this image runs 16. See docs/ops/README.md, Postgres major upgrade";
   - nothing is touched.

   Test: Task 10.

10. **HTTPS before and after a domain is set.** Expected:
    - before a domain: a public client's `http://` gets `308` to `https://`, whose handshake fails (the `ask` endpoint refuses every name), so no stranger can reach the setup page;
    - a private or loopback client (an SSH tunnel to `127.0.0.1:80`, the tailnet, the LAN) gets the app over plain HTTP;
    - `http://localhost:<tunnel port>` and `http://127.0.0.1` are secure contexts, so the service worker, Web Locks and `crypto.randomUUID` work, and the session cookie has no `Secure` flag;
    - after `PUT /api/settings/domain`, the first HTTPS request issues the certificate, login sets `Set-Cookie: og_session=…; Secure`, the response carries `Strict-Transport-Security: max-age=31536000`, and a handshake for any other name fails.

    Test: Task 10 (`https.test.ts`, with Caddy's internal issuer and a public-range test network).

11. **Host networking on the droplet.** Expected:
    - Postgres has **no TCP listener** (`/proc/net/tcp*` shows nothing on 5432);
    - Caddy's admin API is off (`admin off`), so nothing listens on `:2019`;
    - only `127.0.0.1:3000` (the app, needed by Caddy) and `:80`/`:443` listen.

    The droplet has no untrusted local users, which the bootstrap documents. Test: Task 10.

12. **Memory on 8 GB.** Expected:
    - under `--memory 3g`, a burst of 30 PDF renders and 30 design solves keeps the container's `memory.peak` under 2.5 GiB, and idle is under 1 GiB;
    - the app's `oom_score_adj` is 500, so an OOM kills Node/Chromium (s6 restarts them) before Postgres.

    Task 10 records the measured numbers under Deviations.

13. **Image size ≤ 900 MB uncompressed**, measured with `du -sxm /` inside a container. Never use `docker images`: with the containerd image store it adds compressed and unpacked sizes. The release notes record the number. Test: Task 2 (`infra/image/size.sh`) and CI.
14. **Email from the droplet.** DigitalOcean blocks outbound 25, 465 and 587 on every droplet ([DO](https://docs.digitalocean.com/support/why-is-smtp-blocked/)). Expected:
    - `SMTP_URL` uses the provider's port 2525;
    - Settings → Messages → "Send test email" (Phase 9) shows the connection error text when a blocked port is used;
    - ops-check alerts are only as good as SMTP, so the backup and drill scripts can also ping an Uptime Kuma push monitor (`BACKUP_PING_URL`, `DRILL_PING_URL`).

    Documented in Task 13; checked in Task 15.

15. **Collation drift.** `initdb --locale=C.UTF-8` (codepoint order, the same as the musl `postgres:16-alpine` the tests and the preview instance run). A later Debian glibc upgrade can then never silently invalidate text indexes. Test: Task 10 asserts `datcollate = 'C.UTF-8'`.

---

## Research (cited)

### Versions (checked 2026-12-23)

| Piece      | Version / name                                                                                                | Source                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base OS    | `debian:trixie-slim` (Debian 13)                                                                              | Docker Hub `debian`                                                                                                                                                                                                  |
| Chromium   | `chromium-headless-shell` 156.0.8078.159-1~deb13u1 from `trixie-security` (`apt-cache policy` on the dev box) | [packages.debian.org/trixie/chromium-headless-shell](https://packages.debian.org/trixie/chromium-headless-shell)                                                                                                     |
| Postgres   | 16.16, binaries from `postgres:16-trixie` (PGDG); Postgres 16 is supported until **2028-11-09**               | [PostgreSQL versioning policy](https://www.postgresql.org/support/versioning/)                                                                                                                                       |
| Node       | 22 (binary from `node:22-trixie-slim`); **Node 22 ends 2027-04-30**                                           | [Node.js release schedule](https://github.com/nodejs/Release); a repo-wide move to Node 24 is a follow-up, not this phase                                                                                            |
| s6-overlay | v3.2.3.2 (2026-07-16): `s6-overlay-noarch.tar.xz` + `s6-overlay-x86_64.tar.xz`, `ENTRYPOINT ["/init"]`        | [releases](https://github.com/just-containers/s6-overlay/releases), [README](https://github.com/just-containers/s6-overlay#readme)                                                                                   |
| Caddy      | v2.11.9 (`caddy:2.11-alpine`, a static Go binary)                                                             | [releases](https://github.com/caddyserver/caddy/releases)                                                                                                                                                            |
| restic     | 0.20.0 (2026-11-19), `restic/restic:0.20.0` (a static binary)                                                 | [restic blog](https://restic.net/blog/2026-11-19/restic-0.20.0-released/)                                                                                                                                            |
| Trivy      | v0.77.0 (2026-12-01), `aquasec/trivy:0.77.0@sha256:…`                                                         | [releases](https://github.com/aquasecurity/trivy/releases), [GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)                                                     |
| Playwright | v1.66.1 (already pinned in `e2e-real.yml` and `test:pdf`)                                                     | repo                                                                                                                                                                                                                 |
| Mailpit    | `axllent/mailpit:v1.27` (already used)                                                                        | repo                                                                                                                                                                                                                 |
| Prisma     | 6.19.3; `_prisma_migrations.checksum` is the SHA-256 of `migration.sql`, which Task 4's parity test proves    | [prisma-engines](https://github.com/prisma/prisma-engines/blob/main/schema-engine/ARCHITECTURE.md); socket URLs `?host=/run/postgresql`: [connection URLs](https://www.prisma.io/docs/orm/reference/connection-urls) |

**Rejected: Alpine.**

- Alpine 3.25 (the only branch whose `community` repo still gets Chromium fixes) has no `postgresql16`, only 17–19 ([pkgs.alpinelinux.org](https://pkgs.alpinelinux.org/packages?name=postgresql1*&branch=v3.25&arch=x86_64)).
- `apk add chromium` on `alpine:3.25` measured **888 MB** on its own, because Mesa pulls in LLVM.

**Rejected: an IP-address certificate before the domain is set.**

- Let's Encrypt issues IP certificates only under the six-day `shortlived` profile ([LE, 2026-01-15](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)).
- Caddy can't issue one with that profile today ([caddy#7399](https://github.com/caddyserver/caddy/issues/7399)).
- A self-signed certificate makes browsers warn and refuse the service worker.

### Size budget (measured on the dev box, 2026-12-23)

A scratch probe image built from the layout below (not committed; everything removed afterwards) measured **841 MB** with `du -sxm /`. s6-overlay (about 5 MB) and the SPA (3 MB) bring it to about **850 MB**, leaving 50 MB headroom under the 900 MB budget.

| Part                                                                          | MB      | Notes                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node` binary                                                                 | 119     | only the binary; `npm`, `corepack` and `yarn` stay in the build stage                                                                                                                                                                                                                                                                                                                     |
| `/usr/lib/chromium`                                                           | 290     | locales other than `en-US` deleted                                                                                                                                                                                                                                                                                                                                                        |
| Mesa GPU stack (`libllvm19`, `libz3-4`, `mesa-libgallium`, `libgl1-mesa-dri`) | −196    | pulled in by `libgbm1`, but `libgbm.so.1` only `dlopen`s it, and headless printing never does. `dpkg --purge --force-depends` removes it; a `--no-sandbox --disable-gpu --print-to-pdf` render still worked                                                                                                                                                                               |
| other shared libraries                                                        | 119     | Chromium's and Postgres's runtime libs (`libicu76`, `libxml2`, `libpq5`, …)                                                                                                                                                                                                                                                                                                               |
| Postgres 16 (`/usr/lib/postgresql/16`, `/usr/share/postgresql/16`)            | 24      | `llvmjit*` and `bitcode/` deleted (`jit=off`); `ldd` finds every library                                                                                                                                                                                                                                                                                                                  |
| `caddy`, `restic`                                                             | 49 + 38 |                                                                                                                                                                                                                                                                                                                                                                                           |
| `/app` (`pnpm deploy --prod`)                                                 | 148     | **477 MB before pruning.** Pruned: `*.d.ts`/`*.map`/`*.md` (128 MB), Prisma client WASM/edge runtimes (62 MB), the `prisma` CLI + `@prisma/engines` + `effect` (138 MB, replaced by `og-migrate`), `@napi-rs/canvas` (35 MB, an unused optional of `pdfjs-dist`) and pdfjs's non-legacy `build/`, `web/` and `image_decoders/` (16 MB; the api imports `pdfjs-dist/legacy/build/pdf.mjs`) |

Keeping the Prisma CLI would put the image at about 950 MB.

### Memory budget (8 GB droplet)

| Process                         | Setting                                                                                                                                                                                                     | Expected     |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Postgres                        | `shared_buffers=1GB`, `effective_cache_size=3GB`, `work_mem=16MB`, `maintenance_work_mem=256MB`, `max_connections=40` (spec §4), `max_parallel_workers_per_gather=0` (Docker's 64 MB `/dev/shm`), `jit=off` | ≈ 1–1.5 GB   |
| Node (`app`)                    | `NODE_OPTIONS=--max-old-space-size=1536`, `CPU_POOL_THREADS=2`                                                                                                                                              | ≈ 0.3–1.5 GB |
| Chromium                        | `PDF_PAGES=2`, `--disable-dev-shm-usage` (existing)                                                                                                                                                         | 0.3–0.6 GB   |
| Caddy                           |                                                                                                                                                                                                             | < 0.1 GB     |
| restic (nightly, a few minutes) | `RESTIC_CACHE_DIR=/tmp/restic-cache`                                                                                                                                                                        | 0.1–0.5 GB   |

The droplet runs the container with `--memory 6g`, adds a 2 GB swapfile (`vm.swappiness=10`), and keeps the rest for the OS and page cache.

### Hosting facts (DigitalOcean)

- **Droplet:** Basic, Regular SSD, 8 GiB / 4 vCPU / 160 GiB / 5 TB transfer, **$48.00/month**. Billing has been per-second since 2026-01-01 ([DO droplet pricing](https://www.digitalocean.com/pricing/droplets)).
- **Optional DO Backups:** weekly adds 20% ($9.60), daily 30% ($14.40) ([DO backups pricing](https://docs.digitalocean.com/products/backups/details/pricing/)). This plan does not need them: restic is the backup and `bootstrap-vps.sh` rebuilds the host.
- **SMTP ports 25, 465 and 587 are blocked** on every droplet, including through a Reserved IP ([DO](https://docs.digitalocean.com/support/why-is-smtp-blocked/)). Postmark, for example, also listens on **2525** ([Postmark SMTP](https://postmarkapp.com/developer/user-guide/send-email-with-smtp)).
- **Offsite storage:** Backblaze B2 costs **$6.95/TB/month, and the first 10 GB are free**. Egress is free up to 3× the stored amount ([B2 pricing](https://www.backblaze.com/pricing.md)). restic recommends B2's **S3-compatible API** over its native B2 backend ([restic docs](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html)).
- **GHCR:** a package is **private when first published** and inherits the linked repository's permissions but not its visibility ([GitHub docs](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)). The owner makes it public once, or the droplet would need a pull token.

## Decisions this plan makes (one line each)

- Base `debian:trixie-slim`, with Chromium from Debian's security-supported `chromium-headless-shell` and the Mesa/LLVM stack purged (`shortcut: dpkg --force-depends leaves apt thinking libgbm1 is broken, the image never runs apt again; drop it when Debian splits Mesa out of libgbm1`).
- Postgres 16 binaries are copied from the digest-pinned `postgres:16-trixie`, plus only their shared libraries from apt, with `jit=off` and no `llvmjit.so`.
- **The image has no Prisma CLI:**
  - `og-migrate` (POSIX sh + `psql`) applies migrations and writes identical `_prisma_migrations` rows;
  - dev and test keep `prisma migrate deploy`;
  - `prisma` becomes an `apps/api` devDependency;
  - the generated client is built in the build stage.
- **Contract migrations are marked by a `_contract` folder suffix** (replacing spec §8.3's `-- og:contract` line). Only the name survives in an older image's database view, so only the name lets that image recognise one.
- **Postgres listens on the Unix socket only** (`listen_addresses=''`, `/run/postgresql`):
  - the app connects with `postgresql://openglazier:<pw>@localhost/openglazier?host=/run/postgresql&connection_limit=10`;
  - superuser `postgres` uses peer auth only;
  - spec §2.2's "and 127.0.0.1" is dropped, because with `--network host` the container's loopback is the host's.
- The database password is always generated (`/data/config/db-password`) and `ALTER ROLE`d on every boot. An env-supplied one is not supported: it never leaves the container.
- An `APP_ENCRYPTION_KEY` given in env on a volume without a key file is written to the file once. After that the env must match the file, or the container refuses (Review Focus 2).
- **`/data/config` is in the restic backup**, so a restore onto a new host carries the key. The restic password stays off the box, in the host's env file and the owner's password manager.
- **Before a domain is set, there is no HTTPS:**
  - the owner reaches the setup wizard through an SSH tunnel (`ssh -L 8640:127.0.0.1:80 root@<droplet>` → `http://localhost:8640`, a secure context) or the tailnet;
  - public HTTP gets 308 to an HTTPS that refuses every name;
  - no self-signed or IP certificate (Research).
- Caddy: `admin off`, `handle /readyz` proxied (Uptime Kuma checks it on the public URL), and `issuer {$OG_TLS_ISSUER:acme}` (`internal` only in image tests; naming the issuer drops Caddy's ZeroSSL fallback, so certificates come from Let's Encrypt only). Its data lives in `/data/caddy` (`XDG_DATA_HOME=/data`). It runs as user `caddy` with `cap_net_bind_service`.
- **Chromium runs with `CHROMIUM_NO_SANDBOX=1` in the image**, so the one-line `docker run` works under Docker's default seccomp profile:
  - JS is off and only our escaped templates render;
  - photos are re-encoded by `sharp` before they reach a PDF;
  - Chromium runs as the unprivileged `og` user in a container that keeps its seccomp profile.

  `-e CHROMIUM_NO_SANDBOX=0 --security-opt seccomp=unconfined` remains an opt-in.

- One container-lifetime lock: the `postgres` service holds `flock /data/.lock`, and `init-data` and `og-restore` refuse while it is held.
- `initdb --locale=C.UTF-8 -E UTF8 --auth-local=peer --auth-host=reject` (Review Focus 15).
- Dumps:
  - `pg_dump -Fc -Z0` (uncompressed, so restic deduplicates and compresses them);
  - nightly dumps keep the newest 7 (spec §8.2);
  - pre-migration dumps keep the newest 3, each with a `.migrations` sidecar.
- **Backup configuration comes from env only** (`RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, through the host's `--env-file`). Settings → Backups is a read-only status plus "Back up now". `shortcut: backup settings from env, add a sealed Settings form if the owner wants to paste keys in the UI` (the same call Phase 9 made for Stripe keys).
- Backup status is three plain files under `/data/backups/.status/` (`last-dump`, `last-offsite`, `last-error`), so the shell script writes no JSON.
- The backup and ops-check code lives in the `account` context (`modules/account/backups.ts`, `ops-check.ts`), next to the instance settings it belongs with. No new context, no dependency-cruiser change.
- ops-check sends one email per problem per local day, deduplicated through `reminders_sent(subject_kind='ops', subject_id=<instance_settings.id>, key='<problem>:<YYYY-MM-DD>')`. With no SMTP it logs a warning.
- **Restore runs only on a stopped volume, as a one-off container:** `docker run --rm -v openglazier:/data --entrypoint og-restore <image> …`. `docker exec openglazier openglazier restore` is not built; the rollback refusal prints the one-off command.
- Restore drills run with `-e ROLE=web` and **without** the host env file. A restored copy then has no workers, crons, SMTP, Twilio, Stripe or restic, and can never email a customer or write into the offsite repository.
- No `VOLUME` in the Dockerfile. `init-data` warns when `/data` is not a mount point ("data is lost when this container is removed").
- **ZAP's nightly baseline runs in GitHub Actions against the freshly built image**, not against the dev box (spec §6 item 11 and the roadmap exit are updated). The dev box is shared and has no scheduler we own.
- GHCR publishing:
  - pushing a `vX.Y.Z` tag publishes `:X.Y.Z`, plus `:latest` for non-prereleases;
  - there is no `:main`/`:edge`;
  - the first go-live release is `v1.0.0`, preceded by `v1.0.0-rc.N` for the droplet's test pass.
- The host runs Ubuntu's own `docker.io` package, so `unattended-upgrades` patches Docker too. `--restart unless-stopped`, `--stop-timeout 35` (spec §4) and the `local` log driver (rotated, so logs cannot fill the disk).
- `import-customers` takes a CSV with fixed column names:
  - a dry-run report comes first, and `--commit` refuses while any row has an error;
  - duplicates (same email, or same phone, in the database or earlier in the file) are skipped with a reason, so re-running it changes nothing.

  `TODO(real-data)`: the owner's export format.

- Not built (one line each):
  - multi-arch images;
  - automatic rollback;
  - in-container restore;
  - WAL archiving / PITR (spec §9: RPO 24 h);
  - a Settings form for backup keys;
  - `pg_upgrade` automation (ADR-012's shortcut stands);
  - SBOM/provenance attestations.

---

## File structure

| File                                                                                                | Responsibility                                                                                              |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `.dockerignore`                                                                                     | keep `node_modules`, `dist`, `.git`, `.dev-data`, `coverage` and Playwright output out of the build context |
| `infra/image/Dockerfile`                                                                            | build stage (install, build, deploy, generate, prune) + runtime stage                                       |
| `infra/image/prune.sh`                                                                              | the measured prune list for `/app`                                                                          |
| `infra/image/size.sh`                                                                               | `du -sxm /` in a throwaway container; fails over the budget                                                 |
| `infra/image/rootfs/etc/s6-overlay/s6-rc.d/{init-data,postgres,migrate,app,caddy,user}/`            | the s6-rc service tree                                                                                      |
| `infra/image/rootfs/usr/local/lib/og/{env.sh,init-data,migrate,db-ensure.sql}`                      | shared env, first-boot init, the migrate oneshot                                                            |
| `infra/image/rootfs/usr/local/bin/{openglazier,og-migrate,og-backup,og-restore}`                    | the CLI wrapper, migration runner, backup and restore                                                       |
| `infra/caddy/Caddyfile`                                                                             | (modified) `admin off`, `/readyz`, the issuer placeholder                                                   |
| `infra/compose/e2e-image.yml`                                                                       | the e2e-real suite against the image (Mailpit + image + Playwright)                                         |
| `infra/scripts/{og-host.sh,smoke.sh,bootstrap-vps.sh}`                                              | host-side start/upgrade/rollback/drill, smoke check, droplet bootstrap                                      |
| `apps/api/src/shared/db/{migrate-parity,migrations-rule}.test.ts`                                   | `og-migrate` ≡ `prisma migrate deploy`; the `_contract` naming rule                                         |
| `apps/api/src/modules/account/{backups,ops-check}.ts` (+ tests)                                     | backup status/run, the ops-check cron                                                                       |
| `apps/api/src/modules/crm/import.ts` (+ test)                                                       | the customer CSV import plan/commit                                                                         |
| `apps/api/image-test/*.test.ts`, `apps/api/vitest.image.config.ts`                                  | the image tests (`pnpm --filter @openglazier/api test:image`)                                               |
| `apps/web/src/features/settings/BackupsSettings.tsx` (+ test), `apps/web/src/mocks/ops-handlers.ts` | Settings → Backups                                                                                          |
| `apps/web/e2e-real/perf.spec.ts`                                                                    | design save p95 < 300 ms                                                                                    |
| `docs/contracts/ops.md`, `packages/contracts/src/ops.ts`                                            | the backups API contract                                                                                    |
| `docs/ops/README.md`                                                                                | (extended) the operator's runbook                                                                           |
| `.github/workflows/{ci,release,nightly}.yml`                                                        | image job on PRs; GHCR publish on tags; nightly ZAP + Trivy                                                 |

## Parallel lanes

Lanes touch disjoint files except the registration points listed under Global Constraints. A task starts when the tasks in "Needs" are merged into the lane's branch or cherry-picked. Dispatch **one child per lane**, chaining its tasks in order and pushing after each. **At most 4 heavy children on the dev box at once**, and at most two image builds at a time (lanes A and C).

| Lane                        | Tasks             | Files                                                                                                                                                                                  | Needs                                                   | Agent-h |
| --------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------- |
| 0: docs + rules (light)     | 1                 | `docs/spec.md`, ADR-012, `docs/contracts/ops.md`, `packages/contracts/src/ops.ts`, `migrations-rule.test.ts`                                                                           | —                                                       | 0.5     |
| A: image (heavy)            | 2 → 3 → 4 → 5     | `.dockerignore`, `infra/image/**` (except `og-backup`), `infra/caddy/Caddyfile`, `migrate-parity.test.ts`, `cli.ts` (`verify-key`)                                                     | 2: —; 4: Task 1's rule test                             | 3.2     |
| B: app ops (gate-heavy)     | 6 → 7 → 8 → 9     | `config.ts`, `main.ts`, `queues.ts`, `job-queue.ts`, `modules/account/{backups,ops-check}*`, `og-backup`, `modules/crm/import*`, `cli.ts` (`import-customers`), web Settings → Backups | 6: Task 1 (contract), Task 3's `env.sh` interface below | 1.9     |
| C: proof + delivery (heavy) | 12 → 13 → 10 → 11 | `.github/workflows/*`, `infra/scripts/{og-host,smoke,bootstrap-vps}.sh`, `docs/ops/README.md`, `apps/api/image-test/**`, `e2e-image.yml`, `e2e-real.sh`, `perf.spec.ts`                | 12: Task 2; 13: Task 3; 10: Tasks 4, 5, 6; 11: Task 10  | 2.6     |
| —                           | 14                | phase exit on the dev box, README, roadmap ticks                                                                                                                                       | all                                                     | 0.3     |

- **Waves:**
  - Wave 1: Tasks 1, 2, 6 (lane B starts against the `env.sh` interface).
  - Wave 2: 3, 7, 12.
  - Wave 3: 4, 8, 13.
  - Wave 4: 5, 9.
  - Wave 5: 10.
  - Wave 6: 11.
  - Wave 7: 14.
- **Totals:**
  - **Part A ≈ 8.5 agent-h.**
  - Part B: one go-live session ≈ 1.0 agent-h with the owner present.
  - Phase 13 ≈ **9.5 agent-h** (the roadmap's 6 h did not include the restore/import/rollback tests and the customer import its own exit criteria need).
  - Critical path: 2 → 3 → 4 → 5 → 10 → 11 → 14, about 4.9 h.
- **Cross-lane hand-offs:**
  - Lane A pushes Task 2 early as `build(image): Dockerfile and size budget (Task 2)` for lane C's CI job.
  - Lane A pushes Task 3 as `build(image): s6 services, first boot, Caddy (Task 3)` for lane B's `og-backup` and lane C's host scripts.
  - Lane B pushes Task 6 as `feat(ops): backup status, run and nightly cron (Task 6)` for lane C's restore tests.
  - Consumers poll `git fetch` for up to ~20 minutes, then build against the interfaces below.

---

# Part A: built and proved on the dev box

## Lane 0: docs and rules

### Task 1: Spec and ADR amendments, the ops contract, the migration naming rule

**Files:**

- Create:
  - `docs/contracts/ops.md` (v1);
  - `packages/contracts/src/ops.ts`;
  - `apps/api/src/shared/db/migrations-rule.test.ts`.
- Modify: `packages/contracts/src/index.ts` (export `./ops.js`).
- Modify `docs/spec.md`:
  - §2.1: the `infra/image` tree as in File structure;
  - §2.2: socket-only Postgres; the generated DB password; the env key written once; Chromium package and sandbox; access before a domain is set;
  - §6 item 3: `admin off`, socket-only Postgres, "no untrusted local users on the droplet";
  - §6 item 11: Trivy as a pinned container; nightly ZAP in CI against the image;
  - §8.2: env-only restic config, B2 through its S3 API, `/data/config` included, status files, "Back up now";
  - §8.3: the `_contract` suffix, `og-migrate`, the one-off `og-restore`, `.migrations` sidecars;
  - §8.4: `BACKUP_PING_URL`/`DRILL_PING_URL`.
- Modify `docs/adr/012-single-container.md`: an "Amendments (Phase 13, 2026-12-23)" section listing the Decisions above that change the ADR (base image, socket-only Postgres, migration runner, `_contract`, sandbox default, restore as a one-off container).

**Interfaces:**

```ts
// packages/contracts/src/ops.ts
import { z } from 'zod';

/** GET /api/settings/backups (ops.md v1). */
export const BackupStatusSchema = z.object({
  /** False outside the image (no BACKUP_COMMAND): dev and tests. */
  enabled: z.boolean(),
  /** RESTIC_REPOSITORY with any user:password removed; null = offsite not set up. */
  offsite: z.string().nullable(),
  lastDumpAt: z.iso.datetime().nullable(),
  lastDumpBytes: z.int().nonnegative().nullable(),
  lastOffsiteAt: z.iso.datetime().nullable(),
  /** The last failed run's error line; null after a successful run. */
  lastError: z.string().nullable(),
});
/** POST /api/settings/backups/run → 202. 409 BACKUPS_UNAVAILABLE when `enabled` is false. */
export const BackupRunSchema = z.object({ queued: z.literal(true) });
export type BackupStatus = z.infer<typeof BackupStatusSchema>;
export type BackupRun = z.infer<typeof BackupRunSchema>;
```

`ops.md` v1 documents:

- both routes (owner session; CSRF on the POST);
- the masking rule (`s3:https://key:secret@host/b` → `s3:https://***@host/b`; `rest:` the same);
- the status files;
- the error code `BACKUPS_UNAVAILABLE` (`409`, problem+json).

- [ ] **Step 1: Write the failing test**

```ts
// apps/api/src/shared/db/migrations-rule.test.ts
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = new URL('../../../prisma/migrations/', import.meta.url);
/** Migrations before the first released image (v1.0.0): no image ever ran an older schema. */
const BEFORE_FIRST_IMAGE = new Set([
  /* every folder on main when Task 1 merges, listed by name (0001_account … 0010_billing_comms,
     plus 0011_*/0012_* if Phases 10/11 merged first) */
]);
const CONTRACT_SQL = /\b(DROP\s+(TABLE|COLUMN|TYPE|VIEW|INDEX|CONSTRAINT)|RENAME\s+(TO|COLUMN)|ALTER\s+COLUMN\s+\S+\s+(TYPE|SET\s+NOT\s+NULL))\b/i;

describe('migrations follow expand/contract (spec §8.3)', () => {
  const names = readdirSync(DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  it.each(names.filter((n) => !BEFORE_FIRST_IMAGE.has(n)))(
    '%s: _contract exactly when it drops, renames or retypes',
    (name) => {
      const sql = readFileSync(new URL(`${name}/migration.sql`, DIR), 'utf8');
      expect(CONTRACT_SQL.test(sql)).toBe(name.endsWith('_contract'));
    },
  );
  it.each(names)('%s has no BEGIN/COMMIT of its own (og-migrate wraps each file)', (name) => {
    const sql = readFileSync(new URL(`${name}/migration.sql`, DIR), 'utf8');
    expect(sql).not.toMatch(/^\s*(BEGIN|COMMIT|START TRANSACTION)\b/im);
  });
  it('an expand migration with DROP COLUMN is caught (self-check of the regex)', () => {
    expect(CONTRACT_SQL.test('ALTER TABLE "x" DROP COLUMN "y";')).toBe(true);
    expect(CONTRACT_SQL.test('ALTER TABLE "x" ADD COLUMN "y" text;')).toBe(false);
  });
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/db/migrations-rule.test.ts`. Expected: FAIL. With an empty `BEFORE_FIRST_IMAGE`, `0010_billing_comms` (it drops `instance_settings.surcharge`) fails the first `it.each`.
- [ ] **Step 3: Implement.**
  - Fill `BEFORE_FIRST_IMAGE` with every folder name on main.
  - Write `ops.ts` and `ops.md`.
  - Make the spec and ADR edits listed under Files.
  - Run `pnpm exec prettier --write` on the touched docs.
- [ ] **Step 4: Run** the same command, then the gate. Expected: PASS.
- [ ] **Step 5: Commit:** `git add docs packages/contracts apps/api/src/shared/db/migrations-rule.test.ts && git commit -m "docs(ops): phase 13 spec and ADR-012 amendments, ops contract v1, expand/contract naming rule (Task 1)"`

**Deviations (as built):**

- The no-transaction rule matches `BEGIN`/`COMMIT`/`START TRANSACTION` only as a statement ending in `;` (`TX_SQL`). The plan's `/^\s*(BEGIN|COMMIT|START TRANSACTION)\b/im` also hit the bare `BEGIN` line of the plpgsql trigger bodies in `0005_crm_sales` and `0010_billing_comms`; a self-check pins both cases.
- `0009_field` also drops (an index or constraint), so it fails the naming rule like `0010_billing_comms`; both are in `BEFORE_FIRST_IMAGE` with every other folder on main.

---

## Lane A: the image

### Task 2: Dockerfile, prune list and size budget

**Files:**

- Create:
  - `.dockerignore`;
  - `infra/image/Dockerfile`;
  - `infra/image/prune.sh`;
  - `infra/image/size.sh`.
- Modify: `apps/api/package.json` (`prisma` from `dependencies` to `devDependencies`; nothing else).

**Interfaces:**

- `docker build -f infra/image/Dockerfile --build-arg OG_VERSION=<v> -t <tag> .` from the repo root.
- `infra/image/size.sh <image> <maxMB>` prints `image <tag>: <n> MB (budget <max>)` and exits 1 over budget.
- Image facts that later tasks rely on:

| Fact                                  | Value                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Users                                 | `og` (uid 1000), `postgres` (999), `caddy` (998)                                                                                                                                                                                                                                                                                                                               |
| Paths                                 | app `/app`, SPA `/srv`, Caddyfile `/etc/caddy/Caddyfile`, Chromium `/usr/lib/chromium/chromium-headless-shell`, Postgres bin `/usr/lib/postgresql/16/bin` (on `PATH`)                                                                                                                                                                                                          |
| `ENV`                                 | `OG_VERSION`, `NODE_ENV=production`, `NODE_OPTIONS=--max-old-space-size=1536`, `CPU_POOL_THREADS=2`, `PDF_PAGES=2`, `CHROMIUM_NO_SANDBOX=1`, `S6_BEHAVIOUR_IF_STAGE2_FAILS=2`, `S6_CMD_WAIT_FOR_SERVICES_MAXTIME=0`, `S6_SERVICES_GRACETIME=30000`, `S6_KILL_GRACETIME=5000`, `XDG_DATA_HOME=/data`, `XDG_CONFIG_HOME=/tmp/caddy-config`, `RESTIC_CACHE_DIR=/tmp/restic-cache` |
| `LABEL`                               | `org.opencontainers.image.source=https://github.com/joeglenn/openglazier` (links the GHCR package), `…version`, `…licenses=AGPL-3.0-only`                                                                                                                                                                                                                                      |
| `EXPOSE`, `HEALTHCHECK`, `ENTRYPOINT` | `EXPOSE 80 443`; `HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:3000/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]`; `ENTRYPOINT ["/init"]`. No `VOLUME`                                                                                                                                  |

```dockerfile
# syntax=docker/dockerfile:1.7
# Pin each image by digest when writing it: docker buildx imagetools inspect <name:tag>.
ARG NODE_IMAGE=node:22-trixie-slim@sha256:…
ARG PG_IMAGE=postgres:16-trixie@sha256:…
ARG CADDY_IMAGE=caddy:2.11-alpine@sha256:…
ARG RESTIC_IMAGE=restic/restic:0.20.0@sha256:…
ARG BASE_IMAGE=debian:trixie-slim@sha256:…

FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=og-pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
RUN pnpm -r build
# --ignore-scripts: api's postinstall runs `prisma generate`, and prisma is a devDependency now.
RUN pnpm --filter @openglazier/api deploy --prod --legacy --ignore-scripts /out/app \
 && cd /out/app && /src/apps/api/node_modules/.bin/prisma generate --schema prisma/schema.prisma \
 && sh /src/infra/image/prune.sh /out/app \
 && cp -r /src/apps/web/dist /out/srv

FROM ${PG_IMAGE} AS pg
FROM ${CADDY_IMAGE} AS caddy
FROM ${RESTIC_IMAGE} AS restic
FROM ${NODE_IMAGE} AS node

FROM ${BASE_IMAGE}
ARG OG_VERSION=dev
ARG S6_OVERLAY_VERSION=3.2.3.2
ADD --checksum=sha256:… https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-noarch.tar.xz /tmp/
ADD --checksum=sha256:… https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-x86_64.tar.xz /tmp/
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=pg /usr/lib/postgresql/16 /usr/lib/postgresql/16
COPY --from=pg /usr/share/postgresql/16 /usr/share/postgresql/16
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium-headless-shell fonts-liberation fonts-dejavu-core \
      libicu76 libxml2 liblz4-1 libzstd1 libssl3t64 libgssapi-krb5-2 libldap2 libpam0g libsystemd0 libuuid1 libpq5 \
      ca-certificates tzdata util-linux xz-utils libcap2-bin \
 && tar -C / -Jxpf /tmp/s6-overlay-noarch.tar.xz && tar -C / -Jxpf /tmp/s6-overlay-x86_64.tar.xz && rm /tmp/s6-overlay-*.tar.xz \
 && groupadd -g 999 postgres && useradd -r -u 999 -g postgres -d /nonexistent -s /usr/sbin/nologin postgres \
 && groupadd -g 1000 og && useradd -r -u 1000 -g og -d /nonexistent -s /usr/sbin/nologin og \
 && groupadd -g 998 caddy && useradd -r -u 998 -g caddy -d /nonexistent -s /usr/sbin/nologin caddy \
 && setcap cap_net_bind_service=+ep /usr/local/bin/caddy \
 # shortcut: libgbm1 drags in Mesa's GPU stack (~200 MB of LLVM) that headless printing never loads; apt sees libgbm1 as broken, the image never runs apt again. Drop when Debian splits it out.
 && dpkg --purge --force-depends libllvm19 libz3-4 mesa-libgallium libgl1-mesa-dri \
 && apt-get purge -y libcap2-bin xz-utils && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/lib/postgresql/16/lib/llvmjit* /usr/lib/postgresql/16/lib/bitcode \
 && find /usr/lib/chromium/locales -type f ! -name 'en-US*' -delete
COPY --from=build /out/app /app
COPY --from=build /out/srv /srv
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY infra/image/rootfs/ /
# … plus the rest of the ENV row above, then LABEL, EXPOSE, HEALTHCHECK, ENTRYPOINT as in the table
ENV PATH=/usr/lib/postgresql/16/bin:$PATH OG_VERSION=${OG_VERSION}
```

`infra/image/prune.sh` (the measured list; each line names what it removes):

```sh
#!/bin/sh
# Removes what the api never loads at runtime from a `pnpm deploy --prod` tree (sizes: plan Research).
set -eu
app=$1
p=$app/node_modules/.pnpm
find "$app/node_modules" -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' -o -name '*.md' \) -delete
rm -rf "$p"/@napi-rs+canvas* \
  "$p"/@prisma+client*/node_modules/@prisma/client/runtime/*wasm* \
  "$p"/@prisma+client*/node_modules/@prisma/client/runtime/*edge* \
  "$p"/pdfjs-dist*/node_modules/pdfjs-dist/build \
  "$p"/pdfjs-dist*/node_modules/pdfjs-dist/web \
  "$p"/pdfjs-dist*/node_modules/pdfjs-dist/image_decoders
# The api imports pdfjs-dist/legacy/build/pdf.mjs; og-migrate replaces the prisma CLI.
test -f "$p"/pdfjs-dist*/node_modules/pdfjs-dist/legacy/build/pdf.mjs
test ! -e "$app/node_modules/prisma"
```

- [ ] **Step 1: Write the failing check.** Write `infra/image/size.sh`:

```sh
#!/bin/sh
# Uncompressed size inside a container: `docker images` sums compressed + unpacked on the containerd store.
set -eu
mb=$(docker run --rm --entrypoint du "$1" -sxm / | cut -f1)
echo "image $1: $mb MB (budget $2)"
[ "$mb" -le "$2" ]
```

- [ ] **Step 2: Run it to verify it fails:** `sh infra/image/size.sh og-p13-plan:none 900`. Expected: FAIL (`Unable to find image`).
- [ ] **Step 3: Implement.**
  - Write the Dockerfile, `prune.sh` and `.dockerignore`.
  - Move `prisma` to `devDependencies` and run `pnpm install` (the lockfile changes only in that importer's section).
  - Resolve each `@sha256:` with `docker buildx imagetools inspect`, and each s6 tarball checksum from the release's `.sha256` assets.
  - Build: `docker build -f infra/image/Dockerfile --build-arg OG_VERSION=p13-dev -t og-p13-plan-phase-13:dev .`
- [ ] **Step 4: Run**

```bash
sh infra/image/size.sh og-p13-plan-phase-13:dev 900
docker run --rm --entrypoint sh og-p13-plan-phase-13:dev -c 'test -f /app/dist/main.js && test -f /app/prisma/migrations/0001_account/migration.sql && ldd /usr/lib/postgresql/16/bin/postgres /usr/lib/postgresql/16/bin/pg_dump /usr/lib/postgresql/16/bin/psql | grep "not found"; test $? = 1 && node -e "import(\"/app/node_modules/@prisma/client/index.js\").then(m => console.log(typeof m.PrismaClient))" && /usr/lib/chromium/chromium-headless-shell --headless --no-sandbox --disable-gpu --print-to-pdf=/tmp/a.pdf about:blank && test -s /tmp/a.pdf'
```

Expected: about 850 MB, under budget; `dist/` and the migrations are in `/app` (`pnpm deploy` must not drop the git-ignored `dist`); no missing library; `function`; the PDF exists. Record the measured size under Deviations.

- [ ] **Step 5: Commit:** `git add .dockerignore infra/image apps/api/package.json pnpm-lock.yaml && git commit -m "build(image): Dockerfile and size budget (Task 2)"` and push at once (lane C waits for it).

**Deviations (as built):**

- Measured **847 MB** (`size.sh`, budget 900).
- `libreadline8t64` added to the apt list: `psql` from the PGDG build links it, and the plan's list left `ldd` reporting it missing.
- `apt-get purge` of `libcap2-bin`/`xz-utils` runs before the `dpkg --force-depends` purge of the Mesa stack, so apt never runs with libgbm1's dependencies broken.
- The dev box's Docker had no buildx plugin (BuildKit features such as `ADD --checksum` and cache mounts need it); it was installed in user space at `~/.docker/cli-plugins/docker-buildx` (v0.39.1, checksum-verified).

### Task 3: s6 services, first boot, Caddy

**Files:**

- Create, under `infra/image/rootfs/`:
  - `etc/s6-overlay/s6-rc.d/init-data/{type,up,dependencies.d/base}`;
  - `…/postgres/{type,run,notification-fd,down-signal,data/check,dependencies.d/init-data}`;
  - `…/migrate/{type,up,dependencies.d/postgres}`;
  - `…/app/{type,run,dependencies.d/migrate}`;
  - `…/caddy/{type,run,dependencies.d/init-data}`;
  - `…/user/contents.d/{init-data,postgres,migrate,app,caddy}`;
  - `usr/local/lib/og/{env.sh,init-data,migrate,db-ensure.sql}`;
  - `usr/local/bin/openglazier`.

  Task 4 replaces the placeholder `og-migrate`.

- Modify:
  - `infra/caddy/Caddyfile`;
  - `infra/compose/e2e-real.yml` (`caddy:2.10-alpine` → `caddy:2.11-alpine`, the same Caddy as the image).

**Interfaces:**

```sh
# usr/local/lib/og/env.sh: sourced by app/run, migrate, openglazier, og-backup, og-restore.
export OG_DATA=/data OG_CONFIG_DIR=/data/config STORAGE_FS_ROOT=/data/files BACKUP_DIR=/data/backups
export PGHOST=/run/postgresql PGDATABASE=openglazier PGUSER=openglazier
PGPASSWORD=$(cat /data/config/db-password)
export PGPASSWORD
export DATABASE_URL="postgresql://openglazier:${PGPASSWORD}@localhost/openglazier?host=/run/postgresql&connection_limit=10"
export CHROMIUM_PATH=/usr/lib/chromium/chromium-headless-shell
export BACKUP_COMMAND=/usr/local/bin/og-backup
```

`usr/local/lib/og/init-data` (runs as root; idempotent; the exit codes come from Global Constraints):

```sh
#!/command/with-contenv sh
set -eu
die() { echo "openglazier: $2" >&2; exit "$1"; }
mountpoint -q /data || echo "openglazier: WARNING /data is not a volume; data is lost when this container is removed" >&2
install -d -o og -g og -m 0755 /data
exec 9>/data/.lock
flock -n 9 || die 75 "Another OpenGlazier container is using this volume. Stop it first: docker stop openglazier"
exec 9>&-
install -d -o og -g og -m 0700 /data/config /data/backups /data/backups/.status
install -d -o og -g og -m 0750 /data/files
install -d -o caddy -g caddy -m 0700 /data/caddy
install -d -o postgres -g postgres -m 2775 /run/postgresql
rand() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
put() { (umask 077 && printf '%s\n' "$2" >"$1.tmp" && chown og:og "$1.tmp" && mv "$1.tmp" "$1"); }
key=/data/config/app-encryption-key
if [ -n "${APP_ENCRYPTION_KEY:-}" ]; then
  printf '%s' "$APP_ENCRYPTION_KEY" | grep -Eqx '[0-9a-fA-F]{64}' || die 78 "APP_ENCRYPTION_KEY must be 64 hex characters"
  if [ -f "$key" ]; then
    [ "$(cat "$key")" = "$APP_ENCRYPTION_KEY" ] || die 78 "APP_ENCRYPTION_KEY differs from $key; the TOTP secret and signed links need the stored key. Remove the env value or supply the stored one."
  else put "$key" "$APP_ENCRYPTION_KEY"; fi
else [ -f "$key" ] || put "$key" "$(rand)"; fi
[ -f /data/config/db-password ] || put /data/config/db-password "$(rand)"
if [ -f /data/pgdata/PG_VERSION ]; then
  v=$(cat /data/pgdata/PG_VERSION)
  [ "$v" = 16 ] || die 78 "The data directory is PostgreSQL $v; this image runs 16. See docs/ops/README.md, Postgres major upgrade."
elif [ -e /data/pgdata ] && [ -n "$(ls -A /data/pgdata)" ]; then
  die 78 "/data/pgdata is not empty but has no PG_VERSION; refusing to touch it."
else
  rm -rf /data/pgdata /data/pgdata.init
  install -d -o postgres -g postgres -m 0700 /data/pgdata.init
  s6-setuidgid postgres initdb -D /data/pgdata.init -U postgres -E UTF8 --locale=C.UTF-8 --auth-local=peer --auth-host=reject >/dev/null
  printf '%s\n' 'local all postgres peer' 'local openglazier openglazier scram-sha-256' >/data/pgdata.init/pg_hba.conf
  mv /data/pgdata.init /data/pgdata
fi
# A volume restored or copied as root (docker cp) gets its owners back.
find /data/files ! -user og -print -quit | grep -q . && chown -R og:og /data/files || true
```

`postgres/run`:

```sh
#!/command/with-contenv sh
# Holds /data/.lock for the container's lifetime via fd 9, inherited by the postmaster.
exec 9>/data/.lock
flock -n 9 || exit 75
exec s6-notifyoncheck -d -n 0 -w 500 s6-setuidgid postgres postgres -D /data/pgdata \
  -c listen_addresses='' -c unix_socket_directories=/run/postgresql \
  -c shared_buffers="${PG_SHARED_BUFFERS:-1GB}" -c effective_cache_size=3GB -c work_mem=16MB \
  -c maintenance_work_mem=256MB -c max_connections=40 -c max_parallel_workers_per_gather=0 -c jit=off
```

- `postgres/data/check`: `exec pg_isready -q -h /run/postgresql -U postgres`.
- `postgres/notification-fd`: `3`.
- `postgres/down-signal`: `SIGINT` (Postgres's fast shutdown).
- `db-ensure.sql` (also used by `og-restore`):

```sql
SELECT 'CREATE ROLE openglazier LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'openglazier')\gexec
ALTER ROLE openglazier PASSWORD :'pw';
SELECT 'CREATE DATABASE openglazier OWNER openglazier' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'openglazier')\gexec
```

`usr/local/lib/og/migrate`:

```sh
#!/command/with-contenv sh
set -eu
. /usr/local/lib/og/env.sh
s6-setuidgid postgres psql -X -q -v ON_ERROR_STOP=1 -v pw="$PGPASSWORD" -h /run/postgresql -U postgres -d postgres -f /usr/local/lib/og/db-ensure.sql
exec s6-setuidgid og og-migrate /app/prisma/migrations
```

`app/run`:

```sh
#!/command/with-contenv sh
. /usr/local/lib/og/env.sh
echo 500 >/proc/self/oom_score_adj # an OOM takes Node/Chromium (s6 restarts them) before Postgres
cd /app && exec s6-setuidgid og node dist/main.js
```

- `caddy/run`: `#!/command/with-contenv sh` then `exec s6-setuidgid caddy caddy run --config /etc/caddy/Caddyfile --adapter caddyfile`.
- `usr/local/bin/openglazier`: `#!/bin/sh`, `. /usr/local/lib/og/env.sh`, `cd /app && exec s6-setuidgid og node dist/cli.js "$@"`. `docker exec -i openglazier openglazier reset-password a@example.com < pw` then works as `docs/ops/README.md` already says.
- Caddyfile changes:
  - global `admin off`;
  - `tls { on_demand  issuer {$OG_TLS_ISSUER:acme} }`, with a comment "internal: image tests only";
  - inside `(app)`, `handle /readyz { reverse_proxy 127.0.0.1:3000 }` before `handle /api/*`.

- [ ] **Step 1: Write the failing check:** `docker run -d --name og-p13-t3 -p 127.0.0.1:18640:80 -v og-p13-t3:/data og-p13-plan-phase-13:dev`, then `curl -fsS http://127.0.0.1:18640/readyz`.
- [ ] **Step 2: Run it.** Expected: FAIL. No service is defined yet: `/init` exits, curl is refused.
- [ ] **Step 3: Implement** the files above. Make the scripts `chmod +x` and commit the mode with git. Leave `usr/local/bin/og-migrate` as `#!/bin/sh` + `exit 0` until Task 4 (note it in the commit). Rebuild the image.
- [ ] **Step 4: Run**

```bash
docker rm -f og-p13-t3; docker volume rm og-p13-t3
docker run -d --name og-p13-t3 -p 127.0.0.1:18640:80 -v og-p13-t3:/data og-p13-plan-phase-13:dev
until [ "$(docker inspect -f '{{.State.Health.Status}}' og-p13-t3)" = healthy ]; do sleep 2; done
curl -fsS http://127.0.0.1:18640/readyz            # {"db":"ok","storage":"ok","pdf":"ok"}
docker logs og-p13-t3 2>&1 | grep -c 'Setup token'  # 1
docker exec og-p13-t3 sh -c 'cat /proc/net/tcp /proc/net/tcp6 | grep -ci ":1538 "' # 0: no TCP 5432
docker exec og-p13-t3 openglazier setup-token       # a token
docker rm -f og-p13-t3 && docker volume rm og-p13-t3
docker run --rm -v "$PWD:/mnt" -w /mnt koalaman/shellcheck:v0.11.0 -s sh infra/image/rootfs/usr/local/lib/og/init-data infra/image/rootfs/usr/local/lib/og/migrate infra/image/rootfs/usr/local/bin/openglazier
```

Expected: healthy within 3 minutes; the outputs shown in the comments; shellcheck clean. The full checks come in Task 10.

- [ ] **Step 5: Commit:** `git add infra && git commit -m "build(image): s6 services, first boot, Caddy (Task 3)"` and push at once.

**Deviations (as built):**

- The `user` bundle lives in `etc/s6-overlay/user-bundles.d/user/contents.d/`: s6-overlay 3.2.3.2 warns that `s6-rc.d/user` is deprecated.
- Debian's `/usr/share/postgresql/16/postgresql.conf.sample` is a symlink to `../postgresql.conf.sample`, so the Dockerfile copies that file too (initdb failed without it).
- `/command` is first on the image `PATH`, so `docker exec … openglazier` and the `with-contenv` scripts find `s6-setuidgid`; the Dockerfile copies `rootfs/` over `/`.
- A refused oneshot stops the container with exit status **1**, not 75/78: s6-overlay halts with s6-rc's own code. The `openglazier: …` line in `docker logs` carries the reason; `og-restore`, which runs `init-data` directly, still gets 75.
- `DATABASE_URL` in `env.sh` carries `$PGPASSWORD` (the plan's text shows it masked).
- Checked on the image: healthy, `/readyz` all ok, one `Setup token` line, listeners only `127.0.0.1:3000`, `:80` and `:443` (no 5432, no 2019), `node` runs as `og` with `oom_score_adj` 500. With the placeholder `og-migrate` the schema was applied by hand with `psql` for this check; Task 4 makes it automatic.

### Task 4: `og-migrate`: guard, pre-migration dump, apply

**Files:**

- Create:
  - `infra/image/rootfs/usr/local/bin/og-migrate` (replaces the placeholder);
  - `apps/api/src/shared/db/migrate-parity.test.ts`.

**Interfaces:** `og-migrate <migrations-dir>`.

- Env: libpq's `PG*`, `BACKUP_DIR` (default `/data/backups`) and `OG_VERSION`.
- Exit codes:
  - `0`: up to date, or applied;
  - `75`: refused (an unknown contract migration);
  - `1`: dump failed, a migration failed, or a Prisma-failed row exists.
- Prints one line per action.

```sh
#!/bin/sh
# Applies pending prisma/migrations like `prisma migrate deploy` (identical _prisma_migrations rows),
# after a verified dump; refuses an older image on a schema with a contract migration it lacks (spec §8.3).
set -eu
dir=$1 backups=${BACKUP_DIR:-/data/backups} version=${OG_VERSION:-dev}
q() { psql -X -q -v ON_ERROR_STOP=1 -At "$@"; }
tmp=$(mktemp -d) && trap 'rm -rf "$tmp"' EXIT
q -c 'CREATE TABLE IF NOT EXISTS "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)'
failed=$(q -c 'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL')
[ -z "$failed" ] || { echo "og-migrate: migration $failed failed earlier; restore a dump from before it" >&2; exit 1; }
q -c 'SELECT migration_name FROM "_prisma_migrations" WHERE rolled_back_at IS NULL' | LC_ALL=C sort -u >"$tmp/applied"
find "$dir" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | LC_ALL=C sort >"$tmp/known"
unknown=$(LC_ALL=C comm -23 "$tmp/applied" "$tmp/known")
pending=$(LC_ALL=C comm -13 "$tmp/applied" "$tmp/known")
for m in $unknown; do
  case $m in *_contract)
    side=$(grep -lx "$m" "$backups"/pre-*.migrations 2>/dev/null | head -1 || true)
    echo "og-migrate: this database has $m, a contract migration from a newer OpenGlazier, so this image cannot run on it." >&2
    echo "Restore the dump taken just before that upgrade (changes made since then are lost):" >&2
    echo "  docker stop openglazier && docker run --rm -v openglazier:/data --entrypoint og-restore <this image> ${side%.migrations}.dump" >&2
    exit 75 ;;
  esac
done
[ -z "$unknown" ] || echo "og-migrate: the database has $(echo "$unknown" | wc -l) migration(s) this image does not know (expand only): starting"
[ -n "$pending" ] || { echo "og-migrate: schema up to date"; exit 0; }
base="$backups/pre-$version-$(date -u +%Y%m%dT%H%M%SZ)"
pg_dump -Fc -Z0 -f "$base.dump.tmp" && pg_restore -l "$base.dump.tmp" >/dev/null \
  || { rm -f "$base.dump.tmp"; echo "og-migrate: pre-migration dump failed; nothing migrated" >&2; exit 1; }
printf '%s\n' $pending >"$base.migrations" && mv "$base.dump.tmp" "$base.dump"
echo "og-migrate: dumped to $base.dump"
for m in $pending; do
  sum=$(sha256sum "$dir/$m/migration.sql" | cut -d' ' -f1)
  q -1 -f "$dir/$m/migration.sql" -c "INSERT INTO \"_prisma_migrations\" (id, checksum, migration_name, started_at, finished_at, applied_steps_count) VALUES (gen_random_uuid()::text, '$sum', '$m', now(), now(), 1)"
  echo "og-migrate: applied $m"
done
ls -1t "$backups"/pre-*.dump | tail -n +4 | while read -r f; do rm -f "$f" "${f%.dump}.migrations"; done
```

- [ ] **Step 1: Write the failing tests.** They run the script inside the Testcontainers Postgres (it has `psql`, `pg_dump` and BusyBox), so they run in the normal gate:

```ts
// apps/api/src/shared/db/migrate-parity.test.ts
// Each test: a fresh postgres:16-alpine with the script and a migrations dir copied in
// (container.copyFilesToContainer / copyDirectoriesToContainer), run as `sh /og-migrate /m` with
// PGHOST=/var/run/postgresql PGUSER/PGPASSWORD/PGDATABASE from the container, BACKUP_DIR=/b.
it('gives the same schema and _prisma_migrations rows as prisma migrate deploy', async () => {
  /* A: startTestDb() (prisma); B: og-migrate on prisma/migrations.
     pg_dump --schema-only --no-owner of A and B are equal (after stripping the dump's header lines),
     and SELECT migration_name, checksum, applied_steps_count, finished_at IS NOT NULL ORDER BY 1 are equal. */
});
it('takes a readable pre-<version>-<utc>.dump and .migrations sidecar before applying, and none when up to date', async () => {});
it('a failing migration applies nothing: no row, no partial table; exit 1; the next run applies it once fixed', async () => {});
it('a full or read-only BACKUP_DIR: exit 1, nothing migrated', async () => {});
it('an unknown expand migration in the database: starts (exit 0) and says so', async () => {
  /* run with a dir missing its last folder */
});
it('an unknown _contract migration: exit 75, names the pre-…dump whose sidecar lists it', async () => {});
it('a Prisma-failed row (finished_at NULL): exit 1 with its name', async () => {});
it('keeps the newest 3 pre-migration dumps', async () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/db/migrate-parity.test.ts`. Expected: FAIL (the placeholder exits 0 and applies nothing).
- [ ] **Step 3: Implement** the script above. If the parity test shows a checksum difference, Prisma hashes something other than the raw file: match it and record how under Deviations.
- [ ] **Step 4: Run** the test, shellcheck (`-s sh`), the gate and a rebuild with one boot (as in Task 3 Step 4). Expected: PASS. The boot log shows `og-migrate: dumped to /data/backups/pre-p13-dev-….dump` and `applied 0001_account` … on first boot, and `schema up to date` on the second.
- [ ] **Step 5: Commit:** `git add infra/image apps/api/src/shared/db/migrate-parity.test.ts && git commit -m "build(image): og-migrate with pre-migration dump and contract-rollback guard (Task 4)"`

**Deviations (as built):**

- `_prisma_migrations` is created only after the verified dump (the plan created it first), so a refused or failed dump leaves the database exactly as it was; the read-only test asserts the table is absent.
- A failed migration exits 1 (not psql's 3) and names the file and the dump taken before the run. Usage errors exit 64.
- The parity test confirmed Prisma's `checksum` is the SHA-256 of the raw `migration.sql`; schema dumps are compared without pg_dump's comment lines and its random `\restrict` key.
- The tests share one Testcontainer with one database per test, and read the folder list from `prisma/migrations`, so a new migration (for example Phase 10's `0011_reporting`) needs no test change.
- Boot log on the image: `dumped to /data/backups/pre-p13-dev-….dump`, `applied 0001_account` … `applied 0010_billing_comms`, then `schema up to date` after a restart.

### Task 5: `og-restore` and `openglazier verify-key`

**Files:**

- Create:
  - `infra/image/rootfs/usr/local/bin/og-restore`;
  - `apps/api/src/modules/account/verify-key.test.ts`.
- Modify: `apps/api/src/cli.ts` (the `verify-key` command + `USAGE`).

**Interfaces:**

- `og-restore` runs as root in a one-off container (`--entrypoint og-restore`) on a stopped volume. Three forms:
  - `og-restore <file.dump>`;
  - `og-restore --from-restic [snapshot=latest]` (needs `RESTIC_*` in env);
  - `og-restore --import <dir>`: `<dir>` holds `openglazier.dump`, an optional `files/` and an optional `app-encryption-key`.
- What it does:
  1. **Import only:** it refuses if `/data/config/app-encryption-key` exists and differs from the one in `<dir>` ("this volume already has another key; use a fresh volume"). Otherwise it installs the key, mode 0600.
  2. **From restic only:** `restic restore <snap> --target / --include /data/backups --include /data/files --include /data/config`. Then the dump is the newest `/data/backups/*.dump`.
  3. `/usr/local/lib/og/init-data`, which refuses with 75 while another container holds the lock.
  4. It takes the lock and starts Postgres with `pg_ctl -w start` on the socket only, with a `trap` that runs `pg_ctl stop -m fast`.
  5. `DROP DATABASE IF EXISTS openglazier WITH (FORCE)`, then `db-ensure.sql`.
  6. `pg_restore --no-owner --no-acl --role=openglazier --exit-on-error -d openglazier <dump>`, as `postgres`. The preview instance's objects owned by another role land as `openglazier`.
  7. **Import only:** `cp -a <dir>/files/. /data/files/`, then `chown -R og:og`.
  8. `openglazier verify-key`.
  9. It prints "Restored <dump>. Start OpenGlazier normally; pending migrations run on start, after a fresh dump."
- Exit codes: 0, 1 (restore or key failed), 64 (usage), 75 (in use).
- `openglazier verify-key` (in `cli.ts`):
  - `open()`s every `users.totp_secret_enc` with the configured key;
  - `0` + "The key opens the stored TOTP secret." or "Nothing is sealed yet; any key works.";
  - `1` + "APP_ENCRYPTION_KEY does not open the stored TOTP secret: this is not the key this database was created with."

- [ ] **Step 1: Write the failing tests**

```ts
// verify-key.test.ts (DB): runCli(['verify-key'], io)
it('no sealed secret → 0 "Nothing is sealed yet"', async () => {});
it('a TOTP secret sealed with the configured key → 0', async () => {});
it('a TOTP secret sealed with another key → 1 and the message, no stack trace', async () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/account/verify-key.test.ts`. Expected: FAIL (USAGE, exit 2).
- [ ] **Step 3: Implement** `verify-key` (it reuses `open` from `shared/crypto.ts`; the existing `runCli` `io` gets an optional `encryptionKey: Buffer`, set in the entry block from `config.encryptionKey`) and `og-restore`.
- [ ] **Step 4: Run** the test, then this manual round trip on the image (Task 10 automates it):

```bash
docker run -d --name og-p13-t5 -p 127.0.0.1:18640:80 -v og-p13-t5a:/data og-p13-plan-phase-13:dev   # wait healthy
docker exec og-p13-t5 sh -c '. /usr/local/lib/og/env.sh && pg_dump -Fc -Z0 -f /data/backups/t5.dump'
docker run --rm -v og-p13-t5a:/data --entrypoint og-restore og-p13-plan-phase-13:dev /data/backups/t5.dump; echo "exit=$?"   # 75 (in use)
docker stop -t 35 og-p13-t5
docker run --rm -v og-p13-t5a:/data --entrypoint og-restore og-p13-plan-phase-13:dev /data/backups/t5.dump; echo "exit=$?"   # 0
docker start og-p13-t5   # healthy again
docker rm -f og-p13-t5; docker volume rm og-p13-t5a
```

Then shellcheck and the gate. Expected: PASS and the exit codes shown.

- [ ] **Step 5: Commit:** `git add infra/image apps/api/src/cli.ts apps/api/src/modules/account/verify-key.test.ts && git commit -m "feat(ops): og-restore (dump, restic, import) and openglazier verify-key (Task 5)"`

**Deviations (as built):**

- `og-restore` checks `/data/.lock` before it writes anything (restic and the imported key land in `/data` before step 3), then again after `init-data`.
- It runs `init-data` with `sh`: a one-off `--entrypoint og-restore` container never ran `/init`, so `with-contenv` has no saved environment to load.
- `pg_restore` reads the dump on stdin (`postgres` cannot read `og`'s 0700 `backups/`) into a new `openglazier_restore` database, which replaces `openglazier` only once the restore completed (review fix: the plan dropped the live database first, so a truncated or wrong dump lost the current data).
- `db-ensure.sql` takes the password with `\getenv pw PGPASSWORD` instead of `psql -v pw=…`: argv is readable by every user in the container, environ is not (review fix).
- Proved on the image (a throwaway script, not committed; everything it made was removed): first boot under `--memory 3g` (healthy, one setup token, `datcollate` `C.UTF-8`, memory.peak 365 MiB after boot and `seed-sample`); a second container on the live volume stops with the lock message; `og-restore` on a running volume exits 75; recreating on the same volume keeps both secrets byte-identical, `PG_VERSION`'s inode (no second initdb), the data and the TOTP secret, and prints no setup token; a different `APP_ENCRYPTION_KEY` stops the container with the "differs" message and leaves the key file alone; an image with a failing `0099_broken` migration stops with the psql error after a readable `pre-p13-broken-….dump` whose sidecar lists it, and the previous image then starts on the untouched data; a truncated dump makes `og-restore` exit 1 and the current data still starts; `og-restore <dump>` on the stopped volume exits 0 and the data is the dump's; `--import` onto a fresh volume carries the key, data and files (owned by `og`) and starts with no setup token; `--import` with a wrong key exits 1 with the `verify-key` message; `--import` onto a volume with another key refuses; `--from-restic` from a local repository onto a fresh volume restores and starts with the data and files.

---

## Lane B: backups, ops-check, customer import, Settings

### Task 6: Backup status, "Back up now" and the nightly cron

**Files:**

- Create:
  - `infra/image/rootfs/usr/local/bin/og-backup`;
  - `apps/api/src/modules/account/backups.ts`;
  - `apps/api/src/modules/account/backups.test.ts`.
- Modify:
  - `apps/api/src/config.ts`: `backups`, from `BACKUP_COMMAND` (optional), `BACKUP_DIR` (default `/data/backups`) and `RESTIC_REPOSITORY` (optional);
  - `apps/api/src/config.test.ts`;
  - `apps/api/src/modules/account/settings.routes.ts` (two routes);
  - `apps/api/src/shared/jobs/queues.ts`: `'ops.backup': Record<string, never>`, `'ops.check': Record<string, never>`;
  - `apps/api/src/shared/jobs/job-queue.ts`: `QUEUE_OPTIONS['ops.backup'] = { retryLimit: 1, expireInSeconds: 4 * 3600 }`; check the option name against pg-boss 12's `createQueue` docs;
  - `apps/api/src/main.ts` (the cron and worker);
  - `apps/api/src/app.ts` (pass `config.backups`);
  - `apps/api/src/contract.test.ts`.

**Interfaces:**

```ts
// config.ts
readonly backups: { readonly command: string; readonly dir: string; readonly repository: string | null } | null; // null: no BACKUP_COMMAND (dev/test)

// modules/account/backups.ts
export function maskRepository(repo: string): string; // `//user:secret@` → `//***@`
export async function readBackupStatus(cfg: Config['backups']): Promise<BackupStatus>; // reads <dir>/.status/{last-dump,last-offsite,last-error}
export function runBackup(cfg: NonNullable<Config['backups']>, log: Logger): Promise<void>; // execFile(command, [], { timeout: 4 h }); stdout lines → log.info, rejects with the last stderr line
```

- Status files, written atomically by `og-backup`:
  - `last-dump` = `<ISO instant> <bytes>`;
  - `last-offsite` = `<ISO instant>`;
  - `last-error` = one line, removed after a successful run.
- Routes (owner session, CSRF on POST, per `ops.md`):
  - `GET /api/settings/backups` → `BackupStatus`;
  - `POST /api/settings/backups/run` → `202 { queued: true }` via `jobs.send(prisma, 'ops.backup', {}, { singletonKey: 'manual' })`, or `409 BACKUPS_UNAVAILABLE` when `config.backups` is null.
- `main.ts`, when `config.backups`:
  - `boss.schedule('ops.backup', '30 3 * * *', {}, { tz: <company timezone from settings> })`;
  - the worker calls `runBackup`.

`og-backup` (sh, runs as `og` in the image):

```sh
#!/bin/sh
# Nightly: a verified pg_dump into $BACKUP_DIR, then restic to the offsite repository when configured (spec §8.2).
set -eu
. /usr/local/lib/og/env.sh
st=$BACKUP_DIR/.status
exec 8>"$BACKUP_DIR/.backup.lock"
flock -n 8 || { echo "og-backup: a backup is already running"; exit 0; }
fail() { printf '%s\n' "$1" >"$st/last-error.tmp" && mv "$st/last-error.tmp" "$st/last-error"; echo "og-backup: $1" >&2; exit 1; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
f="$BACKUP_DIR/nightly-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump -Fc -Z0 -f "$f.tmp" && pg_restore -l "$f.tmp" >/dev/null && mv "$f.tmp" "$f" || { rm -f "$f.tmp"; fail "pg_dump failed"; }
printf '%s %s\n' "$(now)" "$(stat -c %s "$f")" >"$st/last-dump.tmp" && mv "$st/last-dump.tmp" "$st/last-dump"
ls -1t "$BACKUP_DIR"/nightly-*.dump | tail -n +8 | xargs -r rm -f
if [ -n "${RESTIC_REPOSITORY:-}" ]; then
  restic cat config >/dev/null 2>&1 || restic init >/dev/null || fail "restic init failed"
  restic backup --quiet --tag openglazier --exclude "$BACKUP_DIR/*.tmp" --exclude "$BACKUP_DIR/.backup.lock" \
    "$BACKUP_DIR" /data/files /data/config || fail "restic backup failed"
  restic forget --quiet --tag openglazier --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune || fail "restic forget failed"
  restic check --quiet || fail "restic check failed"
  now >"$st/last-offsite.tmp" && mv "$st/last-offsite.tmp" "$st/last-offsite"
fi
rm -f "$st/last-error"
[ -z "${BACKUP_PING_URL:-}" ] || node -e 'fetch(process.argv[1]).catch(() => {})' "$BACKUP_PING_URL"
```

- [ ] **Step 1: Write the failing tests**

```ts
// backups.test.ts
it('maskRepository hides user:password in s3:/rest: URLs and leaves a plain path alone', () => {});
it('readBackupStatus: no files → all null; files → instants, bytes and the error line', async () => {});
it('runBackup: a fake command that prints and exits 0 resolves; exit 1 rejects with its last stderr line', async () => {
  /* BACKUP_COMMAND = a temp sh script */
});
// DB app tests (buildDbTestApp with config.backups set to a temp dir and a fake command)
it('GET /api/settings/backups → 200 BackupStatus; 401 without a session', async () => {});
it('POST /api/settings/backups/run → 202 and one ops.backup job; twice → still one (singletonKey)', async () => {});
it('POST /api/settings/backups/run without BACKUP_COMMAND → 409 BACKUPS_UNAVAILABLE problem+json', async () => {});
// config.test.ts
it('backups: null without BACKUP_COMMAND; dir defaults to /data/backups; repository from RESTIC_REPOSITORY', () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/account/backups.test.ts src/config.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add both routes to `contract.test.ts` with `BackupStatusSchema`/`BackupRunSchema`.
- [ ] **Step 4: Run** the tests, `shellcheck -s sh og-backup` and the gate. Expected: PASS. The restic path is exercised in Task 10.
- [ ] **Step 5: Commit:** `git add apps/api infra/image/rootfs/usr/local/bin/og-backup && git commit -m "feat(ops): backup status, run and nightly cron (Task 6)"` and push at once.

**Deviations (as built):**

- The `ops.backup` queue has pg-boss policy `stately` (at most one queued and one running job per key) besides `retryLimit: 1` and `expireInSeconds: 14400` (option names checked against pg-boss 12.43's `QueueOptions`), so a second "Back up now" while one is queued adds no job.
- `settingsRoutes` also takes `prisma` and `jobs` (the job is sent in a transaction, as every other send).
- `og-backup` prints one line per step (`dumped nightly-….dump`, `offsite backup done` or `offsite backups are off (RESTIC_REPOSITORY is not set)`), which the app logs; it never prints the repository or any credential. The app also warns at boot: `RESTIC_REPOSITORY is not set: offsite backups are OFF`.
- Lane A follow-up (its own commit): `init-data` now keeps `/data/.lock` until it exits, so two containers started at once on a new volume never both run `initdb`; and `postgres/run`, on losing the lock to another container, prints the lock message and exits 75, which its new `finish` turns into s6's permanent failure (125), so s6-rc fails and the container stops (exit 1, like every refused oneshot) instead of restarting postgres forever while unhealthy. `/run/s6/basedir/bin/halt` was tried first: during stage 2 it does nothing. Proved on the image: three simultaneous pairs on new volumes each left one healthy container and one stopped with the lock message; a second container whose `init-data` was bypassed stopped the same way through `postgres/run`.
- `maskRepository` hides everything from `//` to the first `@`, so a password with an unescaped `/` is hidden too (a repository path containing `@` is over-masked, never leaked).
- Checked on the image against a local throwaway restic repository (no cloud provider): `og-backup` writes `last-dump`, then `last-offsite`, and the snapshot holds the dumps and `/data/config`; a wrong `RESTIC_PASSWORD` writes `last-error` without printing any secret; a second run while one holds the lock exits 0; an `ops.backup` job is run by the app's worker, and the nightly schedule is `30 3 * * *` in the company's zone.

### Task 7: The ops-check cron (spec §8.4)

**Files:**

- Create:
  - `apps/api/src/modules/account/ops-check.ts`;
  - `apps/api/src/modules/account/ops-check.test.ts`.
- Modify: `apps/api/src/main.ts`: `ops.check` every 15 minutes, always.

**Interfaces:**

```ts
export type OpsProblem =
  | { readonly kind: 'failed-jobs'; readonly count: number } // pg-boss jobs failed in the last 24 h
  | { readonly kind: 'disk'; readonly usedPercent: number } // > 80 on the STORAGE_FS_ROOT filesystem
  | { readonly kind: 'offsite-stale'; readonly since: string | null } // repository set, last-offsite older than 26 h
  | { readonly kind: 'offsite-missing' }; // in the image (backups set) without RESTIC_REPOSITORY
export async function findProblems(deps: {
  prisma: PrismaClient;
  config: Config;
  now: Date;
  statfs?: (p: string) => Promise<{ blocks: number; bavail: number }>;
}): Promise<OpsProblem[]>;
/** Emails the owner once per problem kind per local day (reminders_sent: 'ops', instance id, '<kind>:<YYYY-MM-DD>'); logs when SMTP is off. */
export async function opsCheck(deps: {
  prisma: PrismaClient;
  config: Config;
  mail: MailTransport;
  log: Logger;
  now: Date;
}): Promise<number>;
```

The failed-job count uses pg-boss 12's own API if it has one (for example, queue stats); otherwise `SELECT count(*)::int FROM pgboss.job WHERE state = 'failed' AND completed_on > now() - interval '24 hours'`. Check the table and column names against pg-boss 12 and record which was used.

- [ ] **Step 1: Write the failing tests**

```ts
it('no problems → nothing sent', async () => {});
it('a failed pg-boss job in the last 24 h → one email to the owner listing it; a second run the same day sends nothing', async () => {});
it('disk 81% (fake statfs) → problem; 80% → none', async () => {});
it('repository set and last-offsite 27 h ago → offsite-stale; 25 h → none; never → stale with since null', async () => {});
it('backups set without RESTIC_REPOSITORY → offsite-missing; outside the image (backups null) → none', async () => {});
it('the next local day re-sends a still-open problem (America/Regina clock, no hard-coded offsets)', async () => {});
it('log mail transport (no SMTP) → a warn log, no throw', async () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/account/ops-check.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The email has the subject "OpenGlazier needs attention" and one line per problem with what to do (for example, "Offsite backup last succeeded …: check RESTIC_* in /etc/openglazier/env, then Settings → Backups → Back up now").
- [ ] **Step 4: Run** the tests and the gate. Expected: PASS.
- [ ] **Step 5: Commit:** `git add apps/api && git commit -m "feat(ops): ops-check cron emails the owner about failed jobs, disk and stale offsite backups (Task 7)"`

**Deviations (as built):**

- Failed jobs are counted with SQL on `pgboss.job` (`state = 'failed' AND completed_on > now − 24 h`): pg-boss 12.43's `getQueues`/`getQueueStats` count every retained failure, with no time window.
- One email per run lists only the problems not yet reported that local day. If sending throws, that day's `reminders_sent` keys are deleted, so the next run (15 min) retries. With the log transport the keys are kept, so the warning is logged once a day, not every 15 minutes.
- Before setup (no owner or `instance_settings` row) nothing is reported.
- Disk use is `(blocks − bavail) / blocks`, rounded, as `df` shows it to a non-root user.

### Task 8: `openglazier import-customers` (dry run, then commit)

**Files:**

- Create:
  - `apps/api/src/modules/crm/import.ts`;
  - `apps/api/src/modules/crm/import.test.ts`;
  - `fixtures/customers/SYNTHETIC-customers.csv` (6 rows: 3 good, 1 duplicate email in the file, 1 matching an existing customer by phone, 1 invalid email).
- Modify:
  - `apps/api/src/modules/crm/index.ts` (exports);
  - `apps/api/src/cli.ts` (`import-customers [--commit] <file.csv>` + `USAGE`);
  - `docs/ops/README.md` (a short section with the column list).

**Interfaces:**

- CSV header (any order; unknown columns are an error): `name,type,email,phone,billing_address,province,terms_days,notes,site_address`.
- Empty cells take the `CustomerInputSchema` defaults.
- A 10-digit NANP phone (`(403) 555-0100`, `403-555-0100`) is normalised to E.164 `+1…` in the importer only, when `PhoneE164Schema` refuses it as typed.

```ts
export interface CustomerImportPlan {
  readonly add: readonly {
    readonly row: number;
    readonly input: CustomerInput;
    readonly site: string | null;
  }[];
  readonly skip: readonly {
    readonly row: number;
    readonly name: string;
    readonly reason: 'email-exists' | 'phone-exists' | 'duplicate-in-file';
  }[];
  readonly errors: readonly { readonly row: number; readonly message: string }[];
}
export async function planCustomerImport(
  prisma: PrismaClient,
  csv: string,
): Promise<CustomerImportPlan>; // csv-parse (existing dep)
export async function commitCustomerImport(
  crm: CrmService,
  plan: CustomerImportPlan,
): Promise<number>; // customers.create + sites.create per row
```

CLI output:

- `6 rows: 3 to add, 2 skipped (email-exists 0, phone-exists 1, duplicate-in-file 1), 1 error.`
- then up to 20 lines `row 6: email: Invalid email address`;
- then `Dry run; add --commit to import.`, or `Imported 3 customers.`

`--commit` with errors exits 1: `Fix the 1 error first; nothing imported.`

- [ ] **Step 1: Write the failing tests**

```ts
it('SYNTHETIC-customers.csv: 3 add, 2 skip with reasons, 1 error at row 6', async () => {});
it('--commit with an error refuses and imports nothing', async () => {});
it('--commit on a clean file imports customers and their site; running it again adds 0 (all email-exists)', async () => {});
it('a national phone (403) 555-0100 becomes +14035550100; a 9-digit phone is an error', async () => {});
it('an unknown header column is an error naming it', async () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/crm/import.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `TODO(real-data)`: map the owner's real export columns when it arrives (owner question 5).
- [ ] **Step 4: Run** the tests and the gate. Expected: PASS.
- [ ] **Step 5: Commit:** `git add apps/api fixtures/customers docs/ops/README.md && git commit -m "feat(crm): openglazier import-customers with a dry-run report (Task 8)"`

**Deviations (as built):**

- A fourth skip reason, `name-exists`: a row with neither email nor phone is matched by name (any case), or a re-run would add it again. The report line lists it: `(email-exists 0, phone-exists 1, name-exists 0, duplicate-in-file 1)`.
- A row is checked on its email and its phone, so a new email with a known phone is `phone-exists`; `province` is upper-cased before validation.
- Without a file argument the CSV is read from stdin, so the owner can run `docker exec -i openglazier openglazier import-customers < customers.csv` without copying the file into the volume.
- `CustomerImportPlan` also carries `rows` (the data row count) for the report; a header error is reported as `file: unknown column(s): …`.
- `commitCustomerImport` creates customers one by one, as the plan's interface does (no shared transaction): after a crash a re-run skips the customers already made (`shortcut:` comment).

### Task 9: Settings → Backups (web)

**Files:**

- Create:
  - `apps/web/src/features/settings/BackupsSettings.tsx`;
  - `apps/web/src/features/settings/BackupsSettings.test.tsx`;
  - `apps/web/src/mocks/ops-handlers.ts`.
- Modify:
  - `apps/web/src/routes/settings.tsx` (one section);
  - `apps/web/src/mocks/browser.ts`;
  - `apps/web/src/test/server.ts`.

**Interfaces:**

- The panel shows:
  - "Last local backup" (relative time + size);
  - "Last offsite backup" (time, or "Not set up: add RESTIC_* to the server's env file (docs/ops/README.md)");
  - the masked repository;
  - the last error in red.
- The "Back up now" button is disabled when `enabled` is false, with the text "Backups run in the OpenGlazier image".
- On `202` it says "Started. This takes a few minutes; refresh to see the result."
- The MSW mock answers `409 BACKUPS_UNAVAILABLE` when its state has `enabled: false`, as the api does.
- No Mantine `Tooltip` (the bundle rule): use a native `title`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows the last local and offsite backup and the masked repository', async () => {});
it('offsite not set up → the env-file hint; enabled false → the button is disabled with the image hint', async () => {});
it('Back up now → POST, then the started message; a 409 shows the problem detail', async () => {});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/settings/BackupsSettings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, the gate and `pnpm --filter @openglazier/web build` (the initial-bundle assertion still holds). Expected: PASS.
- [ ] **Step 5: Commit:** `git add apps/web && git commit -m "feat(web): Settings → Backups status and Back up now (Task 9)"`

**Deviations (as built):**

- The query and the POST live in `BackupsSettings.tsx` (two calls; no separate `api.ts`).
- The image hint is both the disabled button's native `title` and a visible line under it: a `title` never shows on a phone.
- The "Offsite repository" row appears only when one is set. The mock starts as the image goes live (local dumps, offsite not set up); tests set `mockBackups.status`.

---

## Lane C: proof and delivery

### Task 12: CI: image job, GHCR release, nightly ZAP and Trivy

**Files:**

- Modify: `.github/workflows/ci.yml`.
- Create:
  - `.github/workflows/release.yml`;
  - `.github/workflows/nightly.yml`;
  - `.trivyignore` (empty, with a header saying every entry needs a reason and a review date).

**Interfaces:**

- **`ci.yml`:**
  - the `verify` job gains `pnpm audit --prod --audit-level high` after Install. If pnpm 12's `audit` cannot reach the advisory endpoint, use `ghcr.io/google/osv-scanner:<pinned>` on `pnpm-lock.yaml` instead and record which one under Deviations;
  - a new `image` job (`timeout-minutes: 40`):
    1. `docker build -f infra/image/Dockerfile --build-arg OG_VERSION=ci-${{ github.sha }} -t og:ci .`;
    2. `sh infra/image/size.sh og:ci 900`;
    3. Trivy: `docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:0.77.0@sha256:… image --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 og:ci`;
    4. shellcheck over `infra/image/rootfs/usr/local/{bin,lib/og}/*` and `infra/scripts/*.sh`;
    5. `OG_IMAGE=og:ci pnpm --filter @openglazier/api test:image` (added in Task 10).
- **`release.yml`**, on `push: tags: ['v*']`, with `permissions: { contents: write, packages: write }`:
  1. the same build with `OG_VERSION=${GITHUB_REF_NAME#v}`, size check, Trivy and `test:image`;
  2. `echo "$GITHUB_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin`;
  3. tag and push `ghcr.io/joeglenn/openglazier:<version>`, plus `:latest` when the tag has no `-`;
  4. `gh release create "$GITHUB_REF_NAME" --notes "ghcr.io/joeglenn/openglazier:<version> (digest <sha256>), <n> MB uncompressed"`, with `--prerelease` for `-rc` tags.

  No third-party actions beyond the existing pinned `checkout`/`pnpm`/`setup-node`.

- **`nightly.yml`**, on `schedule: '17 7 * * *'` + `workflow_dispatch`:
  1. build the image;
  2. run it with `-p 127.0.0.1:18640:80` and wait until healthy;
  3. finish setup through the API with the token from `docker exec … openglazier setup-token` (so ZAP sees the signed-out app as a stranger would);
  4. ZAP: `docker run --rm --network host ghcr.io/zaproxy/zaproxy:stable@sha256:… zap-baseline.py -t http://127.0.0.1:18640 -I`;
  5. `trivy image ghcr.io/joeglenn/openglazier:latest` (skipped while nothing is published).

- [ ] **Step 1: Write the failing check.** Add the `image` job's size step with a budget of `100`.
- [ ] **Step 2: Run** that step locally: `sh infra/image/size.sh og-p13-plan-phase-13:dev 100`. Expected: FAIL (exit 1). This proves the gate bites.
- [ ] **Step 3: Implement** the three workflows with the budget at 900. Until Task 10 lands, the `test:image` step is guarded with `if: hashFiles('apps/api/vitest.image.config.ts') != ''`.
- [ ] **Step 4: Run** `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7 -color` (pinned) and the gate, then push. Expected: actionlint is clean, and `gh run list -R joeglenn/openglazier -L 1` (from the integrator's machine) shows `ci` green, including `image`.
- [ ] **Step 5: Commit:** `git add .github .trivyignore && git commit -m "ci: image build, size, Trivy, audit; GHCR release on tags; nightly ZAP (Task 12)"`

**Deviations (as built):**

- `pnpm audit --prod --audit-level high` works with pnpm 12.30 ("No known vulnerabilities found"), so no OSV-Scanner fallback.
- Trivy reads `.trivyignore` through a bind mount and `--ignorefile` (the container's working directory is not the repo).
- Trivy found 8 HIGH findings, all in the Go binaries copied from the official `caddy:2.11-alpine` (v2.11.9, Go 1.27.3) and `restic/restic:0.20.0` (Go 1.27.4) images; both are the newest upstream releases, so there is no fixed image to pin. They are accepted in `.trivyignore` with `exp:2027-01-31` (Trivy reports them again on that day) and the reason above them; every other package is clean.
- shellcheck runs with `-S warning`: `-s sh` for the image scripts (it does not recognise `#!/command/with-contenv sh`), `-s bash` for `infra/scripts/*.sh`; `db-ensure.sql` is not a script. The pre-existing `infra/scripts/dev.sh` got a `# shellcheck source=/dev/null` line for its env file.
- A tag with any `-` is a prerelease (no `:latest`, `--prerelease`), not only `-rc` ones.
- Local proof: actionlint 1.7.7 (digest-pinned) clean; `size.sh … 100` exits 1 and `… 900` exits 0 (848 MB); Trivy exits 0 with the ignore file. Not proven here: the workflows on GitHub. `ci.yml` runs on pushes to main and on pull requests, so pushing this branch runs nothing; ZAP was not run on the dev box (nightly only).

### Task 13: Host scripts and the operator's runbook

**Files:**

- Create:
  - `infra/scripts/og-host.sh`;
  - `infra/scripts/smoke.sh`;
  - `infra/scripts/bootstrap-vps.sh`.
- Modify: `docs/ops/README.md` (keep the price-sheet section; add the sections listed below).

**Interfaces:**

- **`og-host.sh <start|upgrade|rollback|drill> [tag]`** (bash, run as root on the droplet or as the docker-group user on the dev box).
  - Settings:

    | Variable        | Default                                                                  |
    | --------------- | ------------------------------------------------------------------------ |
    | `OG_ETC`        | `/etc/openglazier`                                                       |
    | `OG_NAME`       | `openglazier`                                                            |
    | `OG_VOLUME`     | `openglazier`                                                            |
    | `OG_REPO`       | `ghcr.io/joeglenn/openglazier`                                           |
    | `OG_PUBLISH`    | empty = `--network host`; set = `-p $OG_PUBLISH` (the dev box and tests) |
    | `OG_DRILL_PORT` | `18649`                                                                  |

  - The container is always run with `--name $OG_NAME --restart unless-stopped --stop-timeout 35 --memory ${OG_MEMORY:-6g} -v $OG_VOLUME:/data --env-file $OG_ETC/env`.
  - `start <tag>`: run the container, wait until healthy (5 min), then `smoke.sh http://127.0.0.1` (or the published address), and write `$OG_ETC/current-tag`.
  - `upgrade <tag>`:
    1. `docker pull`;
    2. current → `$OG_ETC/previous-tag`;
    3. `docker stop`, `docker rm`;
    4. `start <tag>`.

    If the new container is not healthy, it prints the rollback command. It never rolls back by itself.

  - `rollback`: start the previous tag. If its container exits 75, it shows the refusal from `docker logs`, runs the named `og-restore` dump with the previous image, and starts it again.
  - `drill`:
    1. `docker volume create og-drill-<utc>`;
    2. `og-restore --from-restic latest`, with the env file passed to that one-off container only;
    3. run the instance with `-e ROLE=web`, no env file, on `-p 127.0.0.1:$OG_DRILL_PORT:80`;
    4. `smoke.sh` and `openglazier verify-key`;
    5. remove the container and volume;
    6. on success, ping `DRILL_PING_URL` if set. Exit 0 only if every step passed.
- **`smoke.sh <base-url> [domain]`** (bash + curl):
  - `/readyz` 200 with `"db":"ok"`, `"storage":"ok"` and `"pdf":"ok"`;
  - `/` and `/designs` 200 with `<title>OpenGlazier`;
  - `/sw.js` 200, `javascript`, `cache-control: no-cache`;
  - `/internal/tls-allowed?domain=x` returns the SPA HTML (proves it is not proxied);
  - with `domain`:
    - `curl -sI -4 http://<domain>/` → `308` with `location: https://<domain>/`;
    - the same with `-6` (prints `SKIP ipv6: this host has no IPv6 route` when `curl -6` cannot connect at all);
    - `https://<domain>/` carries `strict-transport-security`.
- **`bootstrap-vps.sh`** (bash, root, on a fresh Ubuntu 24.04 or 26.04 LTS droplet; idempotent):
  - `apt-get update && apt-get -y upgrade`;
  - install `docker.io ufw fail2ban unattended-upgrades`;
  - `/etc/docker/daemon.json` `{"log-driver":"local","log-opts":{"max-size":"20m","max-file":"5"}}`, then restart Docker;
  - UFW: deny incoming; allow `22/tcp`, `80/tcp`, `443/tcp`, `443/udp` (HTTP/3);
  - sshd: `PasswordAuthentication no`, `PermitRootLogin prohibit-password`;
  - fail2ban's default `sshd` jail;
  - unattended-upgrades with `Automatic-Reboot "true"` at `04:30`;
  - a 2 GB `/swapfile` and `vm.swappiness=10`;
  - `install -d -m 700 /etc/openglazier` and `touch /etc/openglazier/env && chmod 600`;
  - install `og-host.sh` as `/usr/local/sbin/openglazier-host` and `smoke.sh` beside it;
  - root crontab `0 5 1 * * /usr/local/sbin/openglazier-host drill >>/var/log/openglazier-drill.log 2>&1`.
- **`docs/ops/README.md` sections:**
  - Install on the dev box (`-p 127.0.0.1:8640:80`);
  - Install on the droplet (`bootstrap-vps.sh`, then `openglazier-host start <tag>`);
  - First run before a domain (SSH tunnel; setup token from `docker logs` or `docker exec openglazier openglazier setup-token`);
  - Domain and HTTPS (A + AAAA records, Settings → Domain, `SERVER_PUBLIC_IPS`);
  - Email on DigitalOcean (port 2525);
  - The env file reference (every variable `config.ts` reads, plus `RESTIC_*`, `AWS_*`, `BACKUP_PING_URL`, `DRILL_PING_URL`, `OG_TLS_ISSUER`, `PG_SHARED_BUFFERS`);
  - Upgrade, Rollback, Backups (B2 through the S3 API: `RESTIC_REPOSITORY=s3:https://<endpoint>/<bucket>/openglazier`);
  - Restore drill, Restore onto a new host;
  - Moving the preview instance into the image (the procedure in Part B);
  - Postgres major upgrade (below);
  - Memory;
  - Troubleshooting (`docker logs openglazier`, `docker exec openglazier s6-rc -a list`, the refusal messages and what each means).
- **The Postgres major upgrade procedure** (ADR-012's manual shortcut; documented, not automated). For 16 → 17:
  1. `docker exec openglazier og-backup`;
  2. `docker stop openglazier`;
  3. copy the newest dump, `files/` and the key from the old volume into an `--import` directory with a throwaway `debian:trixie-slim` container;
  4. `docker volume create openglazier-pg17`;
  5. `og-restore --import` with the **new** image (its newer `pg_restore` reads 16's dump format);
  6. `openglazier-host start` with `OG_VOLUME=openglazier-pg17`;
  7. keep the old volume for 30 days.

- [ ] **Step 1: Write the failing test.** It goes in `apps/api/image-test/host.test.ts`; Task 10 adds the harness, so this task writes it against `OG_IMAGE` and runs it with `vitest run -c vitest.image.config.ts host` once Task 10's config exists, or by hand with the commands below until then:
  - `start` with `OG_PUBLISH=127.0.0.1:18650:80`, `OG_ETC=<tmp>` and an empty env file: healthy, and smoke passes;
  - `upgrade` to an expand-migration image, then `rollback`: back on the first tag, healthy, with the data kept;
  - `drill` against a local restic repository (`RESTIC_REPOSITORY=/repo` on a second volume) after `docker exec … og-backup`: exits 0, and leaves no `og-drill-*` volume behind.
- [ ] **Step 2: Run it.** Expected: FAIL (no script).
- [ ] **Step 3: Implement** the three scripts and the runbook.
- [ ] **Step 4: Run** the test and shellcheck (`-s bash` for the host scripts), then `bash infra/scripts/smoke.sh http://127.0.0.1:18650` against a running dev instance. Expected: PASS. `bootstrap-vps.sh` is checked only by shellcheck here; it runs for real in Task 15.
- [ ] **Step 5: Commit:** `git add infra/scripts docs/ops apps/api/image-test/host.test.ts && git commit -m "feat(ops): host start/upgrade/rollback/drill, smoke check, droplet bootstrap, runbook (Task 13)"`

**Deviations (as built):**

- `host.test.ts` needs Task 10's harness, so `image-test/harness.ts`, its two migration fixtures, `vitest.image.config.ts` and the `test:image` script land in this task's commit. `apps/api/tsconfig.json` includes `image-test` and `*.ts` (typed lint), and `tsconfig.build.json` keeps `include: ["src"]`, so neither reaches `dist`.
- `OG_MEMORY` (default `6g`) and `OG_DOCKER_ARGS` (extra `docker run` arguments for the instance and the `og-restore` one-offs; the test mounts its local restic repository with it) were added to the settings table.
- `start` stops a container that did not become healthy (kept for `docker logs`), so `--restart unless-stopped` cannot loop a refused migration. A container that stopped or restarted counts as failed at once instead of after 5 minutes.
- `rollback` finds the dump in the refusal line `og-migrate` prints (`… --entrypoint og-restore <this image> <dump>`), because a refused container stops with exit status 1, not 75 (Task 3's Deviations). `previous-tag` is left as it is.
- The drill copy runs with `--memory 2g`. `DRILL_PING_URL` comes from the environment, else from the env file.
- `bootstrap-vps.sh` installs both scripts in `/usr/local/lib/openglazier/` and links `/usr/local/sbin/openglazier-host` to `og-host.sh`, which finds `smoke.sh` beside its real path. The sshd drop-in is `00-openglazier.conf`, because sshd keeps the first value and cloud-init's file is `50-`. fail2ban's sshd jail reads the journal (`backend = systemd`).
- The smoke check found that Caddy served `/sw.js` without `Cache-Control: no-cache`; `infra/caddy/Caddyfile` now sets it (Task 3's file, fixed here).
- Proof: `host.test.ts` passes (start → upgrade b → rollback → upgrade c → rollback with og-host's restore → drill against a local restic repository; 5 tests, about 90 s), and fails when the rollback's dump lookup is broken. shellcheck (`-S warning -s bash`) is clean. `smoke.sh`'s domain checks (IPv4/IPv6 308, HSTS) and `bootstrap-vps.sh` were only shellchecked; they run for real in Task 15.

### Task 10: Image tests

**Files:**

- Create:
  - `apps/api/vitest.image.config.ts` (`include: ['image-test/**/*.test.ts']`, `fileParallelism: false`, `testTimeout: 600_000`, `hookTimeout: 900_000`);
  - `apps/api/image-test/{harness,boot,https,upgrade,restore,resources}.test.ts`. The harness is `harness.ts`, not a test;
  - `apps/api/image-test/fixtures/{9998_it_expand,9999_it_rename_contract}/migration.sql`.
- Modify: `apps/api/package.json` (`"test:image": "vitest run -c vitest.image.config.ts"`).

**Interfaces (`harness.ts`):**

```ts
export const IMAGE: string; // process.env.OG_IMAGE ?? throws "build the image and set OG_IMAGE"
export function docker(...args: string[]): Promise<{ code: number; out: string; err: string }>;
export interface Instance {
  readonly name: string;
  readonly base: string;
  readonly https?: string;
  exec(...cmd: string[]): Promise<{ code: number; out: string }>;
  logs(): Promise<string>;
  stop(): Promise<void>;
  remove(): Promise<void>;
}
/** `og-it-<pid>-<n>` names; everything made is removed in afterAll (containers, volumes, networks, derived images). */
export async function run(o: {
  volume: string;
  image?: string;
  env?: Record<string, string>;
  https?: boolean;
  memory?: string;
  networks?: string[];
}): Promise<Instance>; // waits for healthy, or returns after exit for refusal tests
export async function owner(
  i: Instance,
  o?: { totp?: boolean },
): Promise<{
  login(): Promise<Response>;
  api(method: string, path: string, body?: unknown): Promise<Response>;
  totpSecret: string | null;
}>; // setup through the API with `openglazier setup-token`, cookie jar + x-csrf-token, otpauth for codes
export async function derivedImage(name: string, migrations: string[]): Promise<string>; // FROM IMAGE + COPY fixtures/<m> /app/prisma/migrations/<m> + ENV OG_VERSION=it-<name>
```

- [ ] **Step 1: Write the failing tests** (each names the Review Focus item it proves):

```ts
// boot.test.ts
it('first boot: healthy, /readyz all ok, one setup token, no TCP 5432, nothing on :2019, datcollate C.UTF-8 (RF 11, 15)', async () => {});
it('recreate on the same volume: same key and db password bytes, no second initdb, owner logs in with password + TOTP, the customer is there (RF 1)', async () => {});
it('env APP_ENCRYPTION_KEY different from the stored key → exit 78 with the message, files unchanged (RF 2)', async () => {});
it('env key on a fresh volume → written to /data/config once; the same env next boot → starts (RF 2)', async () => {});
it('killed during first boot (docker kill at the initdb log line) → the next boot completes (RF 3)', async () => {});
it('a second container on the same volume → exit 75 "Another OpenGlazier container…"; the first stays healthy (RF 4)', async () => {});
it('PG_VERSION 17 in pgdata → exit 78 naming the major-upgrade doc (RF 9)', async () => {
  /* edit PG_VERSION in a stopped volume with a throwaway debian:trixie-slim container */
});
it('the SYNTHETIC PDF price sheet imports through `openglazier import-price-sheet` (pdfjs survives pruning)', async () => {});
// https.test.ts (OG_TLS_ISSUER=internal; publishes 443 on 127.0.0.1:18643)
it('before a domain: a loopback/private client gets the app over http; an HTTPS handshake for any name fails (RF 10)', async () => {});
it('a client on a public-range network gets 308 to https, IPv4 and, where the daemon allows, IPv6 (RF 10)', async () => {
  /* docker network create --subnet <RFC 5737 TEST-NET-2> [--ipv6 --subnet <RFC 3849 prefix>]; a curl container on it;
     IPv6 network creation failing → test.skip with the daemon's error as the reason */
});
it('after PUT /api/settings/domain glass.example.com: HTTPS login sets og_session; Secure, HSTS max-age=31536000; other names still fail (RF 10)', async () => {
  /* curl --resolve glass.example.com:18643:127.0.0.1 -k */
});
// upgrade.test.ts (derived images: B = +9998_it_expand, C = +9998 +9999_it_rename_contract)
it('A → B: pre-it-b-….dump + .migrations exist before 9998 applied; healthy; B → A: A starts and logs "expand only" (RF 5, 7)', async () => {});
it('A → C → A: A exits 75 naming the pre-it-c dump; og-restore with A on it → A healthy, customers readable, data from before C (RF 7)', async () => {});
it('C with a read-only /data/backups → exit 1 "pre-migration dump failed"; A still runs on the untouched schema (RF 5)', async () => {});
// restore.test.ts (a local restic repository on a second volume; RESTIC_PASSWORD made at run time)
it('og-backup: nightly dump + restic snapshot; .status files; Settings → Backups through the API shows both times', async () => {});
it('new host: og-restore --from-restic latest on an empty volume → verify-key ok, login with password + TOTP, the logo is served (RF 8)', async () => {});
it('import: dump + files + key from instance P into a fresh volume → login with TOTP, files served; a wrong key → exit 1 with the verify-key message (RF 8)', async () => {});
it('import: a postgres:16-alpine dump owned by role og, one migration behind → restored as openglazier, the pending migration applies after a pre-dump', async () => {
  /* the dump is made with prisma migrate deploy against a migrations copy missing its newest folder */
});
// resources.test.ts
it('size ≤ 900 MB (du -sxm / in a container); prints the number (RF 13)', async () => {});
it('--memory 3g: 30 PDF renders + 30 design solves keep memory.peak < 2.5 GiB; idle memory.current < 1 GiB after 60 s; app oom_score_adj 500 (RF 12)', async () => {
  /* read /sys/fs/cgroup/memory.peak with docker exec */
});
```

- [ ] **Step 2: Run** `docker build -f infra/image/Dockerfile -t og-p13-plan-phase-13:dev . && OG_IMAGE=og-p13-plan-phase-13:dev pnpm --filter @openglazier/api test:image`. Expected: FAIL on whatever lanes A and B left unfinished; once they have merged, on nothing but the new assertions.
- [ ] **Step 3: Fix what the tests find** in the task that owns the code, and record each fix under that task's Deviations.
- [ ] **Step 4: Run** the same command and the gate. Expected: PASS (IPv6 may be a reported skip). Record memory and size under Deviations. Then `docker ps -a --filter name=og-it- -q` and `docker volume ls --filter name=og-it- -q` are both empty.
- [ ] **Step 5: Commit:** `git add apps/api && git commit -m "test(image): first boot, recreate, secrets, lock, HTTPS, upgrade/rollback, restore, import, size, memory (Task 10)"`

**Deviations (as built):**

- The harness, the fixtures, `vitest.image.config.ts` and `test:image` came with Task 13 (`host.test.ts` needs them). The config is a plain object, so `apps/api` declares no `vitest`/`vite` dependency (dependency-cruiser's `no-undeclared-deps`). It lists vite's default conditions next to `@openglazier/source`.
- Harness interface additions: `Instance.exitCode` (null while it runs; the status once it stopped by itself), `attach(name)`, `waitFor(name)`, `volume()`, `onVolume(vol, script)` (a root shell in the image itself, so no `debian:trixie-slim` pull), `sql(i, q)`, `exec`/`must`, `cleanup()` (removes everything named `og-it-<pid>-…` and the `og-it-<pid>:*` images), and `REPO`/`PREFIX`. `owner()` returns `{ email, password, totpSecret, session, login(on?) }`, so the same owner logs in on a restored copy. Its TOTP codes wait for a step nobody used, because a code is accepted only once.
- Instances publish `127.0.0.1::80` (and `::443`) on ports Docker picks, not fixed `186xx` ports, so parallel runs on the shared daemon cannot collide. They run with `--health-interval 2s`.
- The image prints nothing at initdb. So the crash test kills the container when `docker exec … test -d /data/pgdata.init` first succeeds, asserts that the kill left `pgdata.init/` and no `pgdata/`, and then boots again.
- `https.test.ts` joins the instance to the public-range network only while a stranger's request runs. Docker republishes the ports on `network connect`, and the host's requests then arrive from that network's public gateway, which would turn the loopback checks into 308s. HTTPS from the host uses `curl --resolve`; the public client is `node` in the image itself. IPv6 ran on the dev box (no skip).
- RF 5's failed dump uses a 64 KiB tmpfs over `/data/backups` (a full disk). A read-only mount would make `init-data` fail first, before `og-migrate` runs.
- The memory burst prices 30 SAMPLE shower designs (`seed-sample`): 30 `POST /api/designs/:id/solve` plus 30 `GET /api/designs/:id/install-sheet.pdf`, all at once.
- **Measured on the dev box** (`OG_IMAGE=og-p13-lanec:dev`, all 25 tests in about 400 s, nothing `og-it-*` left afterwards): size **848 MB** (budget 900); under `--memory 3g`, **memory.peak 548–552 MiB** after the burst (budget 2.5 GiB; the 60 requests took about 0.36 s); **idle memory.current 402 MiB** 60 s later (budget 1 GiB); the app's `oom_score_adj` is 500.
- No product code needed a fix beyond Task 13's Caddyfile `Cache-Control` line.

### Task 11: The e2e-real suite against the image, and the save p95

**Files:**

- Create:
  - `infra/compose/e2e-image.yml`;
  - `apps/web/e2e-real/perf.spec.ts`.
- Modify:
  - `infra/scripts/e2e-real.sh`: with `OG_IMAGE` set, it uses `e2e-image.yml` instead of `e2e-real.yml`, skips `pnpm -w build`, gets the token with `compose exec -T openglazier openglazier setup-token` and seeds with `openglazier seed-sample`;
  - `apps/web/e2e-real/phase9.spec.ts`: on the sweep-reminders test, `test.skip(Boolean(process.env['E2E_IMAGE']), 'sweep-reminders runs inside the image; pnpm e2e:real covers it')`.

**Interfaces:**

- `e2e-image.yml` services:
  - `mailpit` (as in e2e-real);
  - `openglazier`: `image: ${OG_IMAGE:?}`, `env_file: ${OG_APP_ENV:?}`, `tmpfs: [/data]`, the image's own healthcheck;
  - `playwright`: as in e2e-real, with `E2E_BASE_URL=http://openglazier` and `E2E_IMAGE=1`, and without the database env.
- The script writes `OG_APP_ENV` to a temp file holding `SMTP_URL`/`MAIL_FROM`, without them for the `OG_NO_SMTP=1` pass. An empty `SMTP_URL` would fail config validation, so the variables are left out instead.
- The service is named `openglazier`, not `app` (HSTS preload).
- `perf.spec.ts`:
  - signed in from `OWNER_STATE`;
  - creates one shower design from the SAMPLE catalogue and saves it 50 times through `PUT` with the current `version`;
  - p95 < 300 ms;
  - the measured p95 is attached as a test annotation.

- [ ] **Step 1: Write the failing test:** `perf.spec.ts`.
- [ ] **Step 2: Run** `OG_IMAGE=og-p13-plan-phase-13:dev pnpm e2e:real`. Expected: FAIL (the script does not know `OG_IMAGE`).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm e2e:real` (the compose stack, unchanged), then `OG_IMAGE=og-p13-plan-phase-13:dev pnpm e2e:real`. Expected: both green, apart from the one reported skip in the image run; the p95 is reported. Wait for `uptime` load < 8 first, as `og-merge.sh` does.
- [ ] **Step 5: Commit:** `git add infra apps/web/e2e-real && git commit -m "test(e2e): the real-stack suite against the image; design save p95 (Task 11)"`

**Deviations (as built):**

- The spec is `apps/web/e2e-real/phase13-perf.spec.ts`, not `perf.spec.ts`. The real specs run in file order on one instance, and `perf` sorts before `phase1.spec.ts`, which saves `OWNER_STATE`.
- `e2e-image.yml` keeps `/data` in a compose volume (`ogdata`), not a tmpfs. The no-SMTP pass recreates the container, and a tmpfs would come back as an unconfigured instance. `down -v` removes the volume.
- In image mode `e2e-real.sh` builds only `./packages/**` (the specs import `@openglazier/core` and `@openglazier/contracts` from `dist`), instead of skipping the build. The no-SMTP pass empties `OG_APP_ENV`, which makes compose recreate the container without `SMTP_URL`. In both modes the first `up` names `openglazier caddy`, and compose starts `postgres` as their dependency.
- Results on the dev box: `OG_IMAGE=og-p13-lanec:dev pnpm e2e:real` gave 20 passed and 2 skipped: `sweep-reminders` (E2E_IMAGE) and the Stripe test-mode spec, which was already skipped as `TODO(real-data)`. The no-SMTP pass gave 1 passed. **Design save p95 37.8 ms** (median 18.7 ms, max 39.6 ms) over 50 saves. The compose stack (`pnpm e2e:real`) is green with the same spec.

---

### Task 14: Phase exit on the dev box

**Files:** `README.md` (install section, the env reference link, ✅/🚧 marks), `docs/roadmap.md` (Phase 13 exit ticks that hold, image size), this plan (Deviations).

- [ ] **Step 1: Run everything**

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real
docker build -f infra/image/Dockerfile -t og-p13-plan-phase-13:dev .
OG_IMAGE=og-p13-plan-phase-13:dev pnpm --filter @openglazier/api test:image
OG_IMAGE=og-p13-plan-phase-13:dev pnpm e2e:real
```

Expected: every command exits 0.

- [ ] **Step 2: Check and tick** the roadmap exit criteria that the dev box proves:
  - one `docker run` → wizard → `/readyz` 200;
  - recreate keeps the data and the login;
  - the expand/contract upgrade and rollback tests;
  - ≤ 900 MB, with the number;
  - Trivy and audit clean;
  - nightly ZAP configured;
  - the import dry run → commit (customers; price sheets already have one);
  - design save p95 < 300 ms on the dev box.

  The rest stay ⏳ for Part B.

- [ ] **Step 3: Run** `ponytail:ponytail-audit` over `infra/image`, `infra/scripts`, `modules/account/{backups,ops-check}` and `modules/crm/import`; fix the Must/Should findings.
- [ ] **Step 4: Commit:** `git add README.md docs && git commit -m "docs: phase 13 exit on the dev box (Task 14)"` and push.

**Deviations (as built):**

- **Caddy and restic are built from source, not copied from their official images.** Trivy found HIGH CVEs in both upstream binaries (Caddy v2.11.9 with Go 1.27.3, x/net 0.60.0, klauspost/compress 1.20.1; restic 0.20.0 with Go 1.27.4, x/net 0.62.0). The Go vulnerability database (vuln.go.dev) names the fixes: Go 1.27.5 (GO-2026-7037, 7038, 7039, 7049, 7051), x/net 0.64.0 (GO-2026-6860, 7051) and klauspost/compress 1.20.2 (GO-2026-6865); all three were released. A `gobin` stage on the digest-pinned `golang:1.27.5-trixie` builds Caddy's own `cmd/caddy` main as a module that requires `caddy/v2@v2.11.9` (as xcaddy does, so `caddy version` prints `v2.11.9 h1:…`) and restic's released `v0.20.0` module source (`restic version`: `restic 0.20.0 compiled with go1.27.5`), each with only those dependency bumps; the go command verifies every module against sum.golang.org. Build tags match the upstream binaries (`nobadger,nomysql,nopgx`; `disable_grpc_modules`, without restic's `selfupdate`). Caddy lists the same 138 modules as the official binary, and validates the Caddyfile. `.trivyignore` now has no entries; the workflows still mount it.
- `infra/compose/e2e-real.yml` keeps `caddy:2.11-alpine`: it is the test-only compose stack, on an internal Docker network with no published port, so the CVEs do not reach anything facing the internet.
- Size **846 MB** (848 before: the rebuilt binaries are 2 MB smaller than the official ones). Build on the dev box: **88 s** with `--no-cache` (Go module and build caches warm), about 50 s with the layer cache; the `gobin` stage alone took 64 s with a cold Go module cache.
- `e2e/designer.spec.ts`'s main-thread latency test runs alone: `playwright.config.ts` gives it two projects, `desktop-timing` (depends on every other project) and `phone-timing` (depends on `desktop-timing`), selected by `grep`, while `desktop` and `phone` leave it out with `grepInvert`. `--list` shows 120 tests before and after, the same set, the timing test once per viewport. If any other project fails, Playwright skips the timing projects (the run is red already). `e2e:docker` passed three times in a row (119 passed, 1 skipped by design each time; no retry).
- The audit found that `og-host.sh upgrade <current tag>` (recreating the container after an env change, as Domain and HTTPS step 2 says) overwrote `previous-tag` with the current tag, so a later `rollback` went nowhere. It now keeps `previous-tag` when the tag is unchanged; `host.test.ts` asserts it (red before the fix).
- `e2e:real` on the compose stack failed in `phase10.spec.ts` ("every report equals the hand-computed answers"): it picked the fixture's customers by the `SYNTHETIC ` name prefix, and `phase11.spec.ts` (which runs before the `reports` project) adds `SYNTHETIC Stock Customer` and `SYNTHETIC Jo`. The spec now picks them by the fixture's customer ids, so a missing or changed fixture row still fails.
- `docs/ops/README.md` gains the owner's go-live checklist (what to gather, then the session steps in order) and README an install section; ADR-012's base-image line names the source builds.
- Measured against the final image (`OG_IMAGE=og-p13-p13-t14-exit:dev`): `test:image` 25 passed in 6 files (425 s), nothing `og-it-*` left afterwards; memory.peak **555 MiB** after the burst (budget 2.5 GiB), idle **407 MiB** (budget 1 GiB). `e2e:real` on the image: 22 passed and 5 skipped (`sweep-reminders` and phase10's three tests need the CLI from the Playwright container; the Stripe test-mode spec is `TODO(real-data)`), then the no-SMTP pass 1 passed; design save p95 **36.6 ms**. On the compose stack: 26 passed and 1 skipped (Stripe), the no-SMTP pass 1 passed, p95 31.2 ms.
- Not proven on the dev box (Part B): the published GHCR image, a real droplet, DNS and Let's Encrypt, IPv6 from a public host, B2, the email provider's port 2525, Uptime Kuma, Stripe test mode, the GitHub `image`, `release` and `nightly` (ZAP) workflows, and the owner's real customer export.

---

# Part B: go-live (owner-gated)

Nothing in Part B runs until the owner has done the checklist items it needs. The agent never types a password, key or token; the owner writes secrets into `/etc/openglazier/env` himself with `read -rsp`.

### Owner checklist and monthly cost

Prices in USD from the official pages cited in Research, checked 2026-12-23 (tax not included).

| #   | Owner action                                                                                                                                                                                                                                                                             | Monthly cost                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1   | **DigitalOcean account** with 2FA and a payment method                                                                                                                                                                                                                                   | —                                                                                          |
| 2   | **Create the droplet:** region `tor1`, Basic Regular, 8 GiB / 4 vCPU / 160 GiB, Ubuntu 24.04 or 26.04 LTS, **tick IPv6**, free monitoring on, add the SSH public keys of the owner and the agent's machine, no root password. Optional DO Backups: off (owner question 6)                | **$48.00** (+ $9.60 if weekly DO Backups)                                                  |
| 3   | **Domain and DNS:** pick the app's name (e.g. `glass.<your domain>`); add an **A** and an **AAAA** record to the droplet, DNS only (no proxy), TTL 300. Registering a new domain costs about $10–20/year                                                                                 | ≈ $1–2 if a new domain; $0 with an existing one                                            |
| 4   | **Make the GHCR package public** once, after the first release is pushed (GitHub → Packages → openglazier → Package settings → Change visibility). GitHub has no API for this                                                                                                            | $0                                                                                         |
| 5   | **Backblaze B2:** account, a private bucket, an application key limited to that bucket (S3-compatible); choose a **restic password** and keep it, with a copy of `/etc/openglazier/env`, in a password manager and on paper. **Without it no backup can be restored.**                   | **$0** under 10 GB; $6.95/TB beyond                                                        |
| 6   | **Transactional email:** a provider that offers SMTP on **port 2525**; verify the sending domain (SPF, DKIM, then DMARC `p=none`); write `SMTP_URL=smtp://<user>:<pass>@<host>:2525` and `MAIL_FROM` into the env file                                                                   | $0 (free tiers) to **$15** (Postmark Basic, 10k/month)                                     |
| 7   | **Stripe:** test keys first (also unblocks the owed Phase 9 test-mode spec, Task 16); live keys and the webhook `https://<domain>/api/webhooks/stripe` (its `whsec_` into the env file) once one real job has passed in test mode                                                        | $0 monthly; per-transaction fees only ([Stripe pricing](https://stripe.com/en-ca/pricing)) |
| 8   | **Uptime Kuma** on the always-on home machine: an HTTP keyword monitor on `https://<domain>/readyz` (`"db":"ok"`), certificate expiry alerting, and two push monitors (backup: 26 h heartbeat; drill: 32 days) whose URLs go into the env file as `BACKUP_PING_URL` and `DRILL_PING_URL` | $0                                                                                         |
| 9   | **Be present for the go-live session** (Task 15, about an hour): type secrets at the prompts, finish the setup wizard through the tunnel, click Stripe test payments, power the droplet off once to see the Kuma alert                                                                   | —                                                                                          |
| 10  | **After go-live:** remove the preview instance's DNS record once Task 15 step 9 says so                                                                                                                                                                                                  | —                                                                                          |

**Expected total: about $48–65 a month** (droplet $48, email $0–15, domain $0–2, B2 $0), plus Stripe's per-payment fees and optional Twilio (Phase 9 owner question 8).

### Task 15: The go-live session (agent + owner, about 1 agent-h)

Run on the droplet over SSH as root. The agent runs commands; the owner types secrets. Each step has its check. Stop at the first failure and fix it on the dev box first.

1. **Bootstrap.** Copy `infra/scripts/bootstrap-vps.sh` from the release tag and run it.
   - Check: `ufw status` shows 22/80/443 (tcp) and 443/udp.
   - Check: `docker info` shows the `local` log driver.
   - Check: `swapon --show` shows 2G.
2. **Secrets.** The owner writes `/etc/openglazier/env` (0600) with `read -rsp`:
   - `SERVER_PUBLIC_IPS=<droplet v4>,<v6>`;
   - `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`;
   - `SMTP_URL`, `MAIL_FROM`;
   - the Stripe **test** keys;
   - `BACKUP_PING_URL`, `DRILL_PING_URL`.

   Check: print the key names and value lengths only.

3. **Test pass on a throwaway volume:** `OG_VOLUME=og-golive-test openglazier-host start <v1.0.0-rc.N>`.
   1. From the dev box, open an SSH tunnel to the droplet (`ssh -N -L 8640:127.0.0.1:80 root@<droplet>`). Run the Playwright container with `--network host` and `E2E_BASE_URL=http://localhost:8640`: phase1's "setup → login" test (`-g`, with `OG_SETUP_TOKEN` from `docker exec openglazier openglazier setup-token`) creates a test owner. Then save the domain in Settings → Domain through the tunnel.
   2. From the dev box, run `smoke.sh https://<domain> <domain>`. Check: 308 over IPv4 **and** IPv6, HSTS, `/readyz` ok over HTTPS.
   3. Through the same tunnel, run the spec E2E #1 Stripe test-mode run (Task 16) and `perf.spec.ts`. Customer links and Stripe webhooks use `https://<domain>`. The p95 then includes the tunnel's round trip, so a pass is conservative.
   4. Settings → Backups → Back up now. Check: a restic snapshot exists (`docker run --rm --env-file /etc/openglazier/env restic/restic:0.20.0 snapshots`).
   5. `openglazier-host drill`. Check: exit 0, and the drill push monitor turns green.
   6. Then stop and remove the test container and volume.
4. **The real instance.** Choose one:
   - **move the preview's data** (below; owner question 4, default yes);
   - or `openglazier-host start v1.0.0` on a fresh volume and run the wizard through the tunnel.
5. **Domain.** Settings → Domain → the go-live name. A moved preview carries its old domain until this is saved; accept "regenerate links" for unsent documents. Check: `smoke.sh https://<domain> <domain>` passes.
6. **Load the real data** through the owner CLIs inside the container (copies under `/data/private`, deleted afterwards, as `docs/ops/README.md` says):
   - `import-customers` (dry run, then `--commit`);
   - `import-price-sheet` (only for sheets the preview did not already have);
   - `load-hardware-profile` (only if newer).
7. **Backups.** Back up now. The next morning, check that Settings → Backups shows the 03:30 run and the backup push monitor is green.
8. **Monitoring.** The owner powers the droplet off from the DO console. Check: Uptime Kuma alerts within its interval. Power it back on. Check: the container comes back healthy by itself (`--restart unless-stopped`).
9. **Retire the preview.** Stop it once step 6's data checks pass; the owner removes its DNS record.
10. **Record the results.** Tick the Part B exit criteria in the roadmap, including the real-job run once it happens (spec §11).

**Moving the preview instance's data into the image** (the preview runs the app under Compose with `postgres:16-alpine`, a storage directory in an app volume, and `APP_ENCRYPTION_KEY` in its `.env`):

```bash
# On the preview's host, in its compose directory (stop the app so nothing writes during the copy):
docker compose stop app
mkdir -m 700 og-move && cd og-move
docker compose exec -T postgres pg_dump -Fc -Z0 -U <db user> <db name> > openglazier.dump
docker run --rm -v <project>_appdata:/d:ro -v "$PWD:/out" debian:trixie-slim cp -a /d/storage /out/files
(umask 077; grep '^APP_ENCRYPTION_KEY=' ../.env | cut -d= -f2 > app-encryption-key)
cd .. && tar -cf og-move.tar og-move && sha256sum og-move.tar
# Copy og-move.tar to the droplet over SSH (never through a chat or a repo), check the sha256, then on the droplet:
mkdir -m 700 /root/og-move && tar -C /root -xf og-move.tar
docker volume create openglazier
docker run --rm -v openglazier:/data -v /root/og-move:/import:ro --entrypoint og-restore ghcr.io/joeglenn/openglazier:1.0.0 --import /import
openglazier-host start 1.0.0   # og-migrate dumps, then applies the migrations the preview lacked
shred -u /root/og-move/app-encryption-key /root/og-move.tar && rm -rf /root/og-move   # and the copies on the preview's host
```

Checks:

- the owner logs in with his existing password and TOTP;
- the real price books, the hardware profile and uploaded files are there;
- `docker exec openglazier openglazier verify-key` passes;
- then retire the SAMPLE books if the real ones replace them (Settings → Catalogue).

### Task 16: Owed from Phase 9: spec E2E #1 in Stripe test mode (needs the owner's test keys, about 0.5 agent-h)

The skipped `TODO(real-data)` test at the end of `apps/web/e2e-real/phase9.spec.ts` becomes real, as Phase 9 Task 17's Deviations describe:

- `e2e-real.sh` passes `STRIPE_TEST_*` as `STRIPE_*`;
- a `stripe/stripe-cli listen` container forwards to the Caddy service and its `whsec_` becomes `STRIPE_WEBHOOK_SECRET`;
- the Payment Element is driven through `frameLocator`.

Run it on the dev box first: `set -a; . ~/og-private/stripe.env; set +a; pnpm e2e:real`. Then run it in Task 15 step 3 against the droplet's test volume, with the droplet's webhook endpoint registered in the Stripe test dashboard instead of the CLI forwarder. This is Phase 9 work, and its 0.5 h is not part of this phase's 9.5 h.

---

## Phase exit

**Dev box (Part A, Task 14):**

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
pnpm --filter @openglazier/api test:pdf && pnpm e2e:real
OG_IMAGE=<built tag> pnpm --filter @openglazier/api test:image && OG_IMAGE=<built tag> pnpm e2e:real
```

Expected: exit 0, `packages/core` and `packages/pricing` coverage ≥ 90%, and CI green on the branch including the `image` job.

**Droplet (Part B, Task 15):**

- the wizard runs and the domain is set;
- `/readyz` returns 200 over HTTPS;
- `curl -I http://<domain>` returns 308 over IPv4 and IPv6;
- the offsite backup succeeds and a drill passes;
- Uptime Kuma alerts on a stopped droplet;
- E2E #1 passes in Stripe test mode;
- the save p95 is < 300 ms;
- the owner's customers and price lists are imported, dry run first.

Then run `ponytail:ponytail-audit` for the phase and push.

## Open questions for the owner (none block Part A)

Each has a safe default that the plan uses until he answers.

1. **The app's address:** which name, e.g. `glass.<your domain>`? Do you already own a domain? Default: decide at go-live; everything until then uses `glass.example.com`.
2. **Offsite backups:** Backblaze B2 (default; free under 10 GB), or another machine of yours over the VPN (restic's REST server)?
3. **Email provider:** do you already have one that offers SMTP on port 2525? Default: Postmark Basic ($15/month) if not; SMTP2GO or Brevo free tiers also work.
4. **The preview instance's data:** move it into the real install (price books, hardware profile, test jobs and customers), or start clean and re-import? Default: move it, then delete the test jobs by hand.
5. **Your current customer list:** can your current system export it as CSV, and with which columns? Default: the column list in `docs/ops/README.md`; skip the import if there is no export.
6. **DigitalOcean's own droplet backups** (+$9.60/month weekly), on top of restic? Default: off.
7. **Where alerts go:** the ops-check email goes to your login email. Default: yes.
8. **Uptime Kuma:** which always-on machine runs it? And do you want the droplet on your tailnet (access without an SSH tunnel before the domain is set, plus a second monitor path)? Default: your home server, no tailnet on the droplet.
9. **Stripe live mode:** test mode for the first weeks, switching to live after one real job passes end to end? Default: yes.
10. **Release naming:** `v1.0.0` at go-live, with `v1.0.0-rc.N` before it? Default: yes.

Already open from earlier phases (repeat in the phase report):

- supplier price sheets;
- shower deductions and hinge ratings;
- Flexijet sample exports;
- crew names, hours and visit lengths;
- OpenRouteService key;
- railing systems;
- the entrance patch-fitting line;
- PO self-check wording;
- custom job statuses;
- Stripe test keys;
- the sending domain;
- deposit and terms.
