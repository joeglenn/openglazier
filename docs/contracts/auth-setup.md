# Auth and setup API contract (v1.2)

**Cookies:** `og_session` is httpOnly, SameSite=Lax, Path=/. It is marked `Secure` when the request arrived over HTTPS (`X-Forwarded-Proto: https`, trusted only from Caddy). Over plain HTTP the API accepts login only from private/tailnet client IPs (RFC 1918, 100.64.0.0/10, loopback), which is how the dev box dev works. Any other plain-HTTP login gets `403 HTTPS_REQUIRED`. Sessions live in Postgres. There is no Valkey.

Owner: integrator. The api-auth branch implements it and the web-shell branch consumes it. Every route is under `/api`. Errors are `application/problem+json` (RFC 9457). Every non-GET request must send the `x-csrf-token` header, set to the value of the `og_csrf` cookie, except `POST /api/setup` and `POST /api/auth/login`. Those two are pre-session, so they check the `Origin` header instead.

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

- `201`: sets the `og_session` and `og_csrf` cookies and returns `{ "email": string }`.
- `403 INVALID_SETUP_TOKEN` · `409 ALREADY_CONFIGURED` · `400` validation error.

## Auth

| Route                         | Request                            | Response                                                                                                                                                   |
| ----------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/login`        | `{ email, password, totp? }`       | `200 { email }` + cookies · `401 INVALID_CREDENTIALS` · `401 TOTP_REQUIRED` (password was OK, TOTP missing) · `429 TOO_MANY_ATTEMPTS` (with `Retry-After`) |
| `POST /api/auth/logout`       |                                    | `204`, clears cookies                                                                                                                                      |
| `GET /api/auth/me`            |                                    | `200 { email, totpEnabled }` · `401`                                                                                                                       |
| `POST /api/auth/password`     | `{ currentPassword, newPassword }` | `204`                                                                                                                                                      |
| `POST /api/auth/totp/enroll`  |                                    | `200 { otpauthUrl, secret }`                                                                                                                               |
| `POST /api/auth/totp/confirm` | `{ code }`                         | `204`                                                                                                                                                      |
| `POST /api/auth/totp/disable` | `{ password }`                     | `204`                                                                                                                                                      |

## Settings

| Route                             | Request                                                                                             | Response                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /api/settings/company`       |                                                                                                     | `200 { name?, phone?, email?, address?, gstNumber?, logoUrl?, units, currency, timezone }`         |
| `PUT /api/settings/company`       | same shape without `logoUrl`                                                                        | `200` (same shape)                                                                                 |
| `PUT /api/settings/company/logo`  | multipart, field `file` (png/jpeg only, max 2 MB; no SVG, to avoid stored XSS on the public portal) | `200 { logoUrl }`                                                                                  |
| `GET /api/settings/instance`      |                                                                                                     | `200 { domain?, publicBaseUrl? }`                                                                  |
| `POST /api/settings/domain/check` | `{ domain }`                                                                                        | `200 { domain, addresses: string[], serverAddresses: string[], pointsHere: boolean }`              |
| `PUT /api/settings/domain`        | `{ domain: string \| null }`                                                                        | `200 { domain?, publicBaseUrl? }`. Saving is allowed even when `pointsHere` is false; the UI warns |

## Internal (Docker network only, never routed by Caddy)

`GET /internal/tls-allowed?domain=<host>` returns `200` if `<host>`, lower-cased with any trailing dot removed, equals the configured domain, otherwise `403`. `www.` is not added automatically. Saved domains are normalised the same way (lowercase, no trailing dot, no scheme or port).

## Health

- `GET /healthz`: liveness, returns `200 { status: "ok" }`.
- `GET /readyz`: returns `200 { db, storage, pdf }` when everything is ok, or `503` with the same shape, each value being `ok` or `error` (`pdf` = the in-app headless Chromium pool, ADR-012).
