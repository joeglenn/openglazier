# ADR 013: Crew phones get revocable field links, not accounts

- Status: Accepted
- Date: 2026-12-23

## Context

ADR-009 keeps exactly one user, the owner. Phase 7 made crew members schedulable resources with no login. In Phase 8 the crew need their own visits on their own phones: the site, the glass and picking lists, the checklist, photos, notes, measures and clock in/out. Three options:

1. **The crew use the owner's login.** That puts the owner's password on every crew phone and gives each one full office access: prices, margins, customers, payments and settings.
2. **Crew user accounts.** That needs roles and permissions, and ADR-009 rules them out.
3. **A device link per crew phone.** This is a capability token, like the customer portal's links.

## Decision

Option 3.

- **Pairing.** The owner opens Settings → Crew → "Pair a phone" for one crew member. That mints a single-use pairing token, valid for 15 minutes. It goes into `portal_tokens` (`subject_kind = 'field-pair'`), stored hashed. The link is `<base>/pair#<token>`. The token sits in the fragment, so it never reaches a server log or a `Referer`.
- **The device token.** Opening the link on the phone posts the token to `POST /api/field/pair`. That route follows the login route's rules: HTTPS outside the private network, an `Origin` check and a rate limit. It consumes the pairing token, creates a `field_devices` row (32 random bytes, only the sha256 is stored, 180-day sliding expiry) and sets the cookie `og_field`. The cookie is `HttpOnly`, `SameSite=Strict`, `Path=/api/field`, and `Secure` over HTTPS. CSRF uses the existing `og_csrf` cookie and `x-csrf-token` header, derived from the device token.
- **Scope.** The auth hook accepts a device only on routes under `/api/field/`. Every other route answers `401` to it, and a route-table test checks that. On field routes a device sees only visits that list its crew member, starting from yesterday through the next 7 days in the company timezone. Any other visit, design or time log is the same `404` as an unknown id. Field responses carry no money: no prices, costs or margins.
- **Revocation.** The owner can revoke a device in Settings. A device also stops working when its crew member is deactivated: the hook checks `crew_members.active` on every request.
- **No user.** A device has no password, role or permission list. Its writes record `created_by = NULL`, and the audit row records `actor_id = NULL`. The diary text names the crew member.

## Consequences

The crew get exactly their own visits, and nobody else holds the owner's password. The single-user model stays: there is one account, and devices are links. The rest of the app needs no permission checks, because the only new trust boundary is the `/api/field/` prefix plus a per-visit scope check in one service.

Two risks are accepted:

- A lost, still-paired phone exposes its visits' customer names, addresses and phone numbers until the owner revokes it.
- Unsynced notes and photos sit unencrypted in that phone's IndexedDB.

If staff are ever needed, they replace devices additively (ADR-009).
