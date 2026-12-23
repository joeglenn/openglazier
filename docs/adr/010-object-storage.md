# ADR-010: Object storage is the local filesystem by default, S3-compatible optional

**Status:** Accepted (2026-12-22)

## Context

The plan assumed MinIO. MinIO no longer publishes community Docker images: pulling `minio/minio` is denied as of 2026-12. A single-user, single-host install doesn't need a separate object-store service.

## Decision

- Files sit behind an `ObjectStorage` port: `put`, `get` (stream), `delete`, `head`, and `signedUrl(key, ttl)`.
- The default adapter is `fs`. It writes to the `files-data` volume using content-addressed, sharded paths, and writes atomically (temp file + rename).
- Signed URLs are short-lived, HMAC-signed API routes that stream the file. There are no public paths.
- An optional `s3` adapter (AWS SDK v3) works with DigitalOcean Spaces or any S3-compatible store.

## Consequences

- The compose stack has one service fewer.
- restic backs up `files-data` alongside `pg_dump`.
- Moving to Spaces later is a config change plus a one-off copy script.
