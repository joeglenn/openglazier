# ADR 005: Transactional outbox for side effects

- Status: Accepted
- Date: 2026-12-22

## Context

Emails, SMS, PDFs, accounting sync and webhooks must happen if and only if the business change that triggered them commits.

## Decision

Write an outbox row in the same database transaction as the state change. A relay (single leader via advisory lock, `SKIP LOCKED`) moves rows to BullMQ queues on Valkey, consumed by `apps/worker`. Jobs retry with backoff and end in a visible failed-jobs list.

## Consequences

No lost or phantom notifications. Side effects are asynchronous and at-least-once, so handlers must be idempotent.
