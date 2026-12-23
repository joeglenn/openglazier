# ADR 010: Object storage on the local filesystem

- Status: Accepted (revised 2026-12-23; replaces MinIO)
- Date: 2026-12-22

## Context

A single-user, single-host install doesn't need an object-store service, and the community images of the one first planned are no longer published.

## Decision

- Files sit behind an `ObjectStorage` port: `put`, `get` (stream), `head`, `delete`, `signedUrl(key, ttl)`, `verify`.
- The only adapter is `fs`. It writes content-addressed, sharded paths under `/data/files` (ADR-012), atomically (temp file + rename).
- Signed URLs are short-lived, HMAC-signed API routes that stream the file with `Content-Security-Policy: sandbox`. There are no public paths.
- `shortcut: fs only, add an s3 adapter if files outgrow the droplet disk (160 GB)`. The port keeps that a small addition.

## Consequences

No extra service. Backups cover the files directory alongside `pg_dump`. Moving to S3-compatible storage later is one adapter plus a one-off copy script.
