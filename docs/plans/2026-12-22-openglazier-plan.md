# OpenGlazier — Self-Hosted Glass Business Platform: Implementation Plan

> **For Hermes:** Use the subagent-driven-development skill to implement this plan phase by phase, one task per subagent, with spec review then code-quality review. Merge to `main` yourself once tests pass (single-owner project).

**Goal:** A free, open-source (AGPL-3.0), single-company, self-hosted replacement for *Smart Glazier Business (for Installers)*: glass design modules with 3D, pricing, quoting, online acceptance and payment, ordering, scheduling, field app, job diary, invoicing, accounting sync, and reporting. It runs on a new VPS, for the owner's own glazing business only.

**Architecture:** A TypeScript monorepo (pnpm + Turborepo) organised as a **modular monolith** with hexagonal (ports and adapters) boundaries for each bounded context. One **pure, deterministic geometry and design engine** package runs in a browser Web Worker for live design and in a Node `worker_threads` pool for authoritative server-side solving, PDF output and DXF output. Side effects (email, SMS, PDF, sync, webhooks) go through a **transactional outbox** to **BullMQ** queues processed by separate worker containers.

**Tech stack:**
- **Backend:** Node 22 LTS, NestJS 11, Prisma 6 + PostgreSQL 16, Valkey 8 (Redis-compatible) + BullMQ, Piscina (worker threads), Zod (shared schemas), pino logs.
- **Frontend:** React 19, Vite, TanStack Router and Query, Mantine UI, react-three-fiber / three.js, Comlink Web Workers, PWA via Workbox.
- **Documents:** Gotenberg (headless Chromium in a container) for HTML→PDF, plus our own DXF writer.
- **Infra:** Docker Compose on Ubuntu 24.04, Caddy (auto-TLS), filesystem object storage with an optional S3/Spaces adapter (ADR-010), OSRM (routing on an Alberta OSM extract), restic for backups, Uptime Kuma.

**Provenance:** Crawled 2026-12-22. `sitemap-0.xml` lists **260 URLs** and all 260 were fetched. About 95 installer-relevant pages were deep-read: product, Business feature sub-pages, the pricing comparison table, features, integrations, every designer page, the field app, the web configurator, FAQs, security, video tips and the Starter/Essentials pages. The fabricator and Connect pages and 75 marketing blog posts were scanned and excluded unless they described a feature. The raw crawl is kept at `~/.hermes/cache/scratch/sg/` as `pages.json` and `clean.json`.

**Decisions locked (the owner, 2026-12-22):**
- **Single-user app:** one owner account. There are no roles, permission matrix or staff management. "Field mode" is the same account on a phone or tablet. The customer portal (quote/invoice links) is still public, because customers aren't users.
- **Domain and company name are set after installation.** A first-run wizard and a Settings page handle this, with no rebuild or redeploy (§2.9).
- **Showers first.** It is the first designer module, built straight after the geometry core.
- **QuickBooks Online** is the accounting integration.
- **Imperial (fractional inches) by default**, with a per-install metric toggle.
- **Name: OpenGlazier.** Licence: AGPL-3.0.
- **Build and test on the dev box** (Dell OptiPlex 7000, i7-12700, 20 threads, 30 GB RAM, Ubuntu 26.04, LAN 192.0.2.10 / tailnet `devbox.example.com`) until it is production-ready. The VPS comes last (Phase 13).
- **Supplier price sheets are pending.** the owner will supply them later. Until then the plan ships a generic seed catalogue and a CSV importer. Pricing golden tests use hand-calculated synthetic books, and real-sheet fixtures are added when the sheets arrive (marked ⏳ below).

**Single-user overrides to §1.** These take precedence over the rows below:
- A1 becomes one owner account: password + optional TOTP. No roles or permission guard.
- A2 (field vs office users), Q14 (quote permissions), F9 field redaction, and the redaction tests are **X** (single user).
- S2: "lead/back-up installers" is X. Resources are *me* plus optional vehicles/stations. S3 shrinks to my own blocked time and leave.
- J5: the staff-workload widget and filter-by-staff are X. J6 tasks have no assignee (they are mine).
- O2: PO "review by senior staff" is replaced by a **self-check gate**. Before a PO is sent, a "confirm drawings and approximate measures" checklist must be ticked. This is kept as a guard against ordering bad glass.
- P3 (staff productivity reports) is X. Its job-time vs quoted-time parts move into P1.
- The rest of §1 stands.

**Legal stance:** This is a clean-room functional replica. Do not copy Smart Glazier's code, UI assets, text, screenshots, logos or the "Smart Glazier" name. Hardware catalogue data from manufacturer and other vendors is keyed in or imported from files the owner is licensed to use. It is not scraped.

---

## 0. Scope decisions ("just for me")

the owner runs one installation business. All SaaS machinery is removed:

| Removed | Why |
|---|---|
| Subscription billing, plans, seat licensing, trials, info packs, demo booking | Single owner, nothing to sell |
| Multi-tenant signup and org isolation | One company. Every table is single-tenant, so we skip the `tenant_id` tax |
| Marketing site, blog, testimonials, tradeshow pages | Not product features |
| Starter / Essentials tiers | We build the Business superset. Tiers are commercial packaging |
| Smart Glazier **Connect** (fabricator e-commerce portal) | Fabricator product, not installer |
| Multi-branch support | YAGNI for one shop. Leave a `location` value object on jobs so it can be added later |

**Kept:** one owner account, used both on desktop and in phone/tablet field mode, plus a public customer portal reached through tokenised links. Multi-user support is deliberately not built. If a crew is ever added, the `actor_id` columns and the audit log make that an additive change, not a rewrite.

---

## 1. Feature inventory (backbone of the plan)

Disposition codes:
- **B** = build
- **R** = build a self-hosted or open replacement for a proprietary integration
- **D** = deferred (phase given, with reason)
- **X** = out of scope (reason given)

Every row is sourced from a crawled page.

### 1.1 Glass design modules (`/en/essentials/design`, `/glass`, `/shower`, `/glass-entrance`, `/shopfront`, `/glass-railing`, `/railing`, `/balustrade`, `/pool-fence`, `/mirrorwall`, `/backsplash`, `/glass-designer-systems`, `/smart-design`, `/faqs`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| D1 | **Custom Flat Glass designer**: rectangles, custom shapes/polygons, arcs, IGUs (insulated glass units), laminated, muntin/IG grids, mirrors, tabletops, shelves, sneeze guards, replacement glass | B | 3 |
| D2 | Drag-and-drop **cutout library** (hinge, patch, power socket, pet door…), user-extensible; template diagrams for unusual cutouts | B | 3 |
| D3 | **Panel library**: saved panels with edgework, holes, cutouts | B | 3 |
| D4 | One-click **edgework** per edge (flat polish, pencil, bevel, seamed, mitre) | B | 3 |
| D5 | Holes, notches, outages, corner clips, nibs, with precise placement and movable dimension lines | B | 3 |
| D6 | **Shower designer**: frameless, semi-frameless and sliding; doors, fixed panels, returns, sliders, knee walls, triple-notched panels, transoms, angled panels, nibs | B | 4 |
| D7 | **Entrance & Partition designer** (also covers frameless storefront): doors, fixed panels, sidelights, transoms, sliding systems, patch fittings | B | 6 |
| D8 | **Glass Wall designer** (mirror walls and backsplashes): divide a wall into panels, add outlet/fixture cutouts, clearance deductions, check that measurements add up | B | 5 |
| D9 | **Railing designer** (balustrade, pool fence, handrail): runs and corners, posts/standoffs/base shoe/spigots, glass sizing, a hardware cut list with mitre info referenced back to the plan, and a plan-view install printout | B | 7 |
| D10 | Framed storefront designer with extrusions | D (P9) | Commercial framed systems are niche for an installer. Covered by "item categories" until needed |
| D11 | **Deduction and gap rules** set by the user (door width, gap under door, wall gaps, hinge gaps, notch radius) | B | 2 |
| D12 | **Hardware placement rules**: default types, positions, bracket/clamp count by panel size; hardware **styles** applied in one click | B | 2/4 |
| D13 | **Templates**: preset plus user-saved designs | B | 3 |
| D14 | **Built-in error checks**: hole-to-edge distance, minimum notch radius, measurements that don't add up, missing measures, hardware compatibility, door weight versus hinge capacity | B | 2 |
| D15 | Out-of-square / out-of-plumb walls: bow tolerance, straight-cut where the extrusion tolerates it, **top-line levelling** | B | 4 |
| D16 | Measurements flagged **accurate vs approximate** | B | 2 |
| D17 | **Interactive 3D** (rotate, zoom, animate doors), full-colour or outline render | B | 3+ |
| D18 | Accuracy to 1/16" for panels and 1/32" for some cutouts, imperial and metric | B | 1 |
| D19 | **Measurement-photo overlay** in the designer | B | 8 |
| D20 | **Item categories without a designer** (framed showers, windows/doors, cabinet glass, security screens…) using example images and predefined details | B | 5 |

