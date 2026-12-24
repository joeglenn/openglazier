# CRM API contract (v1.2)

Owner: the crm context (`apps/api/src/modules/crm`, Phase 5a Tasks 6–7). Zod mirror: `packages/contracts/src/crm.ts`. Every route is under `/api`. Except the two public enquiry routes, every route needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

**Units:** money is `{ "cents": "<integer string>" }`, CAD. Basis points are integer strings (`"-500"` = 5% off). Phones are E.164 (`+14035550100`).

## Model

| Schema           | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CustomerInput`  | `name`, `type` (`residential` · `commercial` · `builder`), `email \| null = null`, `phone: E.164 \| null = null`, `billingAddress = ''`, `province` (13 codes, `= 'AB'`), `termsDays: int ≥ 0 = 0`, `creditLimit: Money \| null = null`, `priceLevelBp: −5000…5000 \| null = null` (a discount or uplift on every new line), `notes = ''`, `remindersOptOut = false` (no quote follow-ups or payment reminders; an SMS `STOP` sets it, `START` clears it, see comms.md) |
| `Customer`       | `CustomerInput` + `id`, `version`                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `CustomerDetail` | `Customer` + `contacts: Contact[]`, `sites: Site[]`, `openBalance: Money` (Σ open balances of issued invoices today), `creditLimitExceeded` (`openBalance > creditLimit`; a warning, never a block)                                                                                                                                                                                                                                                                     |
| `ContactInput`   | `name`, `role = ''`, `email \| null`, `phone \| null`; `Contact` adds `id`, `version`, `customerId`                                                                                                                                                                                                                                                                                                                                                                     |
| `SiteInput`      | `address`, `accessNotes = ''`, `lat \| null`, `lng \| null`; `Site` adds `id`, `version`, `customerId`                                                                                                                                                                                                                                                                                                                                                                  |
| `LeadInput`      | `source` (`walk_in` · `phone` · `email`; `web_form` only via the enquiry form), `name` (≤ 200), `email \| null`, `phone \| null`, `jobType` (≤ 100), `roughSize = ''` (≤ 200), `message = ''` (≤ 5000), `address = ''` (≤ 500)                                                                                                                                                                                                                                          |
| `Lead`           | `LeadInput` + `id`, `version`, `source` (any of the 4), `status` (`new` · `converted` · `dismissed`), `customerId \| null`, `jobId \| null`, `photos: { url }[]` (signed `/api/files/` links), `createdAt`                                                                                                                                                                                                                                                              |
| `LeadConvert`    | `{ version, customerId?, jobTitle }`: without `customerId` a customer is made from the lead's name, email and phone (and a site from `address` when set); the lead's photos become a `photo` diary entry on the new job. Result `{ customerId, jobId }`                                                                                                                                                                                                                 |
| `EnquiryConfig`  | `{ turnstileSiteKey: string \| null, jobTypes: string[] }`                                                                                                                                                                                                                                                                                                                                                                                                              |

Constants: `ENQUIRY_MAX_PHOTOS = 5`, `UPLOAD_MAX_BYTES = 25 MiB`.

## Routes

`PUT` sends the `version` it read (`Input & { version }`); a stale one is `409 CONFLICT` ("changed on another device") and nothing changes. `:id` must be a uuid (else `400 VALIDATION_FAILED`).

| Route                          | Request                      | Response                                                                                              |
| ------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `GET /customers`               | `?q=` (name, email or phone) | `200 Customer[]`                                                                                      |
| `POST /customers`              | `CustomerInput`              | `201 Customer`                                                                                        |
| `GET /customers/:id`           |                              | `200 CustomerDetail` · `404`                                                                          |
| `PUT /customers/:id`           | `CustomerInput & {version}`  | `200 Customer` · `404` · `409 CONFLICT`                                                               |
| `DELETE /customers/:id`        |                              | `204` · `404` · `409 CONFLICT` (a job uses it)                                                        |
| `POST /customers/:id/contacts` | `ContactInput`               | `201 Contact` · `404`                                                                                 |
| `PUT /contacts/:id`            | `ContactInput & {version}`   | `200 Contact` · `404` · `409`                                                                         |
| `DELETE /contacts/:id`         |                              | `204` · `404`                                                                                         |
| `POST /customers/:id/sites`    | `SiteInput`                  | `201 Site` · `404`                                                                                    |
| `PUT /sites/:id`               | `SiteInput & {version}`      | `200 Site` · `404` · `409`                                                                            |
| `DELETE /sites/:id`            |                              | `204` · `404` · `409 CONFLICT` (a job uses it)                                                        |
| `GET /leads`                   | `?status=`                   | `200 Lead[]`, newest first                                                                            |
| `POST /leads`                  | `LeadInput`                  | `201 Lead`                                                                                            |
| `POST /leads/:id/convert`      | `LeadConvert`                | `201 LeadConvertResult` · `404` · `409 CONFLICT` (stale, or not `new`)                                |
| `POST /leads/:id/dismiss`      | `{ version }`                | `200 Lead` · `404` · `409 CONFLICT` (stale, or not `new`)                                             |
| `GET /enquiries/config`        | public                       | `200 EnquiryConfig`                                                                                   |
| `POST /enquiries`              | public, multipart (below)    | `201 { received: true }` · `400 VALIDATION_FAILED` · `413 REQUEST_REJECTED` · `429 TOO_MANY_ATTEMPTS` |

`POST /enquiries` fields: the `LeadInput` text fields except `source` (the lead gets `web_form`), `website` (a honeypot: when it is filled the answer is still `201`, but nothing is stored), `cf-turnstile-response` (checked when a Turnstile key is configured; a failed check is `400` path `turnstile`), and up to 5 `photo` files (PNG, JPEG or WebP by magic bytes, each ≤ 10 MiB and ≤ 30 MiB together, else `413`; re-encoded, which drops all EXIF including GPS). A file that is not an image, or a 6th photo, is `400` path `photo`. The route is rate-limited to 5 per hour per client IP: over the limit it answers `429 TOO_MANY_ATTEMPTS` with `Retry-After` (seconds).

## Changelog

- v1 (2026-12-23): first version.
- v1.2 (Phase 9 Task 12): `CustomerDetail` gains `openBalance` and `creditLimitExceeded` (from billing's open balances).
- v1.1 (2026-12-23): enquiry photos are capped at 10 MiB each and 30 MiB together (`413 REQUEST_REJECTED`), because the public form buffers them.
- v1.2 (Phase 9 Task 7): `CustomerInput.remindersOptOut`.
