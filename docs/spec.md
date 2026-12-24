# OpenGlazier product spec

**Provenance:** This feature inventory comes from a crawl of the commercial product's public site on 2026-12-22. `sitemap-0.xml` listed 260 URLs and all 260 were fetched. About 95 installer-relevant pages were read in depth. The rows below are our own functional descriptions. The raw crawl and the design reviews are kept **outside this repo** by the owner, for clean-room reasons. Never copy text from them into the repo.

**Status of this document:** This is the single source of truth for _what_ OpenGlazier does and _how it is built_. [`roadmap.md`](roadmap.md) says _when_. [`plans/phase-*.md`](plans/) say _exactly how_, one phase at a time. Supersedes `docs/plans/2026-12-22-openglazier-plan.md` (deleted). This version applies the 2026-12-23 plan review and code review.

---

## 0. Goal and scope

### 0.1 Goal

A free, open-source (AGPL-3.0-only), self-hosted, clean-room replacement for the installer edition of a commercial glazier business suite. It covers glass designers with 3D, pricing, quoting, online acceptance and payment, ordering, scheduling, a field PWA, a job diary, invoicing, QuickBooks Online sync and reporting. It runs on one VPS for the owner's glazing business.

### 0.2 Single user (applies to every section below)

OpenGlazier has **exactly one user: the owner.** The owner signs in with a password and an optional TOTP code. The same account works on a desktop and in field mode on a phone or tablet. So the app has:

- no roles, no permissions, no staff, no assignees and no reviewers;
- no per-user dashboards, feeds or reports.

Customers are not users. They reach their own quote or invoice through a public portal link with a hashed token (§6).

Every table keeps `created_by` (and the audit log keeps `actor_id`). If a crew is ever added, adding staff is then an additive change, not a rewrite.

Crew members are scheduling resources, not users. A crew member's phone can hold a revocable **field link** that reaches only the field routes for that member's own visits, with no prices ([ADR-013](adr/013-crew-field-links.md)). It is a capability token like a portal link, not an account.

### 0.3 Out of scope

| Removed                                                              | Why                                                                             |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Subscription billing, plans, seats, trials, demo booking             | One owner, nothing to sell                                                      |
| Multi-tenant signup, org isolation, `tenant_id`                      | One company                                                                     |
| Marketing site, blog, testimonials                                   | Not product features                                                            |
| Starter / Essentials tiers                                           | We build the top tier's installer features; tiers are packaging                 |
| Fabricator e-commerce portal                                         | Fabricator product, not installer                                               |
| Multi-branch                                                         | One shop. Jobs keep a `location` value so it can be added later                 |
| Multi-currency                                                       | CAD only (§2.5). `shortcut: CAD only, add currency when a USD customer appears` |
| Any of the commercial product's code, text, screenshots, logos, name | Clean room                                                                      |

### 0.4 Fixed decisions

- Deployment is **one Docker container** (ADR-012).
- Build and test on a LAN/tailnet **dev box** first. The DigitalOcean VPS (`tor1`, 4 vCPU / 8 GB / 160 GB) comes last, in Phase 13.
- Imperial (fractional inches) is the default, with a per-install metric toggle.
- **No accounting integration before go-live** (owner decision, 2026-12-23). OpenGlazier keeps invoices, payments and GST itself and exports what the accountant needs (I13). QuickBooks Online sync (I8) is deferred; the `AccountingSync` port stays so it can be added later. Stripe is the payment gateway.
- The domain and company name are set **after** install (§2.7).
- **All four designers ship before go-live, each with interactive 3D,** in this order: shower, flat-glass (glass walls, mirror walls and backsplashes are a flat-glass layout mode), entrance & partition (covers frameless storefront), railing. The DXF importer (O11) follows flat-glass. Framed storefront (D10) stays deferred; item categories (D20) cover it.
- Supplier price sheets and past jobs are pending from the owner. Until they arrive, fixtures are SYNTHETIC and marked `TODO(real-data)`.
- Source: `github.com/joeglenn/openglazier` (AGPL-3.0-only). Image: `ghcr.io/joeglenn/openglazier`.
- Method: Ponytail (`ponytail:ponytail` full, `ponytail-review` per branch, `ponytail-audit` per phase) and Superpowers (TDD, verification-before-completion, writing-plans, subagent-driven-development) for all work.

---

## 1. Feature inventory

Disposition codes: **B** = build. **R** = build an open or self-hosted replacement for a proprietary integration. **D** = deferred, with the phase it moves to. **X** = out of scope, with the reason. The phase numbers are the ones in [`roadmap.md`](roadmap.md). "Shrunk" means the first version is smaller than the commercial feature, on purpose, for one user.

### 1.1 Glass design modules

| #   | Feature                                                                                                                                                                            | Disp. | Reason / note                                                                           | Phase |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------- | ----- |
| D1  | **Flat-glass designer:** rectangles, shape library, custom polygons, arcs, IGUs, laminated, grids, mirrors, tabletops, shelves, sneeze guards, replacement glass                   | B     | Second designer, after shower                                                           | 5     |
| D2  | Drag-and-drop **cutout library** (hinge, clamp, handle, patch, outlet, pet door …), user-extensible, with template diagrams                                                        | B     | Shared by every designer                                                                | 3     |
| D3  | **Panel library:** saved panels with edgework, holes and cutouts                                                                                                                   | B     | Reuse across jobs                                                                       | 5     |
| D4  | One-click **edgework** per edge (flat polish, pencil, bevel, seamed, mitre)                                                                                                        | B     | Priced per lineal foot (Q1)                                                             | 3     |
| D5  | Holes, notches, outages, corner clips, nibs, with precise placement and movable dimension lines                                                                                    | B     | Core geometry                                                                           | 3     |
| D6  | **Shower designer:** frameless, semi-frameless and sliding; doors, fixed panels, returns, sliders, knee walls, triple-notched panels, transoms, angled panels, nibs                | B     | The owner's first pick                                                                  | 4     |
| D7  | **Entrance and partition designer** (also frameless storefront): doors, fixed panels, sidelights, transoms, sliding systems, patch fittings                                        | B     | Third designer, before go-live, with interactive 3D                                     | 6     |
| D8  | **Glass walls** (mirror walls, backsplashes): split a wall into panels, outlet cutouts, clearance deductions, check that measures add up                                           | B     | Shrunk: a **layout mode of flat-glass**, not its own module                             | 5     |
| D9  | **Railing designer** (balustrade, pool fence, handrail): runs, corners, posts/standoffs/base shoe/spigots, glass sizing, hardware cut list with mitres, plan-view install printout | B     | Fourth designer, before go-live, with interactive 3D                                    | 7     |
| D10 | Framed storefront with extrusions                                                                                                                                                  | D     | Niche for an installer. Item categories (D20) cover it                                  | 12    |
| D11 | User-set **deduction and gap rules** (door width, gap under door, wall gaps, hinge gaps, notch radius)                                                                             | B     | The fabricator's rules win, so every value is editable                                  | 3     |
| D12 | **Hardware placement rules** (default types, positions, bracket/clamp count by panel size) and one-click hardware **styles**                                                       | B     | Engine in 3, shower styles in 4                                                         | 3/4   |
| D13 | **Templates:** presets plus user-saved designs                                                                                                                                     | B     | SPI in 3, shower templates in 4                                                         | 3/4   |
| D14 | **Error checks:** hole-to-edge distance, notch radius, measures that don't add up, missing measures, hardware compatibility, door weight vs hinge rating                           | B     | Diagnostics, never exceptions (§5)                                                      | 3     |
| D15 | Out-of-square / out-of-plumb walls: bow tolerance, straight cut where the hardware tolerates it, **top-line levelling**                                                            | B     | Shower first                                                                            | 4     |
| D16 | Measures flagged **accurate vs approximate**                                                                                                                                       | B     | Approximate measures block finalising a PO                                              | 3     |
| D17 | **Interactive 3D** (rotate, zoom, animate doors), full colour or outline                                                                                                           | B     | Viewer in 3, then every designer gets 3D: shower 4, flat-glass 5, entrance 6, railing 7 | 3–7   |
| D18 | Accuracy to 1/16" for panels and 1/32" for cutouts, imperial and metric                                                                                                            | B     | Ticks of 1/8128" make every 1/64" and every whole mm exact (§2.5)                       | 0     |
| D19 | **Measurement-photo overlay** in the designer                                                                                                                                      | B     | Field use                                                                               | 8     |
| D20 | **Item categories without a designer** (framed showers, windows/doors, cabinet glass, framed storefront, security screens …) with images and predefined fields                     | B     | Covers job types with no designer, such as D10                                          | 5     |

### 1.2 Pricing and quoting