### 1.2 Pricing and quoting (`/business/quoting`, `/software-features`, pricing table, `/flat-glass-software`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| Q1 | Automatic **glass pricing** from supplier price books (per sq ft with minimum billable area; processing costs for edgework per lineal ft, holes, notches, cutouts and tempering) | B | 2 |
| Q2 | Automatic **hardware pricing** from supplier costs | B | 2 |
| Q3 | Markup strategies: **cost-plus**, **fixed price**, target margin; labour, install fees, shipping, line items | B | 2 |
| Q4 | **Live cost / price / margin** shown while designing, with a **minimum-margin warning** | B | 2 |
| Q5 | **Vendor comparison**: price the same design against every supplier | B | 2 |
| Q6 | **Bulk % price-book updates** | B | 2 |
| Q6b | **Per-supplier price-sheet import profiles** (the owner, 2026-12-22). Each supplier gets its own declarative import rule covering columns, units, transforms, row filters, kind rules and a SKU key. The import shows a preview diff (added/changed/removed, % change) before committing a new price-book version. Sources: CSV, XLSX, and PDF tables | B | 2 / ⏳ profiles per supplier when sheets arrive |
| Q7 | Customer-specific pricing and price levels | B | 5 |
| Q8 | **Branded quotes** (logo, cover notes, terms); itemised or summary display; control over showing dimensions, breakdown and terms | B | 5 |
| Q9 | **Multiple options** per quote and **revisions** with full history; duplicate and adjust | B | 5 |
| Q10 | Print-ready **PDF** plus an **interactive online quote** link, **QR code**, email, copy link for SMS/WhatsApp | B | 5 |
| Q11 | Quote statuses: Draft, Sent, **Viewed**, Accepted/Won, Lost, Cancelled, Expired/Aged; sub-statuses Overdue-for-sending and Follow-up-due | B | 5 |
| Q12 | **Online acceptance** with typed name or signature scribble, capturing name, date/time, IP and user agent, plus notes; logged to the diary; email notification | B | 5 |
| Q13 | **Automated follow-up rules** on open quotes | B | 9 |
| Q14 | Permissions to create, send, override price, apply discount and finalise | B | 1/5 |
| Q15 | Quoting from the field on a tablet or phone | B | 8 |
| Q16 | Win/loss, turnaround, and quoted-vs-actual reporting | B | 10 |

### 1.3 Jobs, statuses, tasks and dashboard (`/business/job-statuses`, blog "Smart-Toolbox")

| # | Feature | Disp. | Phase |
|---|---|---|---|
| J1 | Job = customer + site + **multiple job items** under one quote/visit; project owner, contacts | B | 5 |
| J2 | **Automatic statuses** derived from documents: Measured, Ordered, Awaiting Delivery, Awaiting Install, Awaiting Invoice, Invoice Overdue | B | 6 |
| J3 | **Custom statuses** mixed with the automatic ones | B | 6 |
| J4 | **Document statuses** for Quote, Work Order, PO and Invoice | B | 5/6 |
| J5 | **Dashboard with customisable widgets** per user (late vendors, install-ready, ready to invoice, staff workload, filter by staff) | B | 6 |
| J6 | Tasks: create, assign, track, with dependencies and reminders | B | 6 |
| J7 | Work orders, variations, ad-hoc jobs | B | 6 |
| J8 | Enquiry/lead capture (walk-in, phone, email, web configurator) | B | 5 |

