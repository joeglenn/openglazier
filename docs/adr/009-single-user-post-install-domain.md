# ADR 009: Single user, domain configured after install

- Status: Accepted (revised 2026-12-23)
- Date: 2026-12-22

## Context

The app is for one glazier's business. Roles and staff management add complexity with no user. The public domain is not known when the server is first set up.

## Decision

- Exactly one owner account (password + optional TOTP). No roles, permissions, staff, assignees or reviewers. `created_by`/`actor_id` columns stay, so adding staff later is additive.
- Customer portal links stay public through hashed, expiring, revocable tokens.
- Company profile and domain are stored in the database and set through a first-run wizard or Settings, never baked into images or env.
- Caddy runs with on-demand TLS. Its `ask` endpoint (`/internal/tls-allowed`, reachable only from inside the container) approves only the configured domain, after lowercasing and stripping any trailing dot.
- **Plain HTTP** is served only to private and tailnet clients. Every other HTTP request gets a 308 to HTTPS, and HTTPS adds HSTS. The session cookie is `Secure` whenever the request arrived over HTTPS (contract `auth-setup.md` v1.1). A plain-HTTP login from a public address gets `403 HTTPS_REQUIRED`.

## Consequences

Renaming the company or changing the domain needs no rebuild or restart. Only someone with server access can claim a fresh install (the setup token is printed in the server log). Absolute URLs come from `instance_settings.public_base_url`; everything else is relative. The private-only HTTP rule depends on Caddy seeing real client addresses (ADR-012).