| #   | Feature                                                                                                                                                                          | Disp. | Reason / note                                                                                       | Phase |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------- | ----- |
| Q1  | Automatic **glass pricing** from supplier price books: per sq ft with minimum billable area; processing per lineal ft (edgework), holes, notches, cutouts, tempering             | B     | Core of every quote                                                                                 | 2     |
| Q2  | Automatic **hardware pricing** from supplier costs                                                                                                                               | B     |                                                                                                     | 2     |
| Q3  | Markup strategies: **cost-plus**, **fixed price**, **target margin**; labour, install fees, shipping, extra line items                                                           | B     | Strategy pattern (§2.4)                                                                             | 2     |
| Q4  | **Live cost / price / margin** while designing, with a **minimum-margin warning**                                                                                                | B     | Engine in 2, designer panel in 3                                                                    | 2/3   |
| Q5  | **Vendor comparison:** price one design against every supplier                                                                                                                   | B     |                                                                                                     | 2     |
| Q6  | **Bulk % price-book updates**                                                                                                                                                    | B     | Produces a new price-book version                                                                   | 2     |
| Q6b | **Per-supplier price-sheet import profiles** (CSV, XLSX, PDF tables): columns, units, transforms, row filters, kind rules, SKU key; **preview diff** before committing a version | B     | Four SYNTHETIC sheets in `fixtures/price-sheets/`. One real profile per supplier when sheets arrive | 2     |
| Q7  | Customer-specific pricing                                                                                                                                                        | B     | Shrunk: **one price level per customer** (e.g. "builder −10%"), no discount-group machinery         | 5     |
| Q8  | **Branded quotes** (logo, cover notes, terms); itemised or summary; control over dimensions, breakdown and terms                                                                 | B     | Branding read at render time (§2.7)                                                                 | 5     |
| Q9  | **Multiple options** per quote; **revisions** with full history; duplicate and adjust                                                                                            | B     | Sent revisions are immutable                                                                        | 5     |
| Q10 | Print-ready **PDF** and an **online quote** link; **QR code**; email; copy link for SMS/WhatsApp                                                                                 | B     |                                                                                                     | 5     |
| Q11 | Quote statuses: Draft, Sent, **Viewed**, Accepted, Lost, Cancelled, Expired; sub-statuses Overdue-for-sending and Follow-up-due                                                  | B     | State machine (§2.5)                                                                                | 5     |
| Q12 | **Online acceptance** with typed name or signature, capturing name, time, IP and user agent, plus notes; diary entry; email notification                                         | B     |                                                                                                     | 5     |
| Q13 | **Automated follow-ups** on open quotes                                                                                                                                          | B     | Shrunk: a fixed reminder job with on/off, day offsets and a template (§4)                           | 9     |
| Q14 | Quote permissions (create, send, override price, discount, finalise)                                                                                                             | X     | Single user (§0.2)                                                                                  | —     |
| Q15 | Quoting from the field on a phone or tablet                                                                                                                                      | B     |                                                                                                     | 8     |
| Q16 | Win/loss, turnaround and quoted-vs-actual reports                                                                                                                                | B     | Win rate of sent quotes, lower-median turnaround, quoted vs actual split (Phase 10 plan)            | 10    |

### 1.3 Jobs, statuses, tasks and dashboard

| #   | Feature                                                                                                                          | Disp. | Reason / note                                                                                                                                                                                                      | Phase |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| J1  | Job = customer + site + **several job items** under one quote/visit; contacts                                                    | B     |                                                                                                                                                                                                                    | 5     |
| J2  | **Automatic statuses** from documents: Measured, Ordered, Awaiting Delivery, Awaiting Install, Awaiting Invoice, Invoice Overdue | B     | A SQL view (§3)                                                                                                                                                                                                    | 6     |
| J3  | **Custom statuses** mixed with the automatic ones                                                                                | B     | Display override only                                                                                                                                                                                              | 6     |
| J4  | **Document statuses** for quote, work order, PO and invoice                                                                      | B     | Quote in 5, others in 6                                                                                                                                                                                            | 5/6   |
| J5  | **Dashboard**                                                                                                                    | B     | Shrunk: one fixed page of cards (quotes to follow up, install-ready, awaiting delivery, overdue POs by vendor, ready to invoice, overdue invoices). Hide and reorder only, stored in `instance_settings.dashboard` | 6     |
| J6  | Tasks with dependencies and reminders                                                                                            | B     | No assignee: every task is the owner's                                                                                                                                                                             | 6     |
| J7  | Work orders, variations, ad-hoc jobs                                                                                             | B     |                                                                                                                                                                                                                    | 6     |
| J8  | Enquiry/lead capture: walk-in, phone, email, and a **public enquiry form** (job type, rough size, photos, contact)               | B     | The enquiry form replaces the configurator (A7) until after go-live. Turnstile plus a rate limit                                                                                                                   | 5     |

### 1.4 Scheduling

| #   | Feature                                                                                    | Disp. | Reason / note                                                                                                                                                      | Phase |
| --- | ------------------------------------------------------------------------------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| S1  | **Drag-and-drop calendar**, day and week, detailed and total-time views, gaps and overlaps | B     | Shrunk: a plain calendar with a lane per crew member (Phase 7 plan). No vehicle lane                                                                               | 7     |
| S2  | Resources                                                                                  | B     | Shrunk: crew members as named, coloured resources with no logins (owner decision, Phase 7). Workshop stations and lead/backup roles are X                          | 7     |
| S3  | Availability and leave                                                                     | B     | Shrunk: blocked time for everyone or one crew member. Workload balancing is X                                                                                      | 7     |
| S4  | **Visit highlighting** (critical tasks or products)                                        | B     |                                                                                                                                                                    | 7     |
| S5  | **Map view, routes, travel-time estimates**, colour-coded days, directions                 | R     | `RoutingService` port with an OpenRouteService adapter and a straight-line fallback (§2.4). Map: MapLibre + OSM raster. Directions: deep link to Google/Apple Maps | 7     |
| S6  | Estimated visit durations and arrival windows                                              | B     |                                                                                                                                                                    | 7     |
| S7  | **Customer confirmations and change notices** by email and SMS                             | B     |                                                                                                                                                                    | 9     |
| S8  | **Material readiness:** warn before scheduling an install whose glass hasn't arrived       | B     | Warn, don't block                                                                                                                                                  | 7     |
| S9  | Calendar sync                                                                              | R     | One tokenised ICS feed in 7. Google two-way sync is D (12)                                                                                                         | 7     |
| S10 | Scheduling reports: quoted vs actual time, reschedule count                                | B     | Booked vs logged minutes of done visits; `visits.reschedule_count` from `0011_reporting`                                                                           | 10    |

### 1.5 Field app

| #   | Feature                                                                               | Disp.   | Reason / note                                                                                            | Phase |
| --- | ------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------- | ----- |
| F1  | **My visits:** addresses, durations, linked quote or work order                       | B (PWA) |                                                                                                          | 8     |
| F2  | **Task-level visit control:** complete, partial, or unsuccessful with a required note | B       |                                                                                                          | 8     |
| F3  | **Clock in/out** against visits and tasks; time logs                                  | B       | Per visit and person (per-task time is a shortcut); editable by the owner; labour feeds job costing      | 8     |
| F4  | Optional location stamp on clock-in; geofenced auto clock-in                          | B / D   | Stamp is B. Geofencing needs native background location: D (12)                                          | 8     |
| F5  | Photos with **tags** (Before, After, Measurements, Show Customer), notes, files       | B       |                                                                                                          | 8     |
| F6  | Record measures (accurate/approximate); create and edit designs on site               | B       | Design editing works online only (S16 below)                                                             | 8     |
| F7  | Create quotes, work orders and customers on site; take **payment and signature**      | B       |                                                                                                          | 8     |
| F8  | **"On my way" SMS** in one click, with an ETA                                         | B       | ETA from `RoutingService`                                                                                | 9     |
| F9  | View installation sheets, picking lists, documents and invoice status                 | B       | No redaction: there is one user                                                                          | 8     |
| F10 | **Offline backup:** printable run sheets and work orders                              | B       | One run sheet per day                                                                                    | 7     |
| F11 | Offline-tolerant changes                                                              | B       | Scoped queue: notes, photos, clock in/out, visit-task outcomes, signatures, each with an idempotency key | 8     |
| F12 | Native iOS/Android apps                                                               | X       | An installable PWA covers it (ADR-006)                                                                   | —     |
| F13 | Standalone shower-measure app and vendor device linking                               | X       | Proprietary vendor ecosystem                                                                             | —     |

### 1.6 Job diary and documents

