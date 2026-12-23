# ADR 006: PWA over native apps

- Status: Accepted
- Date: 2026-12-22

## Context

The owner uses the field features (measures, photos, signatures, job diary) on a phone or tablet. Native apps need store accounts, review cycles and extra codebases.

## Decision

Ship the field experience as routes of the React web app, installable as a PWA (Workbox). It has an offline queue scoped to append-style changes: notes, photos, clock in/out, visit-task outcomes and signatures, each with an idempotency key. Design editing works online only.

## Consequences

One codebase and instant updates. iOS has no background sync, so the app syncs on open and offers a manual "Sync now", with per-item sync status. Capacitor stays an option if geofencing is ever needed.
