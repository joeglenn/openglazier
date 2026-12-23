# Auth and setup API contract (v1.3)

**Cookies:** `og_session` is httpOnly, SameSite=Lax, Path=/. It is marked `Secure` when the request arrived over HTTPS (`X-Forwarded-Proto: https`, trusted only from Caddy). Over plain HTTP the API accepts login and setup only from private/tailnet client IPs (RFC 1918, 100.64.0.0/10, loopback), which is how the dev box dev works. Any other plain-HTTP login or setup gets `403 HTTPS_REQUIRED`. The client IP is the last `X-Forwarded-For` hop that is not a trusted proxy, and only when the peer is one. Sessions live in Postgres. There is no Valkey.

Owner: integrator. The api-auth branch implements it and the web-shell branch consumes it. Every route is under `/api`. Errors are `application/problem+json` (RFC 9457). Every non-GET request must send the `x-csrf-token` header, set to the value of the `og_csrf` cookie, except `POST /api/setup` and `POST /api/auth/login`. Those two are pre-session, so they check the `Origin` header instead.

### Errors every authenticated route can return (v1.3)

Checked in this order, before the body is validated:

| Status | `code`              | When                                                                                     |
| ------ | ------------------- | ---------------------------------------------------------------------------------------- |
| `409`  | `SETUP_REQUIRED`    | Setup is not finished.                                                                   |
| `401`  | `UNAUTHENTICATED`   | No `og_session` cookie, or the session is unknown or expired (30 days, sliding).         |
| `403`  | `CSRF_FAILED`       | A non-GET request without `x-csrf-token`, or with one that does not match the session's. |
| `400`  | `VALIDATION_FAILED` | The body fails its schema; `errors[].path` names the field (`owner.password`).           |

The two pre-session routes return `403 HTTPS_REQUIRED` (see Cookies) and `403 ORIGIN_MISMATCH` when an `Origin` header is sent and its host differs from `Host`.

## Setup (single-owner first run)

### `GET /api/setup/status` (public)

Response `200 { "configured": boolean }`

While `configured=false`:

- The SPA routes everything to `/setup`.
- The API returns `409 SETUP_REQUIRED` for any authenticated route.

### `POST /api/setup` (public, only while unconfigured)

Request body:

```json
{
  "setupToken": "string (printed in api logs / `openglazier setup-token`)",
  "owner": { "email": "string", "password": "string (min 12 chars)" },
  "company": {
    "name": "string?",
    "phone": "string?",
    "email": "string?",
    "address": "string?",
    "gstNumber": "string?"
  },
  "units": "imperial | metric (default imperial)",
  "currency": "CAD (only value accepted; CAD-only per ADR-004)",
  "timezone": "IANA string (default America/Edmonton)",
  "domain": "string? (bare hostname, no scheme)"
}
```

Responses:

- `201`: sets the `og_session` and `og_csrf` cookies and returns `{ "email": string }` (lower-cased).
- `403 INVALID_SETUP_TOKEN` · `409 ALREADY_CONFIGURED` · `400` validation error.

The setup token is valid for 24 hours. Every boot of an unconfigured instance, and every `openglazier setup-token`, issues a new one and the old one stops working. It stops working for good once setup succeeds.

## Auth