| #   | Feature                                                                           | Disp. | Reason / note                                                                                                                                                 | Phase |
| --- | --------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| G1  | Append-only **diary timeline:** notes, photos, documents, messages, system events | B     |                                                                                                                                                               | 5     |
| G2  | **Pinned notes** stay visible until actioned                                      | B     |                                                                                                                                                               | 5     |
| G3  | **Search and filters** by type across all jobs                                    | B     | Postgres full-text search                                                                                                                                     | 5     |
| G4  | Audit history                                                                     | B     | Shrunk: audit money and documents only (quote send/revise/accept, invoice, payment, PO send, price-book commit, settings). Everything else shows in the diary | 1/5   |
| G5  | Quote-acceptance record in the diary                                              | B     |                                                                                                                                                               | 5     |
| G6  | SMS and email conversations saved to the diary                                    | B     |                                                                                                                                                               | 9     |
| G7  | **AI-assisted message drafts**                                                    | R     | `LlmDrafter` port to any OpenAI-compatible endpoint, optional. Hidden when unconfigured                                                                       | 9     |
| G8  | Google Drive / Dropbox / OneDrive sync                                            | D     | The `files-data` volume is the source of truth. An optional rclone mirror job later                                                                           | 12    |

### 1.7 Ordering and procurement

| #   | Feature                                                                                                                                                                                                                               | Disp. | Reason / note                                                                                                                  | Phase |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------ | ----- |
| O1  | **POs from approved jobs** without re-entering data                                                                                                                                                                                   | B     |                                                                                                                                | 6     |
| O2  | PO workflow: **draft → self-check checklist → send**                                                                                                                                                                                  | B     | The checklist ("drawings confirmed, no approximate measures") must be ticked before sending. Guards against ordering bad glass | 6     |
| O3  | Order sheets, cut lists, **glass diagrams as PDF and DXF**                                                                                                                                                                            | B     | DXF writer built in 3                                                                                                          | 6     |
| O4  | Hardware **picking lists** and **installation reports** (glass list, hardware list, drawings, plan view)                                                                                                                              | B     |                                                                                                                                | 6     |
| O5  | Track sent / acknowledged / received / outstanding; **expected dates; overdue alerts**                                                                                                                                                | B     |                                                                                                                                | 6     |
| O6  | **Actual costs** for job costing                                                                                                                                                                                                      | B     |                                                                                                                                | 6     |
| O7  | **Reworks:** reorder with the plan attached; fault = supplier, me, or site condition; rework reporting                                                                                                                                | B     |                                                                                                                                | 6     |
| O8  | Supplier performance tracking                                                                                                                                                                                                         | B     | On time, lead days, cost variance and reworks by fault per supplier (Phase 10)                                                 | 10    |
| O9  | DXF export with or without cutouts                                                                                                                                                                                                    | B     | Finished size only. `shortcut: no block size, add it when a fabricator asks`                                                   | 3     |
| O10 | Native exports to fabricator optimisers and ERPs, or configurable CSV export profiles                                                                                                                                                 | X     | Those are the fabricator's tools. The installer emails a PO with PDF + DXF (O3)                                                | —     |
| O11 | DXF **importer** for laser-measure devices (Flexijet, Prodim) and other DXF: LWPOLYLINE with bulges, POLYLINE, LINE, ARC and CIRCLE; units from `$INSUNITS`; layer mapping to outline / holes / cutouts; produces a flat-glass design | B     | The owner wants laser measures to flow straight in. Right after flat-glass                                                     | 5     |
| O12 | Imports from proprietary vendor design tools                                                                                                                                                                                          | X     | Proprietary formats and accounts                                                                                               | —     |
| O13 | Send orders electronically to "connected suppliers"                                                                                                                                                                                   | X     | Needs the vendor's portal on the supplier side. Email PO PDF + DXF instead                                                     | —     |

### 1.8 Invoicing, payments, accounting

| #   | Feature                                                                                                                               | Disp. | Reason / note                                                             | Phase |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------- | ----- |
| I1  | **Quote → invoice in one click:** deposits, progress, final; credit notes; receipts                                                   | B     |                                                                           | 9     |
| I2  | Branded **templates** (itemised/summary; show labour/hardware/glass or totals)                                                        | B     | Reuses the quote presentation; no labour/hardware/glass split yet         | 9     |
| I3  | **Online invoice viewer** with customer-tagged Before/After photos                                                                    | B     | Only `show_customer` photos appear                                        | 9     |
| I4  | **Online payments:** card, saved card, deposits, pay now or later, optional **surcharge**                                             | R     | Stripe Payment Element + ConfirmationToken. Surcharge rules §6 item 6     | 9     |
| I5  | Payments matched to the job; automatic receipts                                                                                       | B     |                                                                           | 9     |
| I6  | Invoice status, **aging 30/60/90**, credit limits, account terms                                                                      | B     | Credit limit is a warning only                                            | 9     |
| I7  | **Automated payment reminders** (email/SMS)                                                                                           | B     | A fixed reminder job (due+1, due+7), see §4                               | 9     |
| I8  | **QuickBooks Online** sync (customers, invoices, payments, credits)                                                                   | D     | `AccountingSync` port; deferred in favour of I13                          | 12    |
| I9  | Xero adapter                                                                                                                          | D     | Same port, only if the owner moves to Xero                                | 12    |
| I10 | MYOB, SAP, Sage, Navision                                                                                                             | X     | Not used in Canada by an installer                                        | —     |
| I11 | Taxes: GST 5% (Alberta) default, configurable tax codes, per-code amounts on invoices                                                 | B     | Half-up rounding per CRA (§2.5). Tax maths exists; tax-code settings in 2 | 2     |
| I12 | Card-present point of sale                                                                                                            | D     | Payment links on a phone cover it. Stripe Terminal if wanted              | 12    |
| I13 | **Accountant export** for a chosen period: GST return summary, sales/invoice list, payments received, credit notes, receivables aging | B     | CSV + PDF, ties to the ledger; [accountant.md](contracts/accountant.md)   | 11    |

### 1.9 Reporting

| #   | Feature                                                                                                                  | Disp. | Reason / note                                                                                                                                                                            | Phase |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| P1  | P&L by job, job type, customer and source; margin estimated vs actual (labour, glass, hardware); job time vs quoted time | B     | Revenue pre-tax net of credit notes; cost = received PO lines + labour; filter by status date (P8)                                                                                       | 10    |
| P2  | Customer reports: lifetime value, payment behaviour, repeat vs one-off                                                   | B     | Lifetime, not per period: value, paid, balance, on-time rate, median days to pay                                                                                                         | 10    |
| P3  | Staff productivity and installer comparison                                                                              | X     | Single user. Job time vs quoted time is in P1                                                                                                                                            | —     |
| P4  | Sales pipeline: conversion by job type and source, revenue forecast, seasonality                                         | B     | Win rate by type and source; forecast = backlog + open pipeline × win rate; months of the period                                                                                         | 10    |
| P5  | **Cash-flow forecast** from invoices, deposits and expected payments                                                     | B     | Inflows only, tax-inclusive, 13 Monday weeks as of a date (Phase 10 plan)                                                                                                                | 10    |
| P6  | Vendor reports, reworks, order history                                                                                   | B     | The Suppliers report; order history is the PO list (CSV)                                                                                                                                 | 10    |
| P7  | Custom reports                                                                                                           | B / D | Shrunk: **CSV export of every report and every list** in 10 (`toCsv`). The whitelisted report builder is D (14), built only if still wanted after a month of using the pre-built reports | 10/14 |
| P8  | Status-date cards                                                                                                        | B     | Dashboard cards in 6, report filters in 10 (`dateBy`)                                                                                                                                    | 6/10  |

### 1.10 Platform

| #   | Feature                                                                                   | Disp. | Reason / note                                                                                                                                               | Phase |
| --- | ----------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| A1  | Sign-in                                                                                   | B     | One owner, argon2id password + optional TOTP (§0.2, §6)                                                                                                     | 1     |
| A2  | Free field users vs office users                                                          | X     | Single user; crew phones get field links to their own visits (ADR-013)                                                                                      | —     |
| A3  | **Workflow automation**                                                                   | B / D | Shrunk: fixed reminder jobs with switches, day offsets and templates (§4). The generic trigger → condition → action engine is D (12)                        | 9     |
| A4  | Email/SMS templates with variables                                                        | B     | `{{variable}}` substitution from a fixed per-template list (no LiquidJS; [comms.md](contracts/comms.md))                                                    | 9     |
| A5  | Email send (SMTP); Gmail/M365 inbound to the diary                                        | B / D | Send in 9. Inbound is D (12)                                                                                                                                | 9     |
| A6  | **SMS via Twilio**, two-way, logged to the diary                                          | B     |                                                                                                                                                             | 9     |
| A7  | **Web configurator** embeddable on the owner's website, price-or-enquiry mode             | D     | There is no website to embed it in yet. The enquiry form (J8) comes first. Later it is a route of `apps/web` reusing the module schemas, not a separate app | 14    |
| A8  | **Stock**                                                                                 | B     | Shrunk: `hardware_items.on_hand` + `reorder_point`. Receiving a SKU PO line adds, "Use from stock" subtracts (idempotent), one card. No movement ledger     | 11    |
| A9  | Keyboard shortcuts                                                                        | B     |                                                                                                                                                             | 5     |
| A10 | Built-in help (F1)                                                                        | D     | Markdown docs in the app, later                                                                                                                             | 12    |
| A11 | Security: TLS, least privilege, activity log, encrypted offsite backups, strong passwords | B     | §6                                                                                                                                                          | 1/13  |
| A12 | Daily backups and disaster-recovery restore                                               | B     | §8                                                                                                                                                          | 13    |

