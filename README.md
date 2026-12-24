<div align="center">

# OpenGlazier

**Free, self-hosted business software for glass installers.**

Design showers, entrances, mirrors and glass walls in 3D, price them from your supplier sheets,<br>
send quotes the customer accepts online, order the glass, and run the job — on your own server.

[![CI](https://github.com/joeglenn/openglazier/actions/workflows/ci.yml/badge.svg)](https://github.com/joeglenn/openglazier/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white)
![Self-hosted](https://img.shields.io/badge/self--hosted-one%20container-success)

<img src="docs/screenshots/shower-designer.png" alt="Shower designer with live 3D, front and plan drawings, cut list and price" width="900">

</div>

> [!WARNING]
> **Early development — not ready for real jobs yet.** Phases 0–11 of the [roadmap](docs/roadmap.md) are built and tested (the field app is not yet checked on a real phone, and **card payments have never run against Stripe**: no Stripe keys exist yet, so they are tested only against a fake gateway); the single-image deploy (Phase 13) is built and proven on the dev box (install, upgrade, rollback, backups to a local restic repository, restore) but is **not live yet**: it has never run on a server, with a real domain, offsite backups or real email. All hardware ratings, gaps and sample prices in the repo are **SYNTHETIC** placeholders.

---

## Why

- **One owner, one company.** Built for a single glazing business, not a multi-tenant SaaS. No per-seat fees, no lock-in.
- **Exact numbers.** Lengths are integers of 1/8128" (exact at 1/64" _and_ whole millimetres); money is integer cents with CRA-style half-up rounding. Cut sizes always round **down** — never oversize glass.
- **Same answer everywhere.** Every design solves identically in Chrome, Firefox, Safari and on the server, proven by pinned result hashes in CI. A saved design never changes between devices.
- **Yours to run.** One Docker container, one Postgres database to back up. AGPL-3.0.

## Features

Legend: ✅ built and tested · 🚧 planned (see [roadmap](docs/roadmap.md))

### 🪟 Designers (interactive 3D)

|     | Designer                              | What it covers                                                                                                                                                                                                           |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ✅  | **Shower**                            | Inline door, door + panel, 90° returns, neo-angle, bypass and barn sliders, knee-wall with notches, steam with transom. Out-of-plumb walls, door-swing animation, door-weight vs hinge-rating checks.                    |
| ✅  | **Flat glass**                        | Single lites, round tabletops, arch-top mirrors, shelves, sneeze guards, replacement-for-opening. **Wall mode** for glass walls, mirror walls and backsplashes with joints, end gaps and outlet cut-outs. Panel library. |
| ✅  | **Entrance & partition**              | Patch-fitting and pivot doors (floor spring / free pivot), sidelites, transoms, fins, U-channel or clamps, office fronts, sliding partitions. Door-weight vs patch-rating checks.                                        |
| ✅  | **Railing / balustrade / pool fence** | Base shoe, standoff, spigot, post-and-clamp, stairs, gates, with building-code guard checks.                                                                                                                             |

Every designer gives a front elevation and plan drawing, per-panel shop drawings with cut sizes, a cut list, a hardware list, plain-language warnings, a price, and a **DXF** download for the fabricator.

### 📐 DXF import (Flexijet / Prodim)

- ✅ Own DXF reader: lines, arcs, polylines with bulges, circles, blocks, splines (flattened within 1/64").
- ✅ Handles real measuring-device quirks: Flexijet edges whose corners don't meet are closed automatically; Prodim's mirrored "reverse extrusion" output is read correctly.
- ✅ Layer → outline / hole / cut-out mapping with built-in and saved profiles; files without units are held until you choose inches or mm.
- ✅ Hostile or corrupt files are refused with a clear error (fuzz-tested); our own DXF output passes an independent [ezdxf](https://ezdxf.mozman.at/) audit in CI.

### 💲 Catalogue and pricing

- ✅ Suppliers, glass, hardware and versioned price books.
- ✅ Import supplier sheets from **CSV, XLSX and PDF** with editable import profiles: preview, flagged price jumps, accept as a new book version.
- ✅ Each design pins the price books it was made with, so a new price list never silently changes an old quote.
- ✅ Markup, minimum margin, labour rates, GST/PST, missing-price and low-margin warnings.

### 🧾 Customers, quotes and the customer portal

- ✅ Customers with contacts and sites, searchable; leads from a public **enquiry form** (spam trap, rate limit, optional Cloudflare Turnstile).
- ✅ Quotes with options, lines from saved designs or typed in, live totals; **sent quotes are locked** — changes become a new revision.
- ✅ Quote **PDFs** rendered in-app by a sandboxed headless Chromium (no scripts, no network), with a QR code to the online quote.
- ✅ **Customer portal** by private, expiring, revocable link: view, accept with a typed name (time + IP recorded), decline, or ask a question. Cost and margin never reach the customer.

### 🔧 Jobs, ordering and the shop floor

- ✅ Jobs whose status updates itself (measured → ordered → awaiting delivery → awaiting install …), plus your own custom statuses.
- ✅ Append-only **job diary** with notes, files and photos (GPS stripped), and full-text search.
- ✅ Tasks with dependencies and due dates; **work orders** with an installation report and hardware picking list PDF.
- ✅ **Purchase orders** from designs: a mandatory self-check, server re-check of every design before sending, partial and full receiving, reworks with a replacement PO, PO PDF + DXF.
- ✅ Job costing (quoted vs ordered vs actual) and a customisable **dashboard**.

### Scheduling

- ✅ Day, week and month calendar of work-order visits with crew lanes; drag to book or move (keyboard and touch through a dialog), blocked time, double-booking and travel-time warnings (OpenRouteService, or a straight-line estimate without a key).
- ✅ Customers confirm or ask for another time from a private **appointment link**; a reminder is queued for the day before and dropped if the visit moves (emailed, or texted with Twilio).
- ✅ A private **iCal feed** for your phone's calendar, revocable by regenerating it, and a daily **run sheet** PDF.

### 📱 Field app (phones, offline)

- ✅ An installable app for the owner's and the crew's phones: today's visits, directions, access notes, the glass and hardware picking lists, and drawings (SVG, no 3D needed).
- ✅ Task outcomes (a partial or unsuccessful one needs a note), tagged photos shrunk on the phone with EXIF and GPS removed, notes, site measures that update the designs, clock in/out, the customer's name and signature, and Done.
- ✅ **Works with no signal:** changes queue on the phone, survive a reload, and sync **exactly once** when it reconnects (idempotency keys; background sync on Android).
- ✅ Crew phones pair by a single-use link and see only their own visits, with no prices; the owner can revoke a phone at any time. Labour time shows in job costing.

### 💵 Invoicing, payments and messages

- ✅ Deposit, progress and final invoices from the accepted quote, each with its own GST, so they add up to the quote to the cent; **issued invoices are locked** (database trigger) and corrections are credit notes. Invoice, credit-note and receipt PDFs.
- ✅ Manual payments (cash, cheque, e-transfer) with receipts emailed automatically, refunds, receivables **aging**, credit-limit warnings, and job statuses that follow (invoiced → paid / overdue).
- ✅ A private **invoice link** for the customer with the job's before/after photos.
- 🚧 **Card payments through Stripe** (optional Canadian-rules credit-card surcharge, off by default) are built but **untested against Stripe**: there are no Stripe keys yet, so only a fake gateway and locally signed webhooks have exercised them. Without keys the invoice page says online card payment isn't available.
- ✅ Real email through any SMTP provider (tested against a local SMTP catcher): quotes, invoices, receipts, reminders and appointments, each logged on the job; failures are pinned in the diary, and with no SMTP set up nothing is sent and the app says so. Optional Twilio SMS and "On my way" texts (tested against a fake; never sent through Twilio).
- ✅ Quote follow-ups and payment reminders from one sweep that sends each reminder **once**, even after a database restore; customers can opt out.

### 📊 Reports and CSV export

- ✅ Job profit, quoted vs actual (glass, hardware, labour, other), by job, job type, customer and lead source, for any period by accepted, installed, invoiced or paid date.
- ✅ Quote win/loss, turnaround, a revenue forecast and month-by-month seasonality; a 13-week cash-flow forecast; customer lifetime value and payment habits; supplier on-time rate, lead times and reworks; booked vs logged visit time and reschedules.
- ✅ Every report and list exports to CSV that opens safely in a spreadsheet (text that looks like a formula is defused).

### 📒 Accountant export and stock

- ✅ **Accountant export** for any period: GST/HST collected by code with _suggested_ return lines (the accountant confirms them), invoices, credit notes, payments and refunds, and receivables aging, as five CSV files and a PDF. Four totals are checked against the ledger on every export; if one fails, the page and the PDF say **DOES NOT TIE**.
- ✅ **Hardware stock:** receiving a purchase order adds to the catalogue count once (a repeated receive adds nothing), "Use from stock" on a job takes items off with a diary line, and a **Low stock** dashboard card lists items at or below their reorder point.

### ✅ Install and operations

- ✅ **One Docker image** with Postgres, the app and Caddy inside, and all data in one `/data` volume: secrets generated on first boot, the setup wizard reachable only from a private address until a domain is set, then automatic HTTPS.
- ✅ Upgrades take a verified database dump before migrating; a rollback past a destructive migration is refused until that dump is restored, and the host script does it for you.
- ✅ Nightly backups with restic (the encryption key travels with the data), "Back up now" in Settings, a monthly restore drill, and an email when backups go stale or the disk fills.
- ✅ Customer import from CSV with a dry-run report first.

### 🚧 Still to come

Go-live on a real server: the owner's droplet, domain, offsite backup bucket, email provider, Stripe keys and uptime monitor ([go-live checklist](docs/ops/README.md#go-live-checklist-owner)).

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/entrance-designer.png" alt="Entrance designer"><br><sub><b>Entrance designer</b> — door, sidelites and transom with patch fittings</sub></td>
<td width="50%"><img src="docs/screenshots/flat-glass-backsplash.png" alt="Flat-glass wall mode"><br><sub><b>Flat glass, wall mode</b> — a 96" backsplash split into panels around outlets</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/quote-editor.png" alt="Quote editor"><br><sub><b>Quote editor</b> — live totals, owner-only cost and margin</sub></td>
<td><img src="docs/screenshots/purchase-order.png" alt="Purchase order"><br><sub><b>Purchase order</b> — self-check before sending</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/dashboard.png" alt="Dashboard"><br><sub><b>Dashboard</b> — what needs doing today</sub></td>
<td align="center"><img src="docs/screenshots/customer-portal-phone.png" alt="Customer portal on a phone" width="260"><br><sub><b>Customer portal</b> — accept a quote from a phone</sub></td>
</tr>
</table>

<sub>Screenshots show SYNTHETIC demo data.</sub>

## Architecture

```
apps/web      React SPA + PWA (Vite, TanStack Router/Query, Mantine, three.js lazy-loaded)
apps/api      Fastify + zod · pg-boss jobs · Piscina CPU pool · headless Chromium PDF pool
packages/
  core        units, geometry, design engine, design modules (pure, runs in browser and server)
  pricing     price books, design pricing, quote totals, PO lines
  render      SVG drawings, DXF writer + reader, 3D scene
  documents   quote / PO / work-order HTML for PDF
  contracts   zod schemas = the API contract (docs in docs/contracts/)
```

- **Modular monolith**, one process, one container ([ADR-001](docs/adr/001-modular-monolith.md), [ADR-012](docs/adr/012-single-container.md)).
- **PostgreSQL 16 is the only system of record** — data, background jobs and sessions ([ADR-005](docs/adr/005-queue-in-postgres.md)). Files on the filesystem ([ADR-010](docs/adr/010-object-storage.md)).
- **Heavy work off the request thread:** design solving, DXF parsing and price-sheet reading run in a worker-thread pool with timeouts.
- **Security basics:** argon2id passwords, TOTP, lockout, Postgres sessions, hashed portal tokens, sandboxed file serving, rate limits on public routes.

## Quality

- TypeScript strict everywhere, `typescript-eslint` strictTypeChecked, layering enforced by dependency-cruiser.
- **~2,250 unit and integration tests** (real Postgres via Testcontainers), ≥90 % coverage on core and pricing, property/fuzz tests on geometry and the DXF reader.
- **Browser e2e** against a mock API and a **real-stack e2e** (Postgres + api + Caddy + Chromium + a local SMTP catcher) — both in CI on every push.
- Pinned golden hashes for every design template, checked in Chromium, Firefox and WebKit.
- **Image tests** boot the real Docker image (first boot, recreate, two containers on one volume, upgrade and rollback, restore, HTTPS, memory under load), and Trivy scans it for fixable HIGH and CRITICAL CVEs with nothing ignored.

## Quick start (dev box)

Requirements: Node 22, pnpm (version pinned in `package.json`) and Docker with Compose v2. No root needed.

```sh
pnpm install
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck   # the gate
pnpm -w build
```

Run the dev stack:

```sh
pnpm dev        # dev Postgres, migrations, the api on 127.0.0.1:3000, the SPA on :8640; prints the setup token
pnpm dev:down   # stops Postgres and deletes the dev database and .dev-data/
```

- The first run writes `infra/compose/.env` with fresh secrets (from `.env.example`). Change `POSTGRES_PORT` there, or set `WEB_PORT`, if a port is taken.
- Each checkout gets its own compose project (`og-dev-<folder>`), so worktrees don't share a database.
- Plain HTTP is accepted only from private and tailnet addresses. Every api restart issues a new setup token and logs it.

End-to-end tests (Docker only, no browser libraries needed on the host):

```sh
pnpm --filter @openglazier/web e2e:docker   # the UI against the MSW mock
pnpm e2e:real                               # real api + Postgres + Chromium behind real Caddy, torn down after
pnpm --filter @openglazier/api test:pdf     # real-Chromium PDF tests
docker build -f infra/image/Dockerfile -t og:dev . && OG_IMAGE=og:dev pnpm --filter @openglazier/api test:image
```

Production is one container. On a server, `infra/scripts/bootstrap-vps.sh` prepares the host and `openglazier-host start <version>` runs it; [`docs/ops/README.md`](docs/ops/README.md) has the install, [the env file reference](docs/ops/README.md#the-env-file), upgrades, rollback, backups and restore. To try the image locally once a release is published:

```sh
docker run -d --name openglazier -p 127.0.0.1:8640:80 -v openglazier:/data ghcr.io/joeglenn/openglazier:<version>
docker logs openglazier 2>&1 | grep 'Setup token'   # then open http://localhost:8640
```

## Documents

- [`docs/spec.md`](docs/spec.md) — product spec: feature inventory, architecture, data model, threading, errors, security, testing, operations.
- [`docs/roadmap.md`](docs/roadmap.md) — phases, scope, exit criteria and estimates.
- [`docs/plans/`](docs/plans/) — one implementation plan per phase, written just in time, each with a _Deviations_ section recording what was actually built.
- [`docs/contracts/`](docs/contracts/) — versioned API contracts shared by api and web.
- [`docs/adr/`](docs/adr/) — decisions that are expensive to reverse.
- [`docs/ops/`](docs/ops/README.md) — operations: the go-live checklist, install, the env file, upgrade and rollback, backups, restore, importing customers and price sheets.

<details>
<summary><b>Design decisions in brief</b></summary>

- **TypeScript everywhere** — one language for api, web and packages, so the design engine runs the same in the browser and on the server. Zod schemas in `packages/contracts` are the single source of truth for DTOs.
- **Integer units** ([ADR-004](docs/adr/004-integer-units.md)) — 8128 ticks per inch, 320 per mm; CAD cents only.
- **Fastify over Nest** ([ADR-011](docs/adr/011-fastify-over-nest.md)); **PWA over native** ([ADR-006](docs/adr/006-pwa-over-native.md)); **single user, domain set after install** ([ADR-009](docs/adr/009-single-user-post-install-domain.md)).
- **AGPL-3.0-only** — anyone may run, modify and host it; anyone offering it over a network must share their changes.
- **Clean room** — built from a functional feature inventory written in our own words. No commercial product's code, UI assets, text, screenshots, logos or name. Vendor data is keyed in or imported from files the owner is licensed to use, never scraped. Fixtures are SYNTHETIC.

ADR numbers 002, 003, 007 and 008 were folded into this list, so the numbering has gaps.

</details>

## Licence

[GNU Affero General Public License v3.0](LICENSE).