| Route                         | Request                            | Response                                                                                                                                                   |
| ----------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/login`        | `{ email, password, totp? }`       | `200 { email }` + cookies · `401 INVALID_CREDENTIALS` · `401 TOTP_REQUIRED` (password was OK, TOTP missing) · `429 TOO_MANY_ATTEMPTS` (with `Retry-After`) |
| `POST /api/auth/logout`       |                                    | `204`, clears cookies                                                                                                                                      |
| `GET /api/auth/me`            |                                    | `200 { email, totpEnabled }` · `401`                                                                                                                       |
| `POST /api/auth/password`     | `{ currentPassword, newPassword }` | `204` + new cookies · `400 VALIDATION_FAILED` path `currentPassword` when it is wrong                                                                      |
| `POST /api/auth/totp/enroll`  |                                    | `200 { otpauthUrl, secret }` · `409 CONFLICT` when TOTP is already on                                                                                      |
| `POST /api/auth/totp/confirm` | `{ code }`                         | `204` · `400 VALIDATION_FAILED` path `code` when wrong · `409 CONFLICT` without a pending enroll                                                           |
| `POST /api/auth/totp/disable` | `{ password }`                     | `204` · `400 VALIDATION_FAILED` path `password` when wrong                                                                                                 |

Login rules (v1.3):

- A wrong password, an unknown email, and a wrong or replayed TOTP code all answer `401 INVALID_CREDENTIALS`. A TOTP code is accepted once: a second use within its 30 s step is a replay.
- Every login attempt counts toward the lockout, keyed both by client IP and by email: the 6th attempt within 15 minutes of the first gets `429 TOO_MANY_ATTEMPTS` with `Retry-After` (seconds until the window ends). A successful login resets both counters.
- Login and password change rotate the session: the old `og_session` stops working and new cookies are set. A password change (and `openglazier reset-password`) signs every other session out.
- Wrong passwords and codes inside Settings (password change, TOTP confirm and disable) are `400 VALIDATION_FAILED` with a field path, not `401`, so the SPA keeps the session and marks the field.

## Settings

| Route                             | Request                                                                                             | Response                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /api/settings/company`       |                                                                                                     | `200 { name?, phone?, email?, address?, gstNumber?, logoUrl?, units, currency, timezone }`         |
| `PUT /api/settings/company`       | same shape without `logoUrl`                                                                        | `200` (same shape)                                                                                 |
| `PUT /api/settings/company/logo`  | multipart, field `file` (png/jpeg only, max 2 MB; no SVG, to avoid stored XSS on the public portal) | `200 { logoUrl }` · `400 VALIDATION_FAILED` path `file` when not PNG/JPEG · `413 REQUEST_REJECTED` |
| `GET /api/settings/instance`      |                                                                                                     | `200 { domain?, publicBaseUrl? }`                                                                  |
| `POST /api/settings/domain/check` | `{ domain }`                                                                                        | `200 { domain, addresses: string[], serverAddresses: string[], pointsHere: boolean }`              |
| `PUT /api/settings/domain`        | `{ domain: string \| null }`                                                                        | `200 { domain?, publicBaseUrl? }`. Saving is allowed even when `pointsHere` is false; the UI warns |

Settings rules (v1.3):

- Units, currency and timezone are saved with the profile through `PUT /api/settings/company`; there is no separate route. Fields left out of the `PUT` are cleared.
- The logo type is decided by the file's first bytes (PNG `89 50 4E 47 0D 0A 1A 0A`, JPEG `FF D8 FF`), never by its name or the browser's `Content-Type`.
- `logoUrl` is a signed link, `/api/files/<sha256>?exp=<unix s>&sig=<hex>`, valid for 7 days and re-signed on every `GET`. `GET /api/files/:key` needs no session; a bad or expired signature is `404`.
- The domain routes accept what people type (`https://Shop.Example.com:443/`) and answer with the bare hostname; anything that is not a full hostname is `400` path `domain`.
- Company, logo, domain, password and TOTP changes are written to the audit log.

## Internal (Docker network only, never routed by Caddy)

`GET /internal/tls-allowed?domain=<host>` returns `200` if `<host>`, lower-cased with any trailing dot removed, equals the configured domain, otherwise `403`. `www.` is not added automatically. Saved domains are normalised the same way (lowercase, no trailing dot, no scheme or port).

## Health

- `GET /healthz`: liveness, returns `200 { status: "ok" }`.
- `GET /readyz`: returns `200 { db, storage, pdf }` when everything is ok, or `503` with the same shape, each value being `ok` or `error` (`pdf` = the in-app headless Chromium pool, ADR-012). Until that pool exists (Phase 5), `pdf` is always `ok`.

## Changes

- **v1.3:** the error codes the web client was built against are now part of the contract (`UNAUTHENTICATED`, `CSRF_FAILED`, `ORIGIN_MISMATCH`, Settings wrong-secret `400`s, `409 CONFLICT` for TOTP state, logo `400`/`413`). Lockout counts every attempt (including wrong TOTP codes), the HTTPS rule covers setup too, login and password change rotate the session, the setup token expires after 24 h, `logoUrl` is a signed `/api/files/` link, and `/readyz` reports `pdf: ok` until Phase 5.
