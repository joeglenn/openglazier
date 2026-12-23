# ADR 001: Modular monolith

- Status: Accepted
- Date: 2026-12-22

## Context

OpenGlazier is used by one owner on one server. Microservices would add network failure modes, deployment overhead and distributed transactions without any scaling benefit.

## Decision

Build one deployable API (`apps/api`) organised as bounded contexts under `src/modules/<context>/` with hexagonal layers (`domain`, `application`, `infrastructure`, `interface`). Background work runs in a separate `apps/worker` process from the same codebase. Contexts talk only through application facades or domain events. dependency-cruiser enforces the boundaries in CI.

## Consequences

One build, one database, in-process calls. Boundaries are kept by tooling, not by the network, so a context could be split out later if ever needed.
