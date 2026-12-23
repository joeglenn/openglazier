# ADR 009: Single user, domain configured after install

- Status: Accepted
- Date: 2026-12-22

## Context

The app is for one glazier's business. Roles and staff management add complexity with no user. The public domain is not known when the server is first set up.

## Decision

Exactly one owner account (password + optional TOTP); no roles or permission matrix. Customer portal links stay public via hashed tokens. Company profile and domain are stored in the database and set through a first-run wizard or Settings, never baked into images or env. Caddy runs with on-demand TLS; its `ask` endpoint (`/internal/tls-allowed`) approves only the configured domain, and a plain `:80` site serves LAN/tailnet access before and after a domain is set.

## Consequences

No rebuild or restart to rename the company or change the domain. Only the owner can claim a fresh install (setup token from server logs). Absolute URLs come from `instance_settings.public_base_url`; everything else is relative.