### 1.11 Explicitly not built

The fabricator portal and the commercial product's tiers. Native fabricator-software exports and proprietary design-tool imports (O10, O12). Direct electronic ordering (O13). Payment processors other than Stripe, and AU/enterprise accounting (I10). Native apps (F12, F13). Multi-branch. Any of the commercial product's branding, text, imagery or code.

---

## 2. Architecture

### 2.1 Repository layout and dependency rules

```
openglazier/
├── apps/
│   ├── api/                 # Fastify 5 HTTP API + pg-boss workers + CpuPool (one process, ROLE switch)
│   └── web/                 # React SPA + PWA: office, field and public portal routes
├── packages/
│   ├── core/                # pure; folders: units/ geometry/ design-engine/ design-modules/
│   ├── pricing/             # pure; price books, strategies, tax, import engine
│   ├── render/              # pure; folders: scene3d/ drawings/ dxf/
│   ├── documents/           # pure; HTML templates (quote, WO, PO, invoice, install report, run sheet)
│   ├── contracts/           # zod DTO schemas shared by api and web
│   └── tsconfig/ eslint-config/
├── infra/
│   ├── compose/             # dev only: a local Postgres 16 for running the app on the dev box
│   ├── caddy/Caddyfile      # used by the image and by the e2e-real stack
│   ├── image/               # the all-in-one image (ADR-012)
│   │   ├── Dockerfile prune.sh size.sh
│   │   └── rootfs/
│   │       ├── etc/s6-overlay/s6-rc.d/   # init-data, postgres, migrate, app, caddy, user
│   │       ├── usr/local/lib/og/         # env.sh, init-data, migrate, db-ensure.sql
│   │       └── usr/local/bin/            # openglazier, og-migrate, og-backup, og-restore
│   └── scripts/             # og-host.sh, smoke.sh, bootstrap-vps.sh
├── fixtures/price-sheets/   # SYNTHETIC supplier sheets (never edited; add new files beside them)
└── docs/                    # spec.md, roadmap.md, plans/, adr/, contracts/
```

Builds and typechecks use `pnpm -r`. Packages are imported by folder, e.g. `@openglazier/core/units`.

**Dependency rules**, enforced by dependency-cruiser in CI:

- `packages/*` never import `apps/*`. Apps never import each other.
- Inside `core`, by folder: `units` → nothing. `geometry` → `units`. `design-engine` → `geometry`, `units`. `design-modules` → `design-engine` and below.
- `pricing` → `core`, `contracts`. `render` → `core`. `documents` → `core`, `pricing`, `render`, `contracts`. `contracts` → `core/units`.
- Pure packages (`core`, `pricing`, `render`, `documents`) import no Node core modules and declare every dependency they use (`no-phantom-deps`).
- In `apps/api/src/modules/<context>/`:
  - **Full layering** (`domain/`, `application/`, `infrastructure/`, `interface/`) only in `sales`, `billing`, `procurement` and `design`. `domain/` imports no framework, Prisma or `shared/infrastructure`.
  - **CRUD contexts** (`account`, `crm`, `catalog`, `diary`, `scheduling`, `comms`, `reporting`, `integrations`) use `routes.ts` + `service.ts`, with Prisma directly.
  - A context imports another context only through its `index.ts`.
- Route files never import `@openglazier/core/design-modules`; solving goes through the `CpuPool` (§4).

### 2.2 Runtime and deployment

Production is **one Docker container** (ADR-012): the amd64 image `ghcr.io/joeglenn/openglazier`, built on `debian:trixie-slim`. Inside it, s6-overlay runs two oneshots (`init-data`: `/data` layout, the volume lock, secrets, `initdb`; `migrate`: `og-migrate`, §8.3) and three long-running services:

| s6 service | What it runs                                                                                                         | Notes                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `postgres` | Postgres 16, the only stateful store: data, pg-boss jobs, sessions                                                   | Listens on the Unix socket `/run/postgresql` only: no TCP listener                      |
| `app`      | One Node 22 process: Fastify HTTP + pg-boss workers + one Piscina `CpuPool` + a headless-Chromium page pool for PDFs | `ROLE=all` (default). `ROLE=web` / `ROLE=worker` stays as a switch, unused in the image |
| `caddy`    | TLS (on-demand, §2.7), reverse proxy to the app for `/api/*`, and `file_server` for the built SPA                    | `try_files {path} /index.html`                                                          |

- **One volume, `/data`:** `pgdata/`, `files/` (the `ObjectStorage` fs root, ADR-010), `caddy/` (certificates), `backups/` and `config/`.
- **First run:** `docker run -d --name openglazier -p 80:80 -p 443:443 -v openglazier:/data ghcr.io/joeglenn/openglazier:latest`, then open the address and follow the setup wizard (§2.7). On a public VPS, use `--network host` instead of `-p` (§6 item 3).
- **Secrets:** the database password is always generated on first boot into `/data/config/db-password` (mode 0600) and set on the role on every boot; it never leaves the container. `APP_ENCRYPTION_KEY` is generated the same way, unless env supplies one on a volume without a key file: then that value is written to the file once. After that, an env value must match the file or the container refuses to start.
- **Chromium** is Debian's security-supported `chromium-headless-shell` package. It runs with `CHROMIUM_NO_SANDBOX=1` (JavaScript off, only our escaped templates, as the unprivileged `og` user) so the plain `docker run` works under Docker's default seccomp profile; `-e CHROMIUM_NO_SANDBOX=0 --security-opt seccomp=unconfined` turns the sandbox back on.
- **Before a domain is set** there is no HTTPS: the owner reaches the setup wizard over a private address (an SSH tunnel to `127.0.0.1:80`, which is a secure context, the tailnet or the LAN). Public HTTP gets 308 to an HTTPS that refuses every name (§2.7).
- **Healthcheck:** the image's `HEALTHCHECK` calls `/readyz`.
- Uptime Kuma runs **off-box** on a separate always-on machine (§8.4).

**Dev and test** don't use the image. Tests use Testcontainers Postgres. On the dev box, `infra/compose` starts only a local Postgres. The app runs with `node`, and the SPA runs with Vite, which proxies `/api` to the app.

RAM on the VPS: Postgres about 1 GB, the app about 1 GB, Chromium 0.3–0.6 GB, Caddy under 0.1 GB. That is about 2.5–3 GB of 8 GB.

### 2.3 Bounded contexts (`apps/api/src/modules/`)

| Context        | Owns                                                                                                               | Style       |
| -------------- | ------------------------------------------------------------------------------------------------------------------ | ----------- |
| `account`      | owner user, sessions, login attempts, company profile, instance settings, numbering, tax codes                     | CRUD        |
| `crm`          | customers, contacts, sites, leads, public enquiry form                                                             | CRUD        |
| `catalog`      | suppliers, glass products, hardware, cutouts, styles, price books, import profiles and runs                        | CRUD        |
| `design`       | designs (input + solved snapshot), templates, panel library, design rules                                          | Full layers |
| `sales`        | jobs, job items, tasks, custom statuses, quotes (revisions, options, lines), acceptances, portal tokens for quotes | Full layers |
| `scheduling`   | crew members, blocked time, visits, visit tasks, time logs, ICS feed                                               | CRUD        |
| `field`        | field routes (`/api/field/*`), the offline visit bundle, crew device links (ADR-013)                               | CRUD        |
| `diary`        | diary entries, attachments, pins, search                                                                           | CRUD        |
| `procurement`  | purchase orders, receipts, reworks, stock counts                                                                   | Full layers |
| `billing`      | invoices, payments, credit notes, payment links, invoice portal view                                               | Full layers |
| `comms`        | message templates, messages, reminder jobs                                                                         | CRUD        |
| `reporting`    | report views, CSV export, dashboard cards                                                                          | CRUD        |
| `integrations` | QBO connection, sync mappings, webhook events                                                                      | CRUD        |

### 2.4 Patterns (where and why)

