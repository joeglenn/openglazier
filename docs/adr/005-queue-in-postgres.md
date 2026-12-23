# ADR 005: Background jobs in Postgres (pg-boss)

- Status: Accepted (revised 2026-12-23; replaces a custom transactional outbox + relay + BullMQ on Valkey)
- Date: 2026-12-22

## Context

Emails, SMS, PDFs, accounting sync and reminders must happen if and only if the business change that triggered them commits. They must also survive a backup and restore: jobs and delays that live only in a separate in-memory store are lost on restore.

## Decision

- Use **pg-boss**. A job is inserted with `boss.send(queue, data, { db })` inside the same Prisma transaction as the business write, so a job exists only if the write commits.
- pg-boss also provides delays, cron, retries with backoff, and a failed state that the Failed jobs page reads.
- Sessions live in a Postgres `sessions` table. There is no separate cache or queue service.
- Every handler is idempotent (delivery is at-least-once).
- Fallback, if `send({ db })` cannot share a Prisma transaction: a tiny `job_outbox` table is written in the transaction and drained into pg-boss by one loop in the app. The job id is the row's uuid, so a re-send is a no-op. Callers use the same `JobQueue.send(tx, …)` either way.

## Spike result

The primary path works; there is no `job_outbox`. With pg-boss 12.43, `JobQueue.send(tx, …)` calls `boss.send(queue, data, { ...opts, db: fromPrisma(tx) })`, where `fromPrisma` is pg-boss's own adapter: `{ executeSql: (text, values) => tx.$queryRawUnsafe(text, ...(values ?? [])).then((rows) => ({ rows })) }`. `apps/api/src/shared/jobs/job-queue.test.ts` pins it: a committed transaction leaves exactly one row in `pgboss.job`, a rolled-back one leaves none, and the row is invisible outside the transaction until it commits. Queues must exist before a send, so `createQueues(boss)` runs once after `boss.start()`. Use `fromPrisma` only per call: the constructor `db` must stay pg-boss's own pool, because migrations send multi-statement queries that Prisma rejects.

## Consequences

Postgres is the only stateful store, so `pg_dump` covers data, jobs and sessions. Jobs start up to about 2 s late (pg-boss polls), which is invisible for email and PDF.