### 1.4 Scheduling (`/business/scheduling`, `/software-features`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| S1 | **Drag-and-drop calendar**: day/week, timeline per resource, detailed and total-time views, gaps/overlaps | B | 7 |
| S2 | Resources: **staff, vehicles, workshop stations**; **lead and back-up installers** | B | 7 |
| S3 | Staff availability, leave, workload balancing | B | 7 |
| S4 | **Visit highlighting** (critical tasks / products) | B | 7 |
| S5 | **Map view, routes, travel-time estimates**, colour-coded days, directions in the field | R (OSRM + OSM) | 7 |
| S6 | Estimated visit durations; arrival windows | B | 7 |
| S7 | **Customer confirmations / change notifications** by email and SMS | B | 9 |
| S8 | **Material readiness** (don't schedule before glass is received) | B | 7 |
| S9 | Calendar sync (Google / O365) | R: ICS feed first (P7); Google two-way (D, P12) | 7/12 |
| S10 | Scheduling reports: quoted vs actual time, reschedule frequency | B | 10 |

### 1.5 Field app (`/glazier-app`, `/field-management-software`, `/shower-measure-app`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| F1 | Field user's **assigned visits**: addresses, team, durations, linked quote/WO | B (PWA) | 8 |
| F2 | **Task-level visit control**: complete / partial / **unsuccessful with required notes** | B | 8 |
| F3 | **Clock in/out** against visits and tasks; time logs | B | 8 |
| F4 | Optional location stamp on clock-in; **geofenced auto clock-in** | B (stamp) / D (geofence needs native background location, P12) | 8 |
| F5 | Photos: **tags** Before / After / Measurements / Show Customer; notes; files | B | 8 |
| F6 | Record measurements (accurate/approximate); create and update designs on site; tap panels and junctions to edit | B | 8 |
| F7 | Create quotes, work orders, customers on site; take **payment and signature** in the work order | B | 8 |
| F8 | **"On my way" SMS** in one click | B | 9 |
| F9 | View installation sheets, picking lists, documents, invoice status (read-only, no financials unless permitted) | B | 8 |
| F10 | **Offline backup**: printable run sheets and work orders | B | 7 |
| F11 | Offline-tolerant mutations (better than the original, which is online-only) | B (queue) | 8 |
| F12 | Native iOS/Android apps | X: an installable PWA covers it. Use Capacitor later only if geofencing is needed |
| F13 | Standalone "Shower Measure" free app and Smart-EDI device linking to manufacturer Showers Online | X: proprietary manufacturer ecosystem |

### 1.6 Job diary and documents (`/business/job-diary`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| G1 | Append-only **diary timeline**: notes, photos, documents, messages, system events | B | 5 |
| G2 | **Pinned notes** stay visible until actioned | B | 5 |
| G3 | **Search and filters** by type across all jobs (Postgres FTS) | B | 5 |
| G4 | Full audit history: who and when | B | 1/5 |
| G5 | Quote-acceptance record in the diary | B | 5 |
| G6 | SMS and email conversations saved to the diary | B | 9 |
| G7 | **AI-assisted message drafts** | R: an OpenAI-compatible endpoint (any OpenAI-compatible endpoint), optional | 9 |
| G8 | Google Drive / Dropbox / OneDrive sync | D (P12): MinIO is the source of truth; optional rclone mirror job |

### 1.7 Ordering and procurement (`/business/ordering`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| O1 | Generate **POs from approved jobs** without re-entering data | B | 6 |
| O2 | **Draft PO → assign for review/approval → send** | B | 6 |
| O3 | Order sheets, cut lists, **glass diagrams as PDF and DXF** | B | 6 |
| O4 | Hardware **picking lists** and **installation reports** (glass list, hardware list, drawings, top-down view) | B | 6 |
| O5 | Track sent / acknowledged / received / outstanding; **expected dates; overdue alerts** | B | 6 |
| O6 | Adjust **actual costs** for job costing | B | 6 |
| O7 | **Reworks**: reorder with the plan attached; fault = supplier vs internal (user); rework reporting | B | 6 |
| O8 | Supplier performance tracking | B | 10 |
| O9 | DXF export options: finished size vs block size, with or without cutouts | B | 3 |
| O10 | Native exports to A+W, Lisec, Optima, Glasstrax, FeneVision, Jotika | R: generic DXF + configurable CSV export (Optima/Opty-way take CSV). Native APIs are proprietary → X |
| O11 | DXF **importer** (also the path for Flexijet / Prodim measurements, which export DXF) | B | 11 |
| O12 | Import from manufacturer Showers Online, GDS WinBidPro, LogiKal | X: proprietary formats/accounts |
| O13 | Send orders electronically to "connected suppliers" | X: needs Connect on the supplier side. Email PO PDF+DXF instead |

### 1.8 Invoicing, payments, accounting (`/business/invoicing-and-accounting`, `/en/cyncly-payments`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| I1 | **Quote → invoice in one click**; deposits, staged/progress, final; credit notes; receipts | B | 9 |
| I2 | Branded **templates** (itemised/summary; show labour/hardware/glass or totals) | B | 9 |
| I3 | **Invoice Viewer** online, with customer-tagged Before/After photos | B | 9 |
| I4 | **Online payments**: card + saved card, deposits, pay-now/pay-later, optional **surcharge** | R: Stripe (Cyncly Payments isn't available to us) | 9 |
| I5 | Payments auto-matched to job; automatic receipts | B | 9 |
| I6 | Invoice status dashboard; **aging 30/60/90**; credit limits; account terms | B | 9 |
| I7 | **Automated payment reminders** (email/SMS) | B | 9 |
| I8 | **QuickBooks Online** sync (customers, invoices, payments, credits) | R | 11 |
| I9 | Xero adapter | D (P12): same port, second adapter only if the owner uses Xero |
| I10 | MYOB, SAP, Sage, Navision | X: AU/enterprise |
| I11 | Taxes: GST 5% (AB) default, configurable tax codes | B | 2 |
| I12 | Point of sale on site (card present) | D (P12): Stripe Terminal if wanted. Payment links on a phone cover it |

### 1.9 Reporting (`/business/reporting`)

| # | Feature | Disp. | Phase |
|---|---|---|---|
| P1 | P&L by job / product / rep; margin analysis estimated vs actual (labour, glass, hardware) | B | 10 |
| P2 | Customer reports: lifetime value, payment behaviour, repeat vs one-off | B | 10 |
| P3 | Staff productivity: completion, deadlines met, installer comparison | B | 10 |
| P4 | Sales pipeline: conversion by job type/rep, revenue forecast, seasonality | B | 10 |
| P5 | **Cash-flow forecast** from invoices, deposits, expected payments | B | 10 |
| P6 | Vendor reports, reworks, order history | B | 10 |
| P7 | **Custom report builder** (whitelisted datasets, fields, filters, grouping), saved and re-runnable; CSV export | B | 10 |
| P8 | Status-date widgets | B | 6/10 |

### 1.10 Platform

| # | Feature | Disp. | Phase |
|---|---|---|---|
| A1 | Users, roles, **fine-grained permissions** (view pricing, costs/margins, financials; override price; discount; approve PO; send quote; invoice) | B | 1 |
| A2 | Free field users vs office users | B | 1 |
| A3 | **Workflow automation** (trigger → conditions → actions, delays) | B | 9 |
| A4 | Communication templates (email/SMS) with variables | B | 9 |
| A5 | Email send (SMTP) + **Gmail/M365 inbound to diary** | B send (P9) / D inbound (P12) |
| A6 | **SMS via Twilio**, two-way, logged to diary | B | 9 |
| A7 | **Web Configurator** embeddable on the owner's website: showers, railings, mirrors, custom glass, backsplashes, tabletops, shelving, entrances; branding; price-or-enquiry mode; leads into CRM | B | 11 |
| A8 | **Stock management**: on-hand, reorder points, vendor pricing for reorders | B | 11 |
| A9 | Keyboard shortcuts | B | 5+ |
| A10 | Built-in help (F1) | B (markdown docs in-app, P12) |
| A11 | Security: TLS, least privilege, activity logging, encrypted offsite backups, strong passwords | B | 1/13 |
| A12 | Daily backups, DR restore | B | 13 |

---

## 2. Architecture

### 2.1 Repository layout

```
openglazier/
├── apps/
│   ├── api/                 # NestJS HTTP API (REST + OpenAPI), auth, webhooks
│   ├── worker/              # BullMQ consumers (pdf, dxf, notify, sync, media, reports, automation)
│   ├── web/                 # React SPA + PWA (office + field + public portal routes)
│   └── configurator/        # Embeddable web-configurator bundle (iframe + loader script)
├── packages/
│   ├── units/               # Length (integer nm), Money (integer cents), Fraction formatting
│   ├── geometry/            # Vec2, Polygon, Shape, boolean ops, offsets, features → pure
│   ├── design-engine/       # Module SPI, rules (deductions, placement, validation), solver
│   ├── design-modules/      # flat-glass, shower, glass-wall, entrance, railing (plugins)
│   ├── pricing/             # Price books, strategies, tax, costing result
│   ├── scene3d/             # DesignResult → three.js scene graph (shared web/configurator)
│   ├── drawings/            # DesignResult → SVG shop drawings with dimensions
│   ├── dxf/                 # DXF R12/R2000 writer + reader (import)
│   ├── contracts/           # Zod DTO schemas shared by api/web (single source of truth)
│   ├── documents/           # HTML templates (quote, WO, PO, invoice, install report, run sheet)
│   └── tsconfig/ eslint-config/
├── infra/
│   ├── compose/             # docker-compose.yml, .env.example
│   ├── caddy/Caddyfile
│   ├── osrm/                # prep script for Alberta extract
│   └── scripts/             # backup.sh, restore.sh, deploy.sh, smoke.sh
└── docs/adr/                # Architecture Decision Records (one per major choice)
```

**Dependency rules** are enforced by `dependency-cruiser` in CI, so the code can't grow into spaghetti:
- `packages/*` never import from `apps/*`.
- `geometry` → `units` only. `design-engine` → `geometry`, `units`. `design-modules` → `design-engine`. `pricing` → `units`, `contracts`.
- Inside `apps/api/src/modules/<context>/`: `domain/` imports nothing framework-specific. `application/` imports `domain/` and port interfaces. `infrastructure/` implements ports (Prisma, BullMQ, Stripe…). `interface/` holds controllers and DTO mapping.
- Contexts talk to each other **only** through application services (exported facade) or domain events, never through another context's repositories or tables.

### 2.2 Bounded contexts (`apps/api/src/modules/`)

| Context | Aggregates | Notes |
|---|---|---|
| `identity` | User, Role, Session, ApiToken | argon2id passwords, TOTP MFA for owner, permission set |
| `settings` | CompanyProfile, Branding, TaxCode, NumberingSequence, UnitPreference | Singleton company |
| `crm` | Customer, Contact, Site, Lead | credit limit, terms, price level |
| `catalog` | Supplier, GlassType, GlassProduct, HardwareItem, HardwareStyle, CutoutDef, PriceBook | versioned price books |
| `design` | Design (module id + input + solved snapshot), Template, PanelLibraryItem | snapshot = immutable solved result per revision |
| `sales` | Quote (→ QuoteRevision → QuoteOption → LineItem), Acceptance | state machine |
| `jobs` | Job, JobItem, Task, CustomStatus | derived statuses via projections |
| `scheduling` | Resource, Visit, Assignment, Availability, Leave | |
| `field` | VisitTask outcome, TimeLog, MeasurementCapture | |
| `diary` | DiaryEntry (append-only), Attachment, Pin | FTS index |
| `procurement` | PurchaseOrder, Receipt, Rework, StockItem, StockMovement | |
| `billing` | Invoice, Payment, CreditNote, PaymentLink | state machine |
| `comms` | MessageTemplate, OutboundMessage, InboundMessage | email/SMS |
| `automation` | Rule (trigger, conditions[], actions[]), RuleRun | |
| `reporting` | ReportDefinition, Widget, Dashboard | read models / SQL views |
| `integrations` | Connection (OAuth tokens, encrypted), SyncMapping, WebhookEvent | adapters behind ports |
| `portal` | PortalToken | public quote/invoice access |

### 2.3 Design patterns (where and why)

| Pattern | Where | Why |
|---|---|---|
| **Hexagonal / Ports & Adapters** | Every integration: `PaymentGateway`, `SmsGateway`, `MailTransport`, `AccountingSync`, `RoutingService`, `ObjectStorage`, `PdfRenderer`, `LlmDrafter` | Swap Stripe/Twilio/QBO without touching domain; in-memory fakes for tests |
| **Repository + Unit of Work** | `*Repository` interfaces in domain; Prisma implementations; `UnitOfWork.run(tx => …)` | Domain free of ORM; atomic multi-aggregate writes + outbox insert in one tx |
| **Explicit State Machines** | Quote, PO, Invoice, Visit, Task | Illegal transitions are impossible; transitions emit domain events |
| **Strategy** | Pricing (`CostPlus`, `FixedPrice`, `TargetMargin`), area rules (`MinBillableArea`), rounding | User-selectable per product/customer |
| **Specification** | Design validation rules, automation conditions, report filters | Composable `and/or/not`, each returns diagnostics |
| **Plugin / Registry + Factory** | `DesignModuleRegistry` (flat-glass, shower…), `WidgetRegistry`, `ReportDatasetRegistry`, `AutomationActionRegistry` | Add a designer/widget without editing core |
| **Domain Events + Transactional Outbox** | Every aggregate state change | Reliable async side effects; no "saved but email never sent" |
| **CQRS-lite** | Commands through application services; dashboards/reports read from SQL views / materialized views | Fast reads without polluting aggregates |
| **Template Method** | Document generation (`DocumentBuilder.build()` → header/body/footer hooks) | Shared branding/layout across quote/WO/PO/invoice |
| **Adapter + Anti-Corruption Layer** | QBO/Stripe/Twilio payload ↔ domain mapping | External models never leak inward |
| **Circuit Breaker + Retry w/ backoff** | All outbound HTTP (opossum + BullMQ backoff) | Provider outages don't cascade |
| **Idempotency Key** | Webhooks (Stripe/Twilio event ids), payment creation, offline field mutations | Exactly-once effects over at-least-once delivery |
| **Value Objects** | `Length`, `Money`, `Percentage`, `EmailAddress`, `PhoneE164`, `Address` | Kill unit/rounding bugs at the type level |

### 2.4 Core domain primitives (write these first; everything depends on them)

**Units: never use floats for stored lengths or money.**
Lengths are stored as **integer nanometres** in a Postgres `bigint`. 1" = 25,400,000 nm, so every binary inch fraction down to **1/64"** is an exact integer (1/64" = 396,875 nm), and so is every whole µm. A 20 m length is 2×10¹⁰ nm, which is far below 2⁵³, so it's safe in a JS `number`. Money is stored as **integer cents** (`bigint`), with banker's rounding only at presentation and tax boundaries.

```ts
// packages/units/src/length.ts
export const NM_PER_INCH = 25_400_000;
export const NM_PER_MM = 1_000_000;

export class Length {
  private constructor(readonly nm: number) {
    if (!Number.isSafeInteger(nm)) throw new RangeError(`Length must be integer nm, got ${nm}`);
  }
  static nm(v: number) { return new Length(v); }
  static mm(v: number) { return new Length(Math.round(v * NM_PER_MM)); }
  static inches(whole: number, num = 0, den = 1) {
    if (den <= 0) throw new RangeError('denominator must be > 0');
    return new Length(Math.round((whole + num / den) * NM_PER_INCH));
  }
  add(o: Length) { return new Length(this.nm + o.nm); }
  sub(o: Length) { return new Length(this.nm - o.nm); }
  mul(k: number) { return new Length(Math.round(this.nm * k)); }
  cmp(o: Length) { return Math.sign(this.nm - o.nm); }
  toMm() { return this.nm / NM_PER_MM; }
  /** Nearest fraction of an inch with the given max denominator (16 for panels, 32 for cutouts). */
  toFractionalInches(maxDen: 16 | 32 | 64 = 16) {
    const total = Math.round((this.nm / NM_PER_INCH) * maxDen);
    const sign = total < 0 ? '-' : ''; const abs = Math.abs(total);
    const whole = Math.floor(abs / maxDen); let num = abs % maxDen; let den = maxDen;
    while (num && num % 2 === 0) { num /= 2; den /= 2; }
    return `${sign}${whole}${num ? ` ${num}/${den}` : ''}"`;
  }
}
```

```ts
// packages/units/src/money.ts
export class Money {
  private constructor(readonly cents: bigint, readonly currency: 'CAD' | 'USD') {}
  static cents(c: bigint | number, cur: 'CAD' | 'USD' = 'CAD') { return new Money(BigInt(c), cur); }
  add(o: Money) { this.same(o); return new Money(this.cents + o.cents, this.currency); }
  sub(o: Money) { this.same(o); return new Money(this.cents - o.cents, this.currency); }
  /** Multiply by a rational (basis points) with half-even rounding — no floats. */
  mulBp(bp: bigint) {
    const n = this.cents * bp; const q = n / 10_000n; const r = n % 10_000n;
    const twice = (r < 0n ? -r : r) * 2n;
    const up = twice > 10_000n || (twice === 10_000n && q % 2n !== 0n);
    return new Money(up ? q + (n < 0n ? -1n : 1n) : q, this.currency);
  }
  private same(o: Money) { if (o.currency !== this.currency) throw new CurrencyMismatchError(this.currency, o.currency); }
}
export class CurrencyMismatchError extends Error {
  constructor(a: string, b: string) { super(`Currency mismatch ${a} vs ${b}`); this.name = 'CurrencyMismatchError'; }
}
```

**State machine helper** (no library needed; typed and exhaustive):

```ts
// apps/api/src/shared/domain/state-machine.ts
export type Transitions<S extends string, E extends string> = Record<S, Partial<Record<E, S>>>;
export class IllegalTransitionError extends DomainError {
  constructor(readonly from: string, readonly event: string) {
    super('ILLEGAL_TRANSITION', `Cannot ${event} from ${from}`);
  }
}
export function transition<S extends string, E extends string>(t: Transitions<S, E>, from: S, ev: E): S {
  const to = t[from]?.[ev];
  if (!to) throw new IllegalTransitionError(from, ev);
  return to;
}

// apps/api/src/modules/sales/domain/quote-status.ts
export const QUOTE_FLOW: Transitions<QuoteStatus, QuoteEvent> = {
  DRAFT:     { send: 'SENT', cancel: 'CANCELLED' },
  SENT:      { view: 'VIEWED', accept: 'ACCEPTED', lose: 'LOST', expire: 'EXPIRED', revise: 'DRAFT', cancel: 'CANCELLED' },
  VIEWED:    { view: 'VIEWED', accept: 'ACCEPTED', lose: 'LOST', expire: 'EXPIRED', revise: 'DRAFT', cancel: 'CANCELLED' },
  ACCEPTED:  { revise: 'DRAFT' /* variation → new revision, keeps acceptance history */ },
  LOST:      { revise: 'DRAFT' }, EXPIRED: { revise: 'DRAFT' }, CANCELLED: {},
};
```

### 2.5 Design engine (the hard, valuable part)

A **pure function** with no I/O, no clock and no randomness, so it is deterministic and snapshot-testable:

```ts
// packages/design-engine/src/spi.ts
export interface DesignModule<I> {
  readonly id: 'flat-glass' | 'shower' | 'glass-wall' | 'entrance' | 'railing';
  readonly version: number;                     // bump when solve() output changes; stored with snapshot
  readonly inputSchema: z.ZodType<I>;           // also drives the form UI + configurator
  templates(): Template<I>[];
  solve(input: I, ctx: SolveContext): DesignResult;
}
export interface SolveContext {
  rules: RuleSet;                 // deductions, gaps, placement, validation thresholds (user-configured)
  catalog: CatalogSnapshot;       // glass products + hardware with geometry metadata (immutable copy)
  units: 'imperial' | 'metric';
}
export interface DesignResult {
  panels: Panel[];                // Shape (outer polygon + holes) + glass spec + edgework per edge + features
  hardware: BomLine[];            // sku, qty, position refs
  extrusions: CutPiece[];         // railings/channels: length, mitre angles, label → plan ref
  labour: LabourLine[];           // rule-derived install minutes
  diagnostics: Diagnostic[];      // { severity: 'error'|'warning'|'info', code, message, target }
  scene: SceneGraph;              // neutral 3D description consumed by packages/scene3d
  plan: PlanView;                 // top-down layout for install report
}
```

Rule kinds, all user-editable in Settings → Design Rules and stored as versioned JSON validated by Zod:
- **DeductionRule**: (junction type × hardware) → gap in nm. Examples: wall↔glass, hinge side, door↔panel, under door, slider overlap.
- **PlacementRule**: hardware count by panel height/width thresholds, plus offsets from edges. For example, a clamp count of 2 under 36" and 3 under 60".
- **ValidationRule** (Specification pattern). Defaults are seeded and every threshold is editable, because the owner's fabricator's rules win:
  - hole edge to glass edge ≥ max(¼", 2 × thickness)
  - hole diameter ≥ thickness
  - notch inside radius ≥ configured minimum
  - door weight ≤ hinge-pair rating (glass density 2.5 g/cm³ × volume)
  - panel dimensions ≤ tempering-oven limits
  - measurements for a glass wall sum to the wall width minus clearances
  - mandatory measures present
- **Out-of-square handling:** the user enters top/middle/bottom widths and left/right heights. The solver computes the minimum-width straight cut when the bow is within the channel/hardware tolerance, and otherwise produces a trapezoid or shaped panel. Top-line levelling aligns panel tops on an out-of-level floor.

Geometry library choice: `clipper2-js` (integer coordinates, matching our nm integers) for offsets and booleans, plus our own small polygon/arc utilities. Arcs are tessellated only for rendering. The canonical form keeps arcs (bulge values) so the DXF output has true arcs.

### 2.6 Concurrency and threading

| Where | Mechanism | Sizing / limits |
|---|---|---|
| API HTTP | Node event loop (I/O only). **No CPU work on the loop**; a lint rule bans `designModules.solve` import in controllers | — |
| Authoritative design solve on save, price recompute | **Piscina `worker_threads` pool** in `apps/api` (`DesignSolverPool`) | `maxThreads = max(1, cpus-1)`, `idleTimeout 30s`, per-task `AbortSignal` timeout 5 s → `DesignTimeoutError` |
| Live design in browser | **Dedicated Web Worker** via Comlink running the same `design-engine`; debounced 50 ms; stale results discarded by monotonically increasing request id | UI thread only renders three.js |
| PDF render | BullMQ queue `pdf` → worker → Gotenberg HTTP | concurrency 2; 30 s timeout; retries 3 (exp. 2 s) |
| DXF, SVG drawings | queue `drawings` (CPU) → worker's own Piscina pool | concurrency = cpus |
| Email / SMS | queue `notify` | concurrency 10; Twilio rate limiter 1 msg/s per number (BullMQ limiter) |
| Accounting / calendar sync | queue `sync` | concurrency 1 per provider (group key), circuit breaker |
| Image processing (resize, EXIF strip/rotate, thumbnails) | queue `media` with `sharp` (libvips uses its own thread pool) | concurrency 2; `sharp.concurrency(2)` |
| Automation delays (follow-up in N days) | BullMQ **delayed jobs** + repeatable "sweeper" every 5 min for safety | — |
| Reports | `REFRESH MATERIALIZED VIEW CONCURRENTLY` on repeatable job every 10 min + on-demand | concurrency 1 |
| Outbox relay | single leader loop (Postgres advisory lock) polling `outbox` with `FOR UPDATE SKIP LOCKED`, batch 100, every 500 ms + `LISTEN/NOTIFY` wake-up | exactly one active relay |
| DB | Prisma pool `connection_limit = 10` (api) / 5 (worker); Postgres `max_connections 60` | — |

Graceful shutdown: on SIGTERM, stop accepting HTTP connections, call `worker.close()` on BullMQ (lets in-flight jobs finish, up to 25 s), `pool.destroy()` Piscina, then disconnect Prisma. Compose sets `stop_grace_period: 30s`.

### 2.7 Error handling

1. **Typed error taxonomy** (`apps/api/src/shared/errors.ts`):
   - `DomainError(code, message, details?)`: business rule violated, so 409/422.
   - `NotFoundError` → 404. `ForbiddenError` → 403 (permission name included). `ValidationError` (wraps Zod issues) → 400.
   - `ConflictError` (optimistic-lock `version` mismatch) → 409.
   - `ExternalServiceError(provider, retriable)` → 502/503.
   - Anything else is a bug → 500, logged with stack, and a generic message is returned.
2. **Domain layer never throws for expected outcomes** of the design engine. It returns `diagnostics[]`, and errors block "finalise/order" while warnings don't. Application services use `Result<T, E>` (neverthrow) for expected failure paths, and exceptions only cross the boundary at controller level.
3. **Global exception filter** maps errors to **RFC 9457 `application/problem+json`**: `{type, title, status, detail, code, traceId, errors[]}`. The web client has one `ApiError` class and a single toast/form mapper, so Zod field errors land on the correct inputs.
4. **Optimistic concurrency:** every aggregate has a `version int`, and updates use `WHERE id=? AND version=?`. On conflict the UI shows a "changed by X, reload/merge" dialog.
5. **Idempotency:**
   - `Idempotency-Key` header on POSTs that create payments, invoices and field mutations, stored 24 h in `idempotency_keys` (key, request hash, response).
   - Webhooks dedupe on the provider event id (`webhook_events` unique).
6. **Outbox + retries + DLQ:** jobs retry with exponential backoff and jitter (5 attempts). After that they move to the `failed` state, and a **Failed Jobs** admin page lists them with retry and discard buttons. A failed notification adds a diary entry ("SMS to customer failed: <reason>") so nothing fails silently.
7. **External calls:** wrapped by `ResilientHttp`, which applies a timeout (10 s), retries only on idempotent or 5xx/429 responses (honouring `Retry-After`), and an opossum circuit breaker (50% failure over 20 calls, opens for 60 s).
8. **Webhook security:** verify Stripe signatures (`constructEvent`) and Twilio `X-Twilio-Signature`. Reject old events (>5 min) and log them.
9. **Frontend:** a React error boundary per route, TanStack Query retry 2 for GETs only, and an offline banner. The field PWA's mutation queue shows a per-item sync status with a manual retry.
10. **Observability:**
    - pino JSON logs with `traceId` propagated api → outbox → job (stored in job data), with redaction of secrets, tokens and card data.
    - `/healthz` (liveness) and `/readyz` (DB + Valkey + MinIO + Gotenberg).
    - Uptime Kuma pings, plus email/Telegram alerts on failed-job count > 0 and backup failure.

### 2.8 Security

- Sessions use an httpOnly, Secure, SameSite=Lax cookie, stored server-side in Valkey, with CSRF double-submit protection on mutating requests. Passwords are hashed with argon2id. TOTP is optional but recommended. Login is rate-limited and locks out after repeated failures. There is a `reset-password` CLI for recovery.
- A **global auth guard** protects every route except those explicitly marked `@Public()` (portal, webhooks, health, and the setup wizard while unconfigured). A route-table test fails CI if a new route becomes public by accident.

### 2.9 Post-install configuration (domain, company name: no rebuild)

Nothing about the company or domain is baked into images, env or build output.

- **First-run wizard.** On first start the DB has no owner, so every route redirects to `/setup`. The setup token is printed in the api logs and `openglazier setup-token` prints it again, so only someone with server access can claim the install. The wizard asks for:
  1. Owner email and password.
  2. Company name, logo, address, phone and GST number. All are optional and editable later.
  3. Units (imperial default), currency (CAD) and timezone (`America/Edmonton`).
  4. Optionally a public domain.
  These are stored in `company_profile` and `instance_settings`. Branding is read at render time by the PDF, email and portal templates, so renaming the company changes the next document with no redeploy.
- **Base URL** comes from `instance_settings.public_base_url`. It is used only for absolute links: portal links, emails, SMS, QR codes and the ICS feed. Everything else uses relative URLs, so the app works on `http://devbox…:8640`, a LAN IP, a tailnet name or the final domain at the same time.
- **Domain set from the UI, with automatic TLS.** Caddy runs with **on-demand TLS**. An `ask` endpoint (`GET /internal/tls-allowed?domain=…`, reachable only from the Docker network) returns 200 only for the domain saved in Settings.
  - Setting the domain under Settings → Domain checks that DNS A/AAAA points at this server (with a pass/fail hint), saves it, and switches `public_base_url` to `https://<domain>`.
  - The first HTTPS request triggers certificate issuance. There is no Caddyfile edit and no restart.
  - Changing the domain later works the same way, and old portal links redirect to the new host.
  - Settings → Domain also offers to **regenerate the QR codes and links** on unsent documents.
- Caddyfile:
  ```
  { on_demand_tls { ask http://api:3000/internal/tls-allowed } }
  https:// { tls { on_demand } reverse_proxy /api/* api:3000  reverse_proxy /* web:80 }
  :80      { reverse_proxy /api/* api:3000  reverse_proxy /* web:80 }   # LAN/tailnet/pre-domain access
  ```
- **CLI parity** for headless setups: `openglazier config set domain glass.example.com`, `openglazier config set company.name "…"`.
- **Tests:** an unconfigured instance redirects to `/setup`. The ask endpoint returns 403 for any domain other than the configured one. Changing the company name changes the header of the next rendered quote PDF. Changing the domain changes the URLs of newly generated portal links.
- Portal links use 32-byte random tokens, **hashed** in the DB, with expiry and revocation. They are scoped to a single document, and PII appears in the portal only after the token check.
- OAuth tokens and Stripe/Twilio keys are encrypted at rest with AES-256-GCM. The key comes from `APP_ENCRYPTION_KEY` in env and is never stored in the DB.
- Uploads: MIME sniffing, a 25 MB size limit, EXIF GPS stripped from customer-shared photos, and private MinIO buckets served through short-lived presigned URLs.
- Audit log (append-only): actor, action, entity, diff, IP, at.
- VPS: SSH keys only, UFW allowing 22/80/443, fail2ban, unattended-upgrades. Postgres, Valkey and MinIO are never exposed publicly.

---

## 3. Data model (key tables, Prisma)

Abbreviated. Every table has `id uuid v7`, `created_at`, `updated_at`, `version` and `created_by`.

```
users(email uniq, name, role, permissions jsonb, is_field bool, totp_secret_enc, active)
company_profile(name?, logo_key?, address?, phone?, gst_number?, default_terms, units='imperial', currency='CAD', timezone='America/Edmonton')   -- all editable post-install
instance_settings(public_base_url?, domain?, setup_completed_at?, setup_token_hash)
customers(name, type, email, phone_e164, billing_address, terms_days, credit_limit_cents, price_level_id, notes)
sites(customer_id, address, lat, lng, access_notes)
leads(source enum[walk_in,phone,email,web], customer_id?, payload jsonb, status)
suppliers(name, email_orders, kind enum[glass,hardware,both], lead_days)
glass_products(supplier_id, glass_type, thickness_nm, tempered, laminated, low_iron, igu_spec jsonb)
price_books(supplier_id, effective_from, status) → price_book_lines(target_kind, target_id, unit enum[sqft,linft,each,hour], cost_cents, min_qty)
hardware_items(supplier_id?, sku, name, finish, geometry jsonb /*cutout & placement metadata*/, cost_cents, weight_rating_g)
hardware_styles(name, module_id, mapping jsonb)
cutout_defs(name, shape jsonb, template_diagram_key?)
design_rules(module_id, version, rules jsonb, active)
designs(job_item_id?, module_id, module_version, input jsonb, result jsonb, result_hash, rules_version)
templates(module_id, name, input jsonb, owner_id?)
jobs(number uniq, customer_id, site_id, owner_id, title, custom_status_id?, closed_at)
job_items(job_id, design_id?, category, description, qty)
quotes(job_id, number, status, current_revision_id, sent_at, viewed_at, expires_at)
quote_revisions(quote_id, rev_no, snapshot jsonb /*immutable when sent*/, totals jsonb)
quote_options(revision_id, label, is_selected) → line_items(option_id, job_item_id?, kind, qty, unit_price_cents, cost_cents, tax_code)
acceptances(quote_revision_id, option_id, name, signature_key?, ip, user_agent, accepted_at, notes)
tasks(job_id, visit_id?, job_item_id?, title, assignee_id, due_at, status, depends_on uuid[])
resources(kind enum[staff,vehicle,station], user_id?, name, color)
visits(job_id, type enum[measure,install,service,followup], starts_at, ends_at, est_minutes, highlight jsonb, status)
visit_assignments(visit_id, resource_id, role enum[lead,backup])
visit_tasks(visit_id, job_item_id?, title, outcome enum[pending,complete,partial,unsuccessful], outcome_note)
time_logs(user_id, visit_id, visit_task_id?, clock_in, clock_out, lat?, lng?, source)
availability / leave(resource_id, starts_at, ends_at, reason)
diary_entries(job_id, kind enum[note,photo,file,email,sms,system,acceptance,payment], body, pinned, tags text[], author_id, tsv tsvector)
attachments(diary_entry_id, object_key, mime, bytes, tags enum[]['before','after','measurement','show_customer'])
purchase_orders(job_id?, supplier_id, number, status, reviewer_id?, expected_at, sent_at) → po_lines(job_item_id?, desc, qty, cost_cents, received_qty)
reworks(po_line_id, fault enum[supplier,internal], responsible_user_id?, reason, replacement_po_id)
stock_items / stock_movements(item, location, qty_delta, reason, ref)
invoices(job_id, number, kind enum[deposit,progress,final,credit], status, due_at, totals jsonb) → invoice_lines
payments(invoice_id, provider, provider_ref uniq, amount_cents, surcharge_cents, method, received_at)
message_templates(channel, key, subject, body_liquid)
messages(direction, channel, to, from, job_id?, status, provider_ref, error)
automation_rules(trigger, conditions jsonb, actions jsonb, enabled) → automation_runs
dashboards(user_id, layout jsonb) / widgets(type, config jsonb)
report_definitions(dataset, fields, filters, group_by, owner_id)
integration_connections(provider, tokens_enc, realm_id, status) / sync_mappings(provider, entity, local_id, remote_id)
outbox(id, aggregate, event_type, payload, trace_id, created_at, dispatched_at)
webhook_events(provider, event_id uniq, received_at, processed_at, error)
idempotency_keys(key uniq, request_hash, response jsonb, expires_at)
portal_tokens(token_hash uniq, subject_kind, subject_id, expires_at, revoked_at, last_viewed_at)
audit_log(actor_id, action, entity, entity_id, diff jsonb, ip, at)
numbering_sequences(kind, prefix, next)   -- gapless via SELECT … FOR UPDATE
```

**Derived job status** is not stored as truth. A SQL view `v_job_progress` computes flags from documents (has accepted quote, measure visit complete, POs sent, all PO lines received, install visit complete, invoiced, paid/overdue). The automatic status is the first matching flag in a configurable ordered list. Custom statuses override it for display only.

---

## 4. Phased implementation

Each phase ends with a deployable build on the VPS and a green CI. Tasks are listed with files and their test-first acceptance. Subagents write the failing test, implement, run, and commit. "Agent-hours" are estimated in my working time (builds, test runs, debug iterations), not human developer-weeks.

### Phase 0: Foundations and VPS (≈3 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 0.1 Monorepo scaffold: pnpm workspaces, Turborepo, TS strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESLint, Prettier | `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `packages/tsconfig/*` | `pnpm -w lint && pnpm -w typecheck` exits 0 |
| 0.2 dependency-cruiser rules from §2.1 | `.dependency-cruiser.cjs` | a deliberate violating import fails `pnpm depcheck` |
| 0.3 Vitest workspace + coverage thresholds (domain packages 90%, api 75%) | `vitest.workspace.ts` | `pnpm test` runs 1 sample test per package |
| 0.4 GitHub Actions: lint, typecheck, depcheck, unit, integration (Testcontainers Postgres+Valkey), build images, push GHCR | `.github/workflows/ci.yml` | CI green on PR |
| 0.5 **Dev host the dev box**: Node 22 + pnpm in user space (`~/.local`), repo at `~/projects/openglazier`, Docker + Compose (needs the owner's one-time sudo) for Postgres/Valkey/MinIO/Gotenberg and Testcontainers | `docs/dev-setup.md` | `ssh devbox 'cd ~/projects/openglazier && pnpm test'` green |
| 0.6 Compose stack (same file for dev on the dev box and prod later): caddy, api, worker, postgres, valkey, minio, gotenberg (+ osrm later), healthchecks, named volumes, `restart: unless-stopped`; the dev box exposes it on the tailnet only (`http://devbox.example.com:8640`) | `infra/compose/docker-compose.yml`, `.env.example`, `infra/caddy/Caddyfile` | `infra/scripts/smoke.sh` → `/readyz` 200 |
| 0.7 ADRs 001–008 (monolith, TS, Postgres, nm/cents units, outbox, PWA over native, AGPL, clean-room) | `docs/adr/*.md` | files exist, reviewed |

### Phase 1: Core primitives and identity (≈5 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 1.1 `Length` (§2.4) | `packages/units/src/length.ts` | property tests (fast-check): `inches(a,b,16).toFractionalInches(16)` round-trips for all a∈[0,200], b∈[0,15]; non-integer nm throws |
| 1.2 `Money` with half-even `mulBp`, currency guard | `packages/units/src/money.ts` | table tests incl. 0.5-cent ties; mismatch throws `CurrencyMismatchError` |
| 1.3 Tax: `TaxCode{rateBp}`, line-level vs invoice-level rounding policy | `packages/pricing/src/tax.ts` | GST 5% on $123.45 = $6.17 |
| 1.4 Shared errors + problem+json filter | `apps/api/src/shared/errors.ts`, `shared/http/problem.filter.ts` | e2e: thrown `NotFoundError` → 404 problem+json with traceId |
| 1.5 State machine helper | `apps/api/src/shared/domain/state-machine.ts` | illegal transition throws typed error |
| 1.6 Prisma schema v1 (identity, settings, audit, outbox, idempotency, numbering) + migration | `apps/api/prisma/schema.prisma` | `prisma migrate deploy` on Testcontainers |
| 1.7 UnitOfWork + outbox writer | `apps/api/src/shared/infra/unit-of-work.ts` | integration: rollback leaves no outbox row |
| 1.8 Outbox relay (advisory-lock leader, SKIP LOCKED) | `apps/worker/src/outbox/relay.ts` | two relays running → each event enqueued exactly once |
| 1.9 Gapless numbering service | `apps/api/src/modules/settings/application/numbering.service.ts` | 50 concurrent `next('QUOTE')` → 50 distinct, contiguous |
| 1.10 Owner auth: first-run creates the single owner (argon2id), sessions in Valkey, CSRF, optional TOTP, lockout, `openglazier reset-password` CLI | `modules/identity/**`, `apps/api/src/cli/reset-password.ts` | e2e login/logout/TOTP; 6th bad password → 429; second owner creation → 409 |
| 1.11 Auth guard (global, `@Public()` opt-out for portal/webhooks/health) | `shared/http/auth.guard.ts` | every non-public route returns 401 unauthenticated (route-table test) |
| 1.12 Audit log interceptor | `shared/audit/*` | update customer → audit row with diff |
| 1.13 Web shell: router, auth pages, layout, problem+json client, error boundaries | `apps/web/src/**` | Playwright: login → dashboard placeholder |

### Phase 2: Catalogue, rules, pricing engine (≈6 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 2.1 Catalogue aggregates + CRUD UI: suppliers, glass products, hardware (with geometry metadata), cutouts, styles | `modules/catalog/**`, `apps/web/src/features/catalog/**` | CRUD e2e |
| 2.2 Price books: versioned, effective dates, **CSV import with row-level error report**, **bulk % update** | `modules/catalog/application/price-book-import.ts` | malformed row 7 → report lists row 7 reason, valid rows imported in 1 tx or none (user choice) |
| 2.2a Import engine: `ImportProfile` schema (versioned, per supplier) + pure `runImport(rows, profile, existingBook)` → lines, row-level errors, and a diff vs the current book | `packages/pricing/src/import/**` | synthetic glass-grid and hardware-list fixtures; bad rows reported, never thrown |
| 2.2b File readers in api: CSV, XLSX (exceljs), PDF tables (pdfjs text-position grouping into rows/columns; profile can set column x-ranges). Import UI: upload → pick supplier profile → preview diff → commit as new price-book version, or discard. Import history | `apps/api/src/modules/catalog/application/import/**`, `apps/web/src/features/catalog/import/**` | upload the same sheet twice → second diff is all `unchanged` |
| 2.2c ⏳ One profile per real supplier when the owner sends the sheets, each with the real sheet as a test fixture | `packages/pricing/src/import/profiles/<supplier>.ts` | importing the real sheet gives zero errors and spot-checked prices |
| 2.3 Pricing strategies `CostPlus`, `FixedPrice`, `TargetMargin` + `MinBillableArea`, per-edge linft processing, per-each items | `packages/pricing/src/strategies/*.ts` | golden tests on a hand-calculated synthetic price book; ⏳ add real-sheet goldens when the owner supplies sheets |
| 2.3b Synthetic seed catalogue + price book (clearly labelled SAMPLE, 3/8" & 1/2" clear/low-iron tempered, polish/holes/notches) so everything is usable before real sheets arrive | `apps/api/prisma/seed/sample-catalog.ts` | seed idempotent (run twice → same rows) |
| 2.4 `priceDesign(result, priceBook, customerLevel) → Costing{cost, sell, marginBp, lines[], warnings[]}` incl. min-margin warning | `packages/pricing/src/price-design.ts` | margin below threshold → warning code `MARGIN_BELOW_MIN` |
| 2.5 Vendor comparison: price same result across all active books | `packages/pricing/src/compare.ts` | returns sorted by sell |
| 2.6 Design rules schema (deduction, placement, validation) + settings UI + seeded defaults | `packages/design-engine/src/rules/*.ts`, `apps/web/src/features/settings/design-rules/**` | Zod rejects negative gaps |
| 2.7 Validation specifications (hole-edge, hole-dia, notch radius, oven max, hinge weight, missing measure, sum-check) | `packages/design-engine/src/validation/*.ts` | one test per rule incl. boundary values |

### Phase 3: Geometry core, designer shell, drawings, DXF, 3D (≈8 agent-h)

The flat-glass module moved to Phase 5 (tasks 5.10/5.11) so the **shower designer is the first module**. The geometry core and designer shell are built against a minimal single-panel test module.

| Task | Files | Test / acceptance |
|---|---|---|
| 3.1 Geometry core: Vec2, polyline with bulge arcs, area, perimeter per edge, bbox, point-in-polygon, offset/boolean via clipper2 | `packages/geometry/src/**` | property tests: area(rect)=w·h; offset(-d) then (+d) ≈ original for convex |
| 3.2 Feature model: Hole, Notch, CornerClip, Cutout(def, transform), Edgework per edge, Grid/muntin | `packages/geometry/src/features/*.ts` | features placed outside panel → diagnostic, not exception |
| 3.3 Design module SPI + registry + `DesignSolverPool` (Piscina) + browser Comlink worker | `packages/design-engine/src/spi.ts`, `apps/api/src/modules/design/infra/solver.pool.ts`, `apps/web/src/workers/design.worker.ts` | pool timeout → `DesignTimeoutError` → 422 problem; same input → same `result_hash` in browser and node |
| 3.4 Cutout library (hinge, clamp, handle, patch, outlet…) as data + drag-and-drop placement | `modules/design/**`, `packages/geometry/src/features/cutout.ts` | cutout instances survive save/load byte-identical |
| 3.5 Minimal `single-panel` test module exercising SPI end-to-end | `packages/design-modules/src/_test-panel/**` | solve in pool and browser worker → same `result_hash` |
| 3.6 SVG shop drawing: outline, holes, cutouts with blow-ups, dimension chains (movable), edgework legend, fraction labels | `packages/drawings/src/**` | golden SVG snapshot |
| 3.7 DXF writer (R2000, layers CUT/HOLES/CUTOUTS/DIMS/TEXT, true arcs via bulge) + options finished/block size, ± cutouts | `packages/dxf/src/writer.ts` | parse output with `dxf-parser` → same polygon within 1 nm; opens in LibreCAD (manual check once) |
| 3.8 Scene3D: panels as extruded shapes w/ holes, glass material, hardware primitives, outline mode, orbit controls | `packages/scene3d/src/**`, `apps/web/src/features/design/Viewer3D.tsx` | Playwright screenshot diff of template |
| 3.9 Designer shell UI: inspector form generated from Zod schema + direct manipulation (drag cutouts, click edge → edgework), live diagnostics + live costing panel, imperial/metric input parsing (`36 3/8`, `36-3/8"`, `924mm`) | `apps/web/src/features/design/**`, `packages/units/src/parse.ts` | parser table tests; e2e on test module |

### Phase 4: Shower designer (≈10 agent-h, the highest-value module)

| Task | Files | Test / acceptance |
|---|---|---|
| 4.1 Input schema: layout (inline, 90°, neo-angle, custom angles), walls, openings, curb, knee wall, measures (top/mid/bottom widths, L/R heights, plumb readings) each flagged accurate/approx | `design-modules/src/shower/schema.ts` | Zod tests |
| 4.2 Topology: sequence of elements (wall, fixed panel, door, return, slider, transom) with junctions (wall-glass, glass-glass 90/135/180, hinge, header) | `shower/topology.ts` | invalid sequences (two doors hinged on each other) → diagnostic |
| 4.3 Deductions + hinge/clamp/channel placement from rules & hardware geometry; door width defaults, under-door gap | `shower/solve-panels.ts` | golden: 60" inline door+panel with 2 wall hinges, ¼" gaps → known panel sizes from the owner's real job (open question 3) |
| 4.4 Notches: knee-wall notch, triple-notch panel, nibs, notch radius | `shower/notches.ts` | dims match hand calc |
| 4.5 Out-of-plumb / out-of-level: straight-cut vs shaped, top-line levelling, missing-measure warnings | `shower/out-of-square.ts` | bow ≤ tolerance → rectangle; > tolerance → trapezoid |
| 4.6 Sliders (bypass/barn) and semi-frameless/framed headers | `shower/sliders.ts` | snapshot |
| 4.7 Hardware styles one-click; compatibility checks (hinge rating vs door weight) | `shower/hardware.ts` | 3/8" 32" door on light hinges → error |
| 4.8 3D door swing animation; install report plan view | `scene3d/animations.ts` | visual check |
| 4.9 Shower templates: inline door, door+panel, door+panel+return (90°), neo-angle, sliding bypass, knee-wall notched; **generic seed hardware** (standard wall-mount & glass-to-glass hinges, U-channel, clamps, pulls, header) with editable geometry | `shower/templates.ts`, `apps/api/prisma/seed/hardware-generic.ts` | e2e: design 60" door+panel → drawing + 3D + DXF + price from synthetic book |
| 4.10 ⏳ Real fixtures from the owner's past shower jobs & fabricator deductions | `shower/__fixtures__/real/*.json` | sizes within ±1/32" (added when the owner supplies data) |

### Phase 5: CRM, jobs, quotes, portal, diary (≈10 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 5.1 Customers, contacts, sites (geocode via Nominatim, cached; manual pin fallback), leads | `modules/crm/**` | geocode failure → saved without lat/lng + warning |
| 5.2 Jobs + job items (designs or item categories with images and predefined fields) | `modules/jobs/**` | |
| 5.3 Quote aggregate: revisions (immutable snapshot on send), options, line items, discounts (permission), display controls, terms | `modules/sales/domain/**` | send freezes snapshot; editing after send creates rev+1 |
| 5.4 Quote PDF via Template Method `DocumentBuilder` + Gotenberg; branding | `packages/documents/src/quote/**`, `apps/worker/src/jobs/pdf.ts` | PDF text contains customer name/total (pdf-parse) |
| 5.5 Portal: tokens, public quote page with 3D viewer, option choice, **accept (typed name / signature canvas)** capturing IP/UA/time; QR code; viewed tracking | `modules/portal/**`, `apps/web/src/portal/**` | e2e: open link → status VIEWED; accept → ACCEPTED + diary entry + email outbox event |
| 5.6 Diary: append-only entries, attachments to MinIO (presigned), tags, pins, FTS search & filters | `modules/diary/**` | search "hinge" finds note across jobs |
| 5.7 Media pipeline (sharp: rotate, strip EXIF GPS, thumbs) | `apps/worker/src/jobs/media.ts` | output has no GPS tags |
| 5.8 Keyboard shortcuts (new quote, search, save) | `apps/web/src/shortcuts.ts` | e2e |
| 5.9 Glass Wall designer (D8) + item categories (D20) | `design-modules/src/glass-wall/**` | wall 96" with 3 panels + 2 outlets: sizes sum = 96 − clearances |
| 5.10 Flat-glass module: rectangle, shape library (circle, oval, trapezoid, arch, custom polygon), IGU (lites + spacer + gas), laminated, grids | `packages/design-modules/src/flat-glass/**` | snapshot tests per template |
| 5.11 Panel library (save/reuse panels with edgework/holes/cutouts) | `modules/design/**` | saved panel re-instantiates identically |

### Phase 6: Job statuses, tasks, dashboard, procurement, entrance designer (≈9 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 6.1 `v_job_progress` view + automatic status resolver + custom statuses | `prisma/migrations/*_job_progress.sql`, `modules/jobs/application/status.resolver.ts` | fixtures for each status |
| 6.2 Tasks with assignee, due, dependencies, reminders | `modules/jobs/domain/task.ts` | dependent task can't complete before parent |
| 6.3 Widget registry + per-user dashboard layout (drag grid) | `modules/reporting/widgets/**`, `apps/web/src/features/dashboard/**` | widgets: quotes to follow up, install-ready, awaiting delivery, overdue POs by vendor, ready to invoice, staff workload |
| 6.4 PO from job (lines from design BOM + glass list), draft → review → send (email PDF+DXF) → acknowledged → partial/received; expected dates; overdue | `modules/procurement/**` | receiving all lines flips job flag "materials ready" |
| 6.5 Order sheets, cut lists, picking lists, installation report (glass/hardware lists, drawings, top-down) | `packages/documents/src/{po,picking,install}/**` | PDFs render |
| 6.6 Actual-cost adjustments on PO lines → job costing | `modules/procurement/application/actual-costs.ts` | |
| 6.7 Reworks (fault supplier/internal + user), replacement PO with plans attached | `modules/procurement/domain/rework.ts` | |
| 6.8 Generic CSV export profile (column mapping) for fabrication software | `modules/procurement/application/csv-export.ts` | mapping config round-trip |
| 6.9 Entrance & Partition designer (D7) | `design-modules/src/entrance/**` | door + 2 sidelights + transom snapshot |

### Phase 7: Scheduling (≈8 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 7.1 Resources (staff/vehicle/station), availability, leave | `modules/scheduling/**` | |
| 7.2 Visits, lead/backup assignments, visit tasks linked to job items, highlights, est. durations; overlap & leave conflict detection (warn, not block) | `modules/scheduling/domain/visit.ts` | overlapping assignment → warning |
| 7.3 Calendar UI: day/week, resource timeline, detailed/total-time views, drag-drop & resize (FullCalendar Premium is paid → use `@schedule-x` or custom with dnd-kit; decide in ADR-009) | `apps/web/src/features/schedule/**` | e2e drag visit to tomorrow → persisted |
| 7.4 OSRM container (Alberta extract, monthly refresh) + `RoutingService` port; map view (MapLibre + OSM tiles via Protomaps PMTiles self-hosted) with day route & travel times | `infra/osrm/prepare.sh`, `modules/scheduling/infra/osrm.adapter.ts` | travel time Calgary→Airdrie plausible (20–35 min) |
| 7.5 Material-readiness guard (warn when scheduling install before received) | `modules/scheduling/application/schedule-visit.ts` | |
| 7.6 Printable run sheets / work orders per installer per day | `packages/documents/src/run-sheet/**` | |
| 7.7 ICS feed per user (tokenized URL) for phone calendars | `modules/scheduling/interface/ics.controller.ts` | validates with `ical.js` |
| 7.8 Railing / balustrade / pool-fence designer (D9) incl. cut list with mitres referenced to plan | `design-modules/src/railing/**` | L-shaped run 2 corners → mitre 45°, labels match plan |

### Phase 8: Field PWA (≈8 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 8.1 Field route group, mobile layout, install prompt, Workbox caching (today+tomorrow visits, docs, designs) | `apps/web/src/field/**`, `vite.config.ts` (PWA) | Lighthouse PWA installable |
| 8.2 My visits list/map, open directions (geo: / Google/Apple maps deep link) | | |
| 8.3 Visit tasks: complete/partial/unsuccessful (note required) | | unsuccessful without note → validation error |
| 8.4 Clock in/out with optional location stamp (permissioned), time log edits by office | `modules/field/**` | |
| 8.5 Camera capture → tags → upload (resumable, chunked via presigned multipart) | | 20 MB photo on throttled network completes |
| 8.6 Offline mutation queue (IndexedDB) with idempotency keys, per-item status, retry | `apps/web/src/field/offline-queue.ts` | airplane-mode test: note + photo + clock-out sync once on reconnect, no duplicates |
| 8.7 Field design/measure editing, tap panel/junction edit, measurement-photo overlay (D19) | | |
| 8.8 Field quoting, customer creation, on-site signature + payment link | | |
| 8.9 Field views of invoice status, picking lists, install sheets | | |

### Phase 9: Invoicing, payments, comms, automation (≈9 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 9.1 Invoice aggregate: from quote (deposit %, progress, final), credit notes, templates (itemised/summary/visibility), PDF | `modules/billing/**` | totals = accepted option − prior deposits |
| 9.2 Invoice Viewer in portal incl. `show_customer` + before/after photos | `apps/web/src/portal/invoice/**` | untagged photos never appear |
| 9.3 `PaymentGateway` port + Stripe adapter: Payment Element, deposits, saved cards (SetupIntent), optional surcharge (config; respect Canadian card-rule caps, off by default), webhooks → payments → receipt email | `modules/billing/infra/stripe.adapter.ts`, `interface/stripe.webhook.ts` | replayed webhook → 1 payment; bad signature → 400 |
| 9.4 Aging 30/60/90, credit-limit warnings, invoice status dashboard | | |
| 9.5 Message templates (LiquidJS, sandboxed) + `MailTransport` (SMTP, e.g. Postmark/SES or self-hosted relay) + `SmsGateway` Twilio (send, inbound webhook → diary, status callbacks) | `modules/comms/**` | inbound SMS from known number lands on latest open job of that customer |
| 9.6 "On my way" button (template + ETA from OSRM) | | |
| 9.7 Appointment confirmations / change notices | | rescheduling visit emits exactly one notice |
| 9.8 Automation engine: triggers (domain events + time-based), conditions (Specification), actions registry (send template, create task, set custom status, schedule follow-up) with run log; seeded rules: quote follow-up at 3/7 days, payment reminder at due+1/+7, overdue-for-sending | `modules/automation/**` | delayed job fires; disabled rule doesn't |
| 9.9 `LlmDrafter` port → OpenAI-compatible endpoint (configurable base URL/model; timeouts; feature hidden if not configured) | `modules/comms/infra/llm.adapter.ts` | endpoint down → UI shows "drafting unavailable", no 500 |

### Phase 10: Reporting (≈5 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 10.1 Materialized views: job financials (quoted vs actual cost/sell/margin by glass/hardware/labour), quote funnel, invoice aging, cash-flow projection, staff productivity, vendor performance & reworks, schedule quoted-vs-actual | `prisma/migrations/*_reporting.sql` | seeded dataset → known numbers |
| 10.2 Pre-built reports UI with charts (Recharts) + CSV export | `apps/web/src/features/reports/**` | |
| 10.3 Custom report builder over whitelisted datasets (typed field catalogue → Kysely query builder; never raw SQL from users) + saved definitions | `modules/reporting/application/custom-report.ts` | injection attempt in filter value is parameterised |

### Phase 11: Integrations and extras (≈8 agent-h)

| Task | Files | Test / acceptance |
|---|---|---|
| 11.1 `AccountingSync` port + QuickBooks Online adapter (OAuth2, token refresh, customers/invoices/payments/credit memos, `sync_mappings`, idempotent upserts, rate limit, circuit breaker) | `modules/integrations/qbo/**` | sandbox: invoice pushed once even after retry |
| 11.2 DXF importer (polylines/arcs/circles → Shape + holes; units detection; layer mapping) | `packages/dxf/src/reader.ts` | import→export round-trip equal |
| 11.3 Web Configurator: public module schemas (subset), branding config, price/enquiry mode, Turnstile + rate limit, leads into CRM, embed snippet | `apps/configurator/**`, `modules/crm/interface/public-enquiry.controller.ts` | embed on test HTML page → lead appears with design |
| 11.4 Stock management: items, locations, movements (receive from PO, consume on job), reorder points widget | `modules/procurement/stock/**` | |

### Phase 12: Deferred items (only when the owner asks)

The following are deferred:
- Google Calendar two-way sync.
- Gmail/M365 inbound email to the diary.
- Xero adapter.
- Drive/Dropbox/OneDrive mirror via rclone.
- Stripe Terminal.
- Capacitor wrapper for background geofencing.
- Framed storefront designer.
- In-app help docs (F1).

### Phase 13: VPS go-live, hardening and operations (≈5 agent-h)

13.0: Provision the VPS (Ubuntu 24.04+, 4 vCPU / 8 GB / 160 GB). Set up user `igor`, SSH keys, UFW (22/80/443), fail2ban, unattended-upgrades and Docker using `infra/scripts/bootstrap-vps.sh`. Deploy the same compose file used on the dev box, run the setup wizard, and set the domain in Settings. Acceptance: `/readyz` returns 200 over HTTPS on the configured domain.

| Task | Files | Test / acceptance |
|---|---|---|
| 13.1 Backups: nightly `pg_dump -Fc` + MinIO mirror → restic (encrypted) to offsite (Backblaze B2 or an offsite host over Tailscale/WireGuard); retention 7d/4w/12m | `infra/scripts/backup.sh`, systemd timer | backup job exit 0 alert |
| 13.2 **Restore drill**: script restores into a scratch compose project and runs smoke | `infra/scripts/restore.sh` | monthly cron; quarterly manual |
| 13.3 Deploy script: pull images by git SHA, `prisma migrate deploy`, rolling restart api/worker, smoke, auto-rollback on failure | `infra/scripts/deploy.sh` | failed smoke → previous SHA restored |
| 13.4 Uptime Kuma + alert routes (email/Telegram) for `/readyz`, failed jobs > 0, disk > 80 %, cert expiry | | |
| 13.5 Load sanity: k6 50 concurrent users on quote list/design save (p95 < 300 ms API excluding solve) | `infra/k6/*.js` | |
| 13.6 Security pass: `pnpm audit`, Trivy image scan in CI, ZAP baseline against staging | CI | no high/critical |
| 13.7 Data import from the owner's current system (customers/price lists CSV) | `apps/api/src/cli/import-*.ts` | dry-run report then commit |

---

## 5. Testing strategy

- **Unit tests** (Vitest) for every domain package. **Property-based tests** (fast-check) cover units, geometry and pricing invariants: area is never negative, the sell price is never below cost under CostPlus, and deductions never produce negative panel sizes. Diagnostics are used instead of exceptions.
- **Golden tests** pin designer outputs. The solve result JSON plus SVG and DXF snapshots are stored per template, and any change requires bumping `module.version`, which a test asserts.
- **Real-world fixtures:** 10 of the owner's past jobs (measurements, the panel sizes his fabricator actually cut, and the invoice total) become acceptance tests. This is the most important proof that the engine is right.
- **Integration tests** run Postgres and Valkey via Testcontainers. Stripe, Twilio, QBO and OSRM are tested through ports with in-memory fakes, plus a contract test per adapter against sandbox/test mode (run nightly, not on every PR).
- **E2E** (Playwright) covers these flows:
  1. Design a shower → quote → send → portal accept → deposit payment (Stripe test card) → PO → receive → schedule install → field completes tasks with photos → final invoice → paid → QBO sync.
  2. Offline field sync.
  3. Permission redaction.
- **Static checks:** dependency-cruiser layering, a no-floats lint rule for money (a custom ESLint rule bans `parseFloat`/`toFixed` in `pricing` and `billing`), and the TS strict flags.

---

## 6. VPS sizing and hosting

- **Chosen: DigitalOcean**, a 4 vCPU / 8 GB / 160 GB Premium droplet. `tor1` gives the lowest latency from Calgary. The RAM budget is roughly Postgres 1 GB, OSRM Alberta 1–1.5 GB, Gotenberg/Chromium 0.5–1 GB, api plus workers 1 GB, MinIO 0.3 GB and Valkey 0.1 GB, which leaves headroom.
- **Domain:** set after install from Settings (§2.9). Until then, use the tailnet or IP. Customer portal links need a real domain before the first live quote is sent.
- **Email deliverability:** use SPF, DKIM and DMARC records with a transactional provider. Raw SMTP from a VPS IP gets spam-foldered.

---

## 7. Estimates (my working time)

| Phase | Agent-h |
|---|---|
| 0 Foundations + the dev box dev env | 3 |
| 1 Primitives + owner auth + setup wizard | 5 |
| 2 Catalogue + pricing | 6 |
| 3 Geometry core + designer shell + DXF + 3D | 8 |
| 4 Shower | 11 |
| 5 CRM/quotes/portal/diary + glass wall + flat glass | 12 |
| 6 Statuses/procurement + entrance | 9 |
| 7 Scheduling + railing | 8 |
| 8 Field PWA | 8 |
| 9 Billing/comms/automation | 9 |
| 10 Reporting | 5 |
| 11 Integrations/configurator/stock | 8 |
| 13 VPS go-live + ops hardening | 5 |
| **Total** | **≈96 agent-hours**, reviews and debug loops included (single-user scope removed about 3 h of RBAC work, and the setup wizard added about 2 h). |

The time goes mostly into the designers (geometry edge cases and golden fixtures, about 40%), E2E flows and debug iterations (about 20%), and image builds plus deploys.

**Things that stretch the schedule regardless of my speed:**
- the owner supplying real supplier price sheets, his hardware lines, his fabricator's deduction/hole rules, and 10 past jobs as fixtures. Without these the engine can only be correct in theory.
- Account setups only the owner can do: Stripe (KYC), Twilio (number plus Canadian compliance), Intuit developer app with production keys for his QBO company, the DNS/domain, and the VPS purchase.
- Visual QA of the 3D, PDFs and drawings on the owner's own tablet and phone.

---

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Designer geometry wrong → bad glass ordered ($$$) | Golden fixtures from real cut jobs; `error` diagnostics block PO; "approximate measure" lines block finalising; human "approve drawing" step on PO review |
| Scope creep: five designers is a lot | Ship order: **shower** → glass wall → flat glass → entrance → railing. Each is a plugin, so the core ships without the rest |
| Fabricator CAD imports fail on our DXF | Test with the owner's fabricator early (Phase 3) using one real order; support R12 fallback |
| Hardware catalogue data licensing | the owner enters/imports his own lines; ship only generic hardware |
| PWA limits on iOS (background sync) | Foreground sync on open + manual "Sync now"; append-only diary avoids conflicts |
| Single VPS = single point of failure | Offsite encrypted backups + monthly automated restore drill; RPO 24 h (WAL archiving to B2 if the owner wants RPO ~5 min) |
| Email spam-foldering | Transactional provider + SPF/DKIM/DMARC |

---

## 9. Questions: resolved and still open

**Resolved (2026-12-22):**
- Domain and company are set after install (§2.9).
- Single user.
- Showers first.
- QuickBooks Online.
- Imperial default with a metric toggle.
- Name is OpenGlazier.
- Build and test on the dev box first, VPS later.

**Still open (none of these block Phases 0–4):**
1. ⏳ Supplier price sheets, your standard shower gaps/deductions, and a few past shower jobs with the final cut sizes. When these arrive they replace the synthetic seed data and become the real-world fixtures.
2. ~~Stripe~~ **Stripe confirmed.** Card surcharging: **off, available as an option in Settings** (the owner, 2026-12-22). (Needed by Phase 9.)
3. ~~VPS provider~~ **DigitalOcean confirmed** (a Toronto `tor1` droplet, 4 vCPU / 8 GB). GitHub repo: **private** `joeglenn/openglazier` for now. (Needed by Phase 13.)

---

## 10. Done when

- Every row in §1 is either **built and covered by a test**, or marked **D/X with its reason still valid**.
- The full E2E flow (§5, flow 1) passes on the dev box, then on the production VPS with Stripe in test mode, and then one real job runs end-to-end in live mode.
- A fresh install reaches a working state through the setup wizard alone, and the domain plus company name can be changed later with no redeploy.
- 10 real-job fixtures produce panel sizes within ±1/32" of what the owner's fabricator cut.
- `deploy.sh` performs a zero-touch deploy with auto-rollback, the nightly backup succeeds, and a restore drill has passed once.
- CI is green: lint, typecheck, depcheck, unit (≥90% in domain packages), integration, E2E, Trivy.
- README covers setup, `.env` reference, backup/restore and how to add a design module.

## 11. Explicitly not built

- Subscription billing, multi-tenant signup, trials, demo booking, and the marketing/blog site.
- Smart Glazier **Connect** (fabricator portal), **Starter/Essentials** tiers, and franchise pricing (Glass Doctor).
- Native exports to A+W, Lisec, Optima ERP, Glasstrax, FeneVision and Jotika (generic DXF/CSV is used instead), and imports from manufacturer Showers Online, Smart-EDI, GDS WinBidPro and LogiKal.
- Direct electronic ordering to "connected suppliers" (we email POs with PDF + DXF instead).
- Cyncly Payments (Stripe instead), MYOB, SAP, Sage and Navision.
- Native iOS/Android apps and the standalone Shower Measure app (an installable PWA instead).
- Multi-branch operations (single location; the data model allows adding it later).
- Any Smart Glazier branding, text, imagery or code.