| Pattern                           | Where                                                                                                                                                                                                                   | Why                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Ports and adapters                | External edges only: `PaymentGateway`, `SmsGateway`, `MailTransport`, `AccountingSync`, `RoutingService`, `ObjectStorage`, `PdfRenderer` (headless-Chromium adapter), `LlmDrafter`, `JobQueue`, `BackupTarget` (restic) | Swap Stripe/Twilio/QBO without touching the domain; in-memory fakes for tests |
| Unit of work                      | `prisma.$transaction(tx => …)`, `tx` passed down; jobs are sent with the same `tx` (§4)                                                                                                                                 | A job exists only if the business write commits                               |
| Explicit state machines           | Quote, PO, invoice, visit, task (`transition()` in `apps/api/src/shared/domain/state-machine.ts`)                                                                                                                       | Illegal transitions are impossible                                            |
| Strategy                          | Pricing (`costPlus`, `fixedPrice`, `targetMargin`), minimum billable area                                                                                                                                               | Chosen per product or customer                                                |
| Specification                     | Design validation only: an array of rule functions returning diagnostics                                                                                                                                                | Composable, each rule testable alone                                          |
| Registry                          | `DesignModuleRegistry` only (a const map of module id → module)                                                                                                                                                         | Adding a designer touches no core code                                        |
| Adapter + anti-corruption mapping | QBO, Stripe, Twilio payloads ↔ domain                                                                                                                                                                                   | External models never leak inward                                             |
| Timeout + retry                   | `fetch` with `AbortSignal.timeout(10_000)`; pg-boss backoff for queued calls; one retry on 429/5xx honouring `Retry-After` for in-request calls                                                                         | Enough at a few calls an hour. No circuit breaker                             |
| Idempotency keys                  | Webhooks (provider event id), payment creation, offline field mutations                                                                                                                                                 | Exactly-once effects over at-least-once delivery                              |
| Optimistic `version`              | Every editable aggregate                                                                                                                                                                                                | Conflict message: "changed on another device"                                 |
| Value objects                     | `Length`, `Money`, `EmailAddress`, `PhoneE164`, `Address`                                                                                                                                                               | Unit and rounding bugs caught at the type level                               |
| Composition for documents         | `layout(branding, body)` plus one template function per document                                                                                                                                                        | Shared branding without inheritance hooks                                     |

`RoutingService` adapters: **OpenRouteService** (free tier, results cached per origin, destination and hour), and a **straight-line fallback** (great-circle distance × 1.35 at 50 km/h) used when the API key is missing or the call fails.

### 2.5 Core primitives

These live in `packages/core/src/units/` and `packages/pricing/src/tax.ts`.

- **Length:** an integer count of **ticks of 1/8128 inch** (3.125 µm). `TICKS_PER_INCH = 8128`, `TICKS_PER_MM = 320`. Every 1/64" (127 ticks) and every whole mm (320 ticks) is exact. Areas in ticks² stay exact while they are ≤ 2^53, which is any rectangle up to about 973 ft × 973 ft, so areas and cross products are exact in a JS `number`. Stored as Postgres `integer`/`bigint` columns named `*_ticks`. JSON form: a number.
  - Rounding rules (ADR-004): `parseLength` rounds decimals half-up and rejects inexact fractions (1/3, 1/128). Display of a **measured** length uses `nearest` (ties away from zero) to 1/16 (or 1/32, 1/64). A **cut size** on drawings, cut lists and POs uses `down` (toward zero), so glass is never cut oversize. `Length.inches` rejects negative parts; callers use `.neg()`.
- **Money:** integer cents (`bigint`), **CAD only** (`shortcut: CAD only, add currency when a USD customer appears`). Every multiplication by a rate rounds **half-up on the magnitude**, as CRA RC4022 requires. JSON form: `{ "cents": "<string>" }`.
- **Tax:** `computeTax(lines, policy)` returns `TaxBreakdown { byCode: Map<taxCodeId, Money>, total }`, so invoices show GST separately and QBO gets one amount per code. Duplicate codes on one line are rejected. Per-line and per-invoice policies are both supported. GST 5% on $123.45 = $6.17.
- **State machine:** `transition(table, from, event)` uses own-property lookup, so `constructor` or an unknown state throws `IllegalTransitionError` (409), never a `TypeError`.

### 2.6 Design engine

A **pure function**, with no I/O, clock or randomness, so it is deterministic and snapshot-testable. The same code runs in a browser Web Worker for live design and in the server `CpuPool` for the authoritative solve on save.

```ts
// packages/core/src/design-engine/spi.ts
export interface DesignModule<I> {
  readonly id: ModuleId; // 'test-panel' | 'shower' | 'flat-glass' | 'entrance' | 'railing'
  readonly version: number; // bump when solve() output changes; stored with each snapshot
  readonly inputSchema: z.ZodType<I>;
  templates(): readonly Template<I>[];
  solve(input: I, ctx: SolveContext): DesignResult;
}
export interface SolveContext {
  readonly rules: RuleSet; // deductions, gaps, placement, validation thresholds (user-edited)
  readonly catalog: CatalogSnapshot; // glass + hardware with geometry metadata (immutable copy)
  readonly units: 'imperial' | 'metric';
}
export interface DesignResult {
  readonly panels: readonly Panel[]; // shape (outer + holes) + glass spec + edgework per edge + features
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[]; // { severity: 'error'|'warning'|'info', code, message, target }
  readonly scene: SceneGraph; // neutral 3D description for render/scene3d
  readonly plan: PlanView; // top-down layout for the install report
}
```

Rule kinds, edited in Settings → Design rules and stored as versioned JSON validated by zod:

