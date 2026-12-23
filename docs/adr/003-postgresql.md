# ADR 003: PostgreSQL

- Status: Accepted
- Date: 2026-12-22

## Context

Quotes, jobs, invoices and payments are relational and need transactions, constraints and reliable reporting queries.

## Decision

Use PostgreSQL 16 via Prisma as the only system of record. Valkey holds sessions and queues only; uploaded binaries live in object storage behind the `ObjectStorage` port (local filesystem volume by default, S3-compatible optional; see ADR-010).

## Consequences

ACID transactions make the outbox (ADR 005) and gapless numbering possible. One database to back up and restore.
