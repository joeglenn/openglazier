# ADR 006: PWA over native apps

- Status: Accepted
- Date: 2026-12-22

## Context

The field app (measure, photos, signatures, job diary) is used by the same single owner on a phone or tablet. Native apps need store accounts, review cycles and two extra codebases.

## Decision

Ship the field experience as routes of the React web app, installable as a PWA (Workbox) with an offline mutation queue.

## Consequences

One codebase and instant updates. Some device APIs (background sync on iOS) are weaker than native; the offline queue shows per-item sync status to compensate.