- **DeductionRule:** junction type × hardware → gap in ticks (wall↔glass, hinge side, door↔panel, under door, slider overlap).
- **PlacementRule:** hardware count by panel height/width thresholds, plus edge offsets.
- **ValidationRule** (Specification). Seeded defaults, every threshold editable:
  - hole edge to glass edge ≥ max(¼", 2 × thickness);
  - hole diameter ≥ thickness;
  - notch inside radius ≥ configured minimum;
  - door weight ≤ hinge-pair rating (glass 2.5 g/cm³ × volume, computed in `bigint`);
  - panel size ≤ tempering-oven limits;
  - glass-wall measures sum to the wall width minus clearances;
  - mandatory measures present.
- **Out of square:** the user enters top/middle/bottom widths and left/right heights. When the bow is within the hardware tolerance the solver uses the minimum width as a straight cut; otherwise it produces a shaped panel. Top-line levelling aligns panel tops on an out-of-level floor.

Geometry: `clipper2-js` with integer coordinates (ticks) for offsets and booleans, plus our own polygon and arc helpers. Arcs keep their bulge values in the canonical form, so DXF output has true arcs; they are tessellated only for rendering. Phase 3 pins with a test that clipper2 results on 120" panels are exact.

### 2.7 Post-install configuration (domain and company, no rebuild)

Nothing about the company or the domain is baked into images, env or build output. The contract is [`contracts/auth-setup.md`](contracts/auth-setup.md); this section is the summary.

- **First-run wizard.** With no owner in the DB, the SPA routes to `/setup`. The setup token is printed in the app log, and `openglazier setup-token` prints it again. The wizard takes the owner email and password, then optional company details (name, logo, address, phone, GST number), units (imperial default), timezone (`America/Edmonton`) and an optional domain. Currency is always CAD.
- **Base URL:** `instance_settings.public_base_url` is used only for absolute links (portal, email, SMS, QR codes, ICS). Everything else is relative, so the app works on the tailnet name, a LAN IP and the final domain at the same time.
- **Domain from the UI, automatic TLS.** Caddy runs on-demand TLS. Its `ask` endpoint `GET /internal/tls-allowed?domain=…` is reachable only from inside the container (the app listens on `127.0.0.1:3000`; Caddy proxies only `/api/*`) and returns 200 only for the saved domain (lowercase, trailing dot removed, no automatic `www.`). Settings → Domain checks DNS (pass/fail hint), saves the domain and switches `public_base_url` to `https://<domain>`. The first HTTPS request issues the certificate. Changing the domain later works the same way, and Settings offers to regenerate links and QR codes on unsent documents.
- **Plain HTTP** is served only to private and tailnet clients (RFC 1918, the RFC 6598 shared/tailnet range, loopback). Every other HTTP request gets `308` to HTTPS, and HTTPS responses carry `Strict-Transport-Security: max-age=31536000`.
- **CLI:** `openglazier setup-token` and `openglazier reset-password`. Domain and company changes go through Settings.

---

## 3. Data model

Prisma, Postgres 16. Every table has `id uuid` (v7), `created_at`, `updated_at`, `version int` and `created_by` (nullable, the owner's id) unless noted. Lengths are `*_ticks` integers, money is `*_cents` bigint. Abbreviated:

```
-- account
users(email uniq, password_hash, totp_secret_enc?, totp_enabled, totp_last_step?, singleton bool default true uniq check(singleton))  -- exactly one row
sessions(id_hash uniq, user_id, created_at, last_seen_at, expires_at, ip, user_agent)                                             -- no version/created_by
login_attempts(key /* ip or email */, window_start, count)                                                                        -- lockout counters
company_profile(name?, logo_key?, address?, phone?, email?, gst_number?, default_terms, units='imperial', timezone='America/Edmonton')
instance_settings(public_base_url?, domain?, setup_completed_at?, setup_token_hash, dashboard jsonb, reminders jsonb, billing jsonb)
numbering_sequences(kind uniq, prefix, next)                                                                                      -- next(tx, kind), gapless
tax_codes(code uniq, name, rate_bp, active)
audit_log(actor_id?, action, entity, entity_id, diff jsonb, ip, at)                                                               -- money and documents only (G4)
idempotency_keys(key uniq, request_hash, response jsonb, expires_at)

-- crm
customers(name, type, email, phone_e164, billing_address, province, terms_days, credit_limit_cents?, price_level_bp?, notes, stripe_customer_id? uniq, reminders_opt_out)
sites(customer_id, address, lat?, lng?, access_notes)
leads(source enum[walk_in,phone,email,web_form], customer_id?, payload jsonb, status)

-- catalog
suppliers(name, email_orders, kind enum[glass,hardware,both], lead_days)
glass_products(supplier_id, glass_type, thickness_ticks, tempered, laminated, low_iron, igu_spec jsonb?)
hardware_items(supplier_id?, sku, name, finish, geometry jsonb, weight_rating_g?, on_hand int default 0, reorder_point int?)
hardware_styles(name, module_id, mapping jsonb)
cutout_defs(name, shape jsonb, template_diagram_key?)
price_books(supplier_id, version, status enum[draft,active,retired], effective_from, source_import_run_id?)
price_book_lines(price_book_id, target_kind, target_key, unit enum[sqft,linft,each,hour], cost_cents, min_qty?)
import_profiles(supplier_id, version, profile jsonb)
import_runs(profile_id, file_key, status enum[previewed,committed,discarded], summary jsonb, diff jsonb)

-- design
design_rules(module_id, version, rules jsonb, active)
designs(job_item_id?, module_id, module_version, input jsonb, result jsonb, result_hash, rules_version)
templates(module_id, name, input jsonb)
panel_library(name, panel jsonb)

-- sales
jobs(number uniq, customer_id, site_id, title, custom_status_id?, location?, closed_at?)
job_items(job_id, design_id?, category, description, qty)
tasks(job_id, visit_id?, job_item_id?, title, due_at?, status, depends_on uuid[])
custom_statuses(name, color, sort)
quotes(job_id, number uniq, status, current_revision_id, sent_at?, viewed_at?, expires_at?)
quote_revisions(quote_id, rev_no, snapshot jsonb /* immutable once sent */, totals jsonb, price_book_versions jsonb)
quote_options(revision_id, label, is_selected) → line_items(option_id, job_item_id?, kind, qty, unit_price_cents, cost_cents, tax_code, design_summary jsonb /* costByKind, labourMinutes per unit */)
acceptances(quote_revision_id, option_id, name, signature_key?, ip, user_agent, accepted_at, notes)
portal_tokens(token_hash uniq, subject_kind, subject_id, expires_at, revoked_at?, last_viewed_at?)

-- scheduling
crew_members(name uniq, color, active)                                                                                            -- resources, no logins
blocked_time(crew_member_id?, starts_at, ends_at, reason)                                                                         -- null crew = everyone
visits(work_order_id, starts_at, ends_at, arrival_window_minutes, crew_member_ids uuid[], status, highlight, notes, confirmed_at?, change_request?, reschedule_count) -- kind = the WO's
visit_tasks(visit_id, job_item_id?, title, outcome enum[pending,complete,partial,unsuccessful], outcome_note?)
time_logs(visit_id, crew_member_id? /* null = owner */, clock_in, clock_out?, lat?, lng?, source)  -- id from the client
field_devices(crew_member_id, token_hash uniq, label, last_seen_at?, expires_at, revoked_at?)    -- ADR-013

-- diary
diary_entries(job_id, kind enum[note,photo,file,email,sms,system,acceptance,payment], body, pinned, tags text[], tsv tsvector)
attachments(diary_entry_id, object_key, mime, bytes, tags enum[before,after,measurement,show_customer][])

-- procurement
purchase_orders(job_id?, supplier_id, number uniq, status, self_check jsonb?, expected_at?, sent_at?)
po_lines(po_id, job_item_id?, description, qty, cost_cents, actual_cost_cents?, received_qty)
reworks(po_line_id, fault enum[supplier,me,site_condition], reason, replacement_po_id?)

-- billing (0010; status, balances and the ledger are views over these append-only rows)
invoices(job_id, customer_id, kind enum[deposit,progress,final,credit], number? uniq, quote_revision_id?, option_id?, percent_bp?, credited_invoice_id?,
         presentation jsonb, terms, notes, due_on?, issued_on?, overdue_at?, issued_at?, snapshot jsonb?, subtotal_cents, tax_cents, total_cents)  -- frozen once issued (trigger)
invoice_lines(invoice_id, sort, description, qty, unit_price_cents, amount_cents, tax_code_ids uuid[], source_invoice_id?, job_item_id?, dimensions jsonb)
invoice_tax_lines(invoice_id, tax_code_id, code, name, rate_bp, taxable_cents, tax_cents, uniq(invoice_id, tax_code_id))
payments(invoice_id, provider, provider_ref? uniq, method, amount_cents, surcharge_cents, card_brand?, card_last4?, card_funding?, received_at, received_on, reference)  -- append-only
refunds(payment_id, provider_ref? uniq, amount_cents, surcharge_cents, refunded_at, refunded_on, reason)                                                            -- append-only

-- comms and integrations
message_templates(channel, key, subject?, body, uniq(channel, key))  -- the owner's overrides only; defaults live in code
messages(direction, channel, template?, job_id?, customer_id?, to, from, subject?, body, status, provider_ref?, error?, queue_job_id? uniq, sent_at?)
reminders_sent(subject_kind, subject_id, key, sent_at, uniq(subject_kind, subject_id, key))  -- no version/created_by
integration_connections(provider, tokens_enc, realm_id?, status) / sync_mappings(provider, entity, local_id, remote_id)
webhook_events(provider, event_id, type, received_at, uniq(provider, event_id))

-- jobs queue: the `pgboss` schema, created and migrated by pg-boss itself
```

There is no outbox table (pg-boss jobs are inserted in the business transaction, §4), no roles or permissions, no assignees, no staff logins (crew members are resources only), and no dashboards or report-definition tables.

**Derived job status** is not stored. A view `v_job_progress` computes flags from documents (accepted quote, measure visit done, POs sent, all PO lines received, install done, invoiced, paid or overdue). The automatic status is the first matching flag in an ordered list. Custom statuses override it for display only. Reports are plain SQL views: `v_job_facts`, `v_report_jobs`, `v_report_quotes`, `v_report_pos` and `v_report_visits` (`0011_reporting`) return raw cents, minutes and instants; money sums, margins, rates and medians are computed in `packages/pricing/src/reports.ts`.

---

## 4. Concurrency and threading

| Where                                                                                                 | Mechanism                                                                                                                                                                                               | Limits                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP                                                                                                  | Node event loop, I/O only. No CPU work on the loop (dependency-cruiser rule, §2.1)                                                                                                                      | —                                                                                                                                            |
| Live design in the browser                                                                            | **Dedicated Web Worker + Comlink** running `core/design-modules`; input debounced 50 ms; stale results dropped by a rising request id                                                                   | The UI thread only renders three.js                                                                                                          |
| Authoritative solve on save, DXF write, SVG drawings, XLSX/PDF sheet parsing                          | **One Piscina `CpuPool`** in the app process                                                                                                                                                            | `maxThreads` from `CPU_POOL_THREADS` (default 2), `idleTimeout 30 s`, per-task timeout 5 s → `CpuTimeoutError`                               |
| Images (rotate, strip EXIF GPS, thumbnails)                                                           | `sharp` (libvips' own thread pool) inside the `media` job                                                                                                                                               | `sharp.concurrency(2)`, job concurrency 2                                                                                                    |
| Background jobs                                                                                       | **pg-boss** in Postgres. `boss.send(queue, data, { db })` runs inside the business transaction, so a job exists only if the write commits                                                               | Polling about 2 s                                                                                                                            |
| Queue `pdf`                                                                                           | pg-boss worker → `PdfRenderer`: **headless Chromium** via `puppeteer-core` and the image's `chromium` package, JavaScript disabled, a **pool of 1–2 pages** reused across jobs (`PDF_PAGES`, default 2) | concurrency = page-pool size, 30 s timeout, 3 retries, exponential backoff from 2 s; the browser restarts after a crash or every 200 renders |
| Queue `media`                                                                                         | pg-boss worker                                                                                                                                                                                          | concurrency 2                                                                                                                                |
| Queue `email`                                                                                         | pg-boss worker                                                                                                                                                                                          | concurrency 2, 5 retries                                                                                                                     |
| Queue `sms`                                                                                           | pg-boss worker                                                                                                                                                                                          | concurrency 1 and a 1 s gap between sends (Twilio long code ≈ 1 msg/s)                                                                       |
| Queue `sync` (QBO)                                                                                    | pg-boss worker                                                                                                                                                                                          | concurrency 1, 5 retries                                                                                                                     |
| Reminders (quote follow-up 3/7 days, payment due+1/+7, overdue-for-sending, appointment confirmation) | One pg-boss **cron** sweep every 15 min reads document state from the DB and sends each due reminder once (a unique `reminders_sent` row inserted with the job in one transaction)                      | Restores from backup lose nothing: state is in Postgres                                                                                      |
| Housekeeping                                                                                          | pg-boss cron: expired sessions and idempotency keys (hourly), ops check (§8.4, every 15 min), nightly backup and restic upload (§8.2)                                                                   | —                                                                                                                                            |
| Database                                                                                              | Prisma pool `connection_limit=10`; pg-boss pool `max=4`; Postgres `max_connections=40`                                                                                                                  | —                                                                                                                                            |

Every job handler is idempotent (delivery is at-least-once). If `send({ db })` cannot share a Prisma transaction, the Phase 1 spike falls back to a tiny `job_outbox` table written in the transaction and drained into pg-boss by one loop in the app process (`plans/phase-01-platform.md`, Task 5). Callers use the same `JobQueue.send(tx, …)` either way.

**Graceful shutdown** on SIGTERM: stop accepting HTTP, `boss.stop({ graceful: true, timeout: 25_000 })`, `pool.destroy()`, then `prisma.$disconnect()`. The browser closes in the same step as the pool. The image sets s6's service timeout to 30 s, and `docker stop` should use `-t 35`.

---

## 5. Error handling

1. **Two styles only.** The design engine returns `diagnostics[]`: errors block finalising and ordering, warnings don't. Everything else throws typed `AppError` subclasses from `apps/api/src/shared/errors.ts`. There is no `Result` type.
   - `DomainError(code)` → 422 (409 for `IllegalTransitionError`). `NotFoundError` → 404. `ValidationError` (zod issues) → 400. `UnauthorizedError` → 401. `ForbiddenError(code)` → 403, used for `INVALID_SETUP_TOKEN` and `HTTPS_REQUIRED`, never for permissions. `ConflictError` (stale `version`, `ALREADY_CONFIGURED`) → 409. `ExternalServiceError(provider, retriable)` → 502/503.
   - Framework errors that already carry a 4xx status (malformed JSON, body too large) keep that status with a generic detail.
   - Anything else is a bug: 500, logged with its stack, generic message to the client.
2. **problem+json:** Fastify's `setErrorHandler` calls `toProblemDetails(err, traceId)` and returns RFC 9457 `{ type, title, status, detail, code, traceId, errors[] }`. The web client has one `ApiError` class and one mapper, so zod field errors land on the right inputs.
3. **Optimistic concurrency:** `UPDATE … WHERE id = ? AND version = ?`. On conflict the UI says "changed on another device" and offers reload.
4. **Idempotency:** an `Idempotency-Key` header on POSTs that create payments and invoices, stored 24 h, and on every field write, stored 30 days (a phone can stay offline for days). Webhooks dedupe on `(provider, event_id)`.
5. **Failed jobs:** after the last retry a job stays `failed` in `pgboss.job`. Settings → Failed jobs lists them with retry and discard. A failed customer message also adds a diary entry ("SMS to customer failed: …"), so nothing fails silently.
6. **External calls:** `fetch` with a 10 s timeout. In-request calls retry once on 429/5xx, honouring `Retry-After`. Queued calls use pg-boss backoff.
7. **Webhooks:** verify the Stripe signature and `X-Twilio-Signature`; reject events older than 5 minutes and log them.
8. **Frontend:** an error boundary per route; TanStack Query retries GETs twice; an offline banner; the field queue shows per-item sync status with a manual retry.
9. **Logs:** pino JSON with a `traceId` that travels HTTP → job data → handler, with secrets, tokens and card data redacted. `/healthz` is liveness. `/readyz` checks `db`, `storage` and `pdf` (Chromium can open a page).

---

## 6. Security

1. **Owner auth** follows [`contracts/auth-setup.md`](contracts/auth-setup.md) v1.1: argon2id, optional TOTP (a used time step is rejected on replay), login lockout counters in `login_attempts`, `reset-password` CLI.
2. **Sessions** live in the `sessions` table (only the hash of the id is stored). Cookie `og_session`: httpOnly, SameSite=Lax, `Secure` whenever the request arrived over HTTPS. `X-Forwarded-Proto` is trusted only from Caddy. CSRF: `og_csrf` cookie + `x-csrf-token` header on every non-GET request; the two pre-session routes check `Origin`.
3. **Plain HTTP** only for private/tailnet clients; a plain-HTTP login from any other address gets `403 HTTPS_REQUIRED`. Public HTTP → 308 to HTTPS, plus HSTS (§2.7). The private list is the `PLAIN_HTTP_CLIENTS` setting (default RFC 1918, the RFC 6598 range, loopback). Inside the container, Postgres has no TCP listener (Unix socket only) and Caddy's admin API is off (`admin off`), so only the app on `127.0.0.1:3000` and Caddy on 80/443 listen; the droplet has no untrusted local users. This only works if Caddy sees the real client address. Docker's userland proxy (for example, IPv6 forwarded into an IPv4-only container) rewrites a public client to the private bridge gateway, which would bypass the rule. So on the VPS the container runs with **`--network host`** (ADR-012). Publishing with `-p` is supported only with `"userland-proxy": false` and `"ip6tables": true` in the Docker daemon config. The Phase 13 smoke test checks that `curl -I http://<domain>` from outside returns 308 over **both IPv4 and IPv6**.
4. **Route protection:** one Fastify `onRequest` hook authenticates everything except an explicit public allowlist (setup while unconfigured, login, portal, webhooks, `/healthz`, `/readyz`). A route-table test fails CI if a route becomes public by accident.
5. **Portal links:** 32-byte random tokens, stored hashed, with expiry and revocation, scoped to one document. PII appears only after the token check.
6. **Card surcharge** (I4): off by default. When on, it applies **only** when Stripe reports `card.funding === 'credit'`: never debit or prepaid, and never for a Quebec billing address. It is capped at a configured maximum (default 2.4%, and the setting cannot exceed 2.4%). The amount is shown before the customer confirms. Tests pin: debit → 0, prepaid → 0, credit at 3% configured → 2.4%, Quebec → 0, disabled → 0.
7. **Secrets:** OAuth tokens and Stripe/Twilio keys are encrypted at rest with AES-256-GCM. The key is `APP_ENCRYPTION_KEY`, from env or generated on first boot into `/data/config` (§2.2). The app refuses to start unless it is 32 bytes.
8. **Uploads:** MIME sniffing, 25 MB limit, EXIF GPS stripped from customer-visible photos. Logos are PNG/JPEG only (no SVG). Files are served through short-lived HMAC-signed routes with `Content-Security-Policy: sandbox`.
9. **Audit log** (append-only): money and documents only (G4).
10. **VPS:** SSH keys only, UFW 22/80/443, fail2ban, unattended upgrades. Postgres listens only inside the container and is never published. Chromium runs with JavaScript disabled and renders only our own templates.
11. **CI:** `pnpm audit` and a Trivy image scan on every PR. Trivy runs as a digest-pinned container, never through its GitHub actions. A ZAP baseline scan runs nightly in GitHub Actions against the freshly built image, not as a PR gate.

---

## 7. Testing strategy

- **Coverage:** 90% lines and branches on `packages/core` and `packages/pricing` (money and glass sizes). The api has no percentage; each risky behaviour gets a **named test** in the task that builds it.
- **Property tests** (fast-check): `area(rect(w, h))` is exact for w, h ≤ 120"; sell ≥ cost under cost-plus; deductions never produce negative panel sizes; parse → format round-trips.
- **Golden tests:** each designer template stores its solve JSON, SVG and DXF. Changing a golden requires bumping `module.version`, which a test asserts.
- **Real-world fixtures:** 10 of the owner's past jobs (measures, the sizes his fabricator cut, the invoice total) become acceptance tests within ±1/32". `TODO(real-data)` until they arrive.
- **Integration:** Testcontainers Postgres 16. Stripe, Twilio, OpenRouteService and the PDF renderer sit behind ports with in-memory fakes; one contract test per adapter runs nightly against sandbox or test mode.
- **E2E** (Playwright):
  1. Design a shower → quote → send → portal accept → deposit (Stripe test card) → PO → receive → schedule install → field completes tasks with photos → final invoice → paid → the accountant export lists it.
  2. Offline field sync: note + photo + clock-out queued offline sync exactly once on reconnect.
  3. Transport: login over plain HTTP from a tailnet address → `GET /api/auth/me` 200; the same over HTTPS sets a `Secure` cookie; `curl -I http://<domain>` from a public address → 308.
  - Performance check inside the suite: design save p95 < 300 ms with the seeded catalogue (no load test; there is one user).
- **Static checks:** dependency-cruiser (§2.1), TS strict flags, and an ESLint rule banning `parseFloat`, `Number.prototype.toFixed` and `Math.round` on money in `packages/pricing` and `apps/api/src/modules/billing`.
- **Image smoke test** (Phase 13): `docker run` on a clean host → setup wizard → `/readyz` 200; stop, recreate on the same volume → the data and the login survive.
- **Gate:** `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck`, plus `pnpm -w build` in CI.

---

## 8. Operations

### 8.1 Hosting

DigitalOcean `tor1`, 4 vCPU / 8 GB / 160 GB, Ubuntu 24.04+ with Docker. On the VPS the container runs with `--network host`, so Caddy binds public 80/443 (on-demand TLS needs them) and sees real client addresses over IPv4 and IPv6 (§6 item 3). On the dev box it can publish `127.0.0.1:8640:80` for LAN/tailnet testing. Email goes through a transactional provider with SPF, DKIM and DMARC.

### 8.2 Backups and restore

- A nightly pg-boss cron in the app runs `og-backup`: a verified `pg_dump -Fc -Z0` (data, pg-boss jobs and sessions are all in it) to `/data/backups`.
- It then runs **restic** from inside the container, backing up `/data/backups`, `/data/files` and `/data/config` (so **the encryption key travels with the data**) to an encrypted offsite repository: Backblaze B2 through its S3-compatible API, or another machine of the owner's over a VPN.
- The repository, password and provider keys come **from env only** (`RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, through the host's `--env-file`). The restic password stays off the box. `shortcut: backup settings from env, add a sealed Settings form if the owner wants to paste keys in the UI`.
- Status is three plain files in `/data/backups/.status/` (`last-dump`, `last-offsite`, `last-error`; [`contracts/ops.md`](contracts/ops.md)). Settings → Backups shows it read-only and has "Back up now".
- Retention: 7 daily, 4 weekly, 12 monthly. Local dumps keep the last 7.
- **Restore** runs only on a stopped volume, as a one-off container: `docker run --rm -v openglazier:/data --entrypoint og-restore <image> <file.dump | --from-restic [snapshot] | --import <dir>>`. It ends with `openglazier verify-key`.
- **Restore drill**, monthly: `og-restore --from-restic latest` onto a temporary volume, started with `-e ROLE=web` and without the host env file (no workers, crons, email or restic), then `smoke.sh`. Also run by hand each quarter.

### 8.3 Upgrade and rollback

**Upgrade:** pull the new tag, then recreate the container on the same `/data` volume. The entrypoint runs before the `app` service starts:

1. Wait for Postgres.
2. `og-migrate` (the image has no Prisma CLI): a POSIX-sh runner that applies `prisma/migrations/*/migration.sql` with `psql --single-transaction` and writes the same `_prisma_migrations` rows `prisma migrate deploy` writes. If migrations are pending, it first writes a verified `pg_dump -Fc` to `/data/backups/pre-<version>-<utc>.dump` plus a `.migrations` sidecar listing the pending names; no DDL runs before that dump exists. Each migration applies completely or not at all. It keeps the newest 3 pre-migration dumps.
3. Start the app. The Docker healthcheck (`/readyz`) and `smoke.sh` confirm the upgrade.

Migrations follow **expand/contract**. An expand migration adds only nullable or defaulted columns, so the previous tag keeps working against it. Drops, renames and retypes go in a later **contract** migration, whose folder name ends in **`_contract`** (only the name is visible to an older image), after the code that stopped using the old shape has shipped. A rule test enforces the suffix for every migration after the first released image.

**Rollback:** run the previous tag on the same volume. If the failed upgrade applied a contract migration, first restore the `pre-…dump` whose sidecar lists it, with the one-off `docker run --rm -v openglazier:/data --entrypoint og-restore <image> /data/backups/pre-<version>-<utc>.dump`. `og-migrate` refuses (exit 75) to start an older tag against a schema that has a contract migration it doesn't know, and prints that command.

Tests: rollback after an expand migration starts the previous tag on the new schema. Rollback after a contract migration is refused until the dump is restored, and then succeeds.

**Postgres major-version upgrades** (16 → 17) are a documented manual step: dump, run the new image on a fresh volume, restore. `shortcut: manual pg major upgrade, automate with pg_upgrade if it happens more than once`.

### 8.4 Monitoring

- **Uptime Kuma runs off-box** on a separate always-on machine (a home server, for example). It checks the VPS `/readyz` over the public URL and over the tailnet, and the certificate expiry. A dead droplet is then still reported.
- An `ops-check` cron in the app emails the owner when failed jobs > 0, `/data` is more than 80% full, or the last successful offsite backup is older than 26 h.
- Email from the droplet is only as good as SMTP, so `og-backup` and the restore drill can also ping an Uptime Kuma push monitor (`BACKUP_PING_URL`, `DRILL_PING_URL`).

## 9. Risks and mitigations

| Risk                                   | Mitigation                                                                                                                                                  |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong geometry → bad glass ordered     | Golden fixtures from real cut jobs; error diagnostics block a PO; approximate measures block finalising; the PO self-check (O2); cut sizes round down       |
| Four designers before go-live is a lot | Strict order (shower → flat-glass → entrance → railing), each a plugin on the shared core, each with its own golden tests; framed storefront stays deferred |
| Fabricator CAM rejects our DXF         | Send one real order's DXF to the owner's fabricator during Phase 6 (roadmap exit criterion); R12 fallback writer if needed                                  |
| Hardware catalogue licensing           | The owner keys in or imports their own lines; the repo ships only generic hardware                                                                          |
| iOS PWA limits (no background sync)    | Sync on open plus a manual "Sync now"; append-only diary avoids conflicts                                                                                   |
| One VPS                                | Offsite encrypted backups, a monthly restore drill, RPO 24 h (WAL archiving to B2 if the owner wants about 5 min)                                           |
| Email spam-foldering                   | Transactional provider + SPF/DKIM/DMARC                                                                                                                     |
| Card-network rules on surcharges       | §6 item 6 rules with tests; off by default                                                                                                                  |

---

## 10. Inputs needed from the owner

None of these block Phases 1–4.

- **IN-1** ⏳ Supplier price sheets. Each becomes a real import profile with its sheet as a fixture (Phase 2 follow-up).
- **IN-2** ⏳ His standard shower gaps and deductions, his fabricator's hole/notch rules, and a few past shower jobs with the final cut sizes (Phase 4 real fixtures).
- **IN-3** Sample DXF exports from the owner's laser-measure device (Flexijet), to become importer fixtures (Phase 5).
- **IN-4** Crew members (names, colours) replace the vehicle lane (Phase 7); a vehicle can be listed as a crew member if wanted.
- Account setups only the owner can do: Stripe KYC, Twilio number + Canadian compliance, Intuit production keys, DNS, the VPS.

---

## 11. Done when

- Every row in §1 is either built and covered by a test, or marked D/X with its reason still valid.
- E2E flow 1 passes on the dev box, then on the VPS with Stripe in test mode, then one real job runs end to end in live mode.
- A fresh install reaches a working state through the setup wizard alone, and the domain and company name can be changed later with no redeploy.
- 10 real-job fixtures give panel sizes within ±1/32" of what the owner's fabricator cut.
- A clean host runs the image with one `docker run`. Upgrades and rollbacks follow §8.3. The nightly offsite backup succeeds, and a restore drill has passed once.
- CI is green: lint, typecheck, depcheck, unit (90% on core and pricing), integration, E2E, Trivy.
- The README covers setup, the `.env` reference, backup/restore, and how to add a design module.

---

## 12. Replaced decisions (history)

Kept so old branches and reviews can be read. None of these apply any more.

- Lengths in integer nanometres → ticks of 1/8128" (nm products overflowed 2^53 in area maths).
- Money half-even ("banker's") rounding → half-up per CRA. Currency `CAD | USD` → CAD only.
- NestJS 11 → Fastify 5 (ADR-011).
- Transactional outbox + relay + BullMQ + Valkey, and Valkey sessions → pg-boss + a `sessions` table (ADR-005).
- MinIO → filesystem storage behind `ObjectStorage` (ADR-010).
- Self-hosted OSRM routing → `RoutingService` with OpenRouteService + straight-line fallback.
- Turborepo + 12 packages → `pnpm -r` + 5 packages.
- Separate `worker`, `web`, `configurator` apps → one `app` process (ROLE switch); Caddy serves the SPA; configurator later as a route of `apps/web`.
- Four compose services (caddy, app, postgres, gotenberg) and a `deploy.sh` → **one all-in-one container** under s6-overlay with a `/data` volume; Gotenberg → headless Chromium in the app (ADR-012). Compose is dev-only.
- Entrance and railing designers after go-live, DXF importer deferred → all four designers and the importer before go-live (owner, 2026-12-23).
- opossum circuit breakers, materialized views, the widget/report/automation registries, a k6 50-user load test, configurable fabrication CSV exports → cut (see the rows and sections above).
