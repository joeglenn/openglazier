# Comms API contract (v1): message templates, the message log, reminders, integrations and "On my way"

Owner: the comms context (`apps/api/src/modules/comms`, Phase 9 Tasks 5–8). Zod mirror: `packages/contracts/src/comms.ts`. Every route is under `/api`. Except the Twilio webhook, every route needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

## Model

| Schema                  | Fields                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MessageTemplate`       | `channel` (`email` · `sms`), `key` (one of `TEMPLATE_KEYS`), `subject \| null` (null on SMS), `body` (1–10000), `isDefault` (no override saved)                                                   |
| `MessageTemplateUpdate` | `subject \| null` (≤ 200), `body` (1–10000); every `{{name}}` must be in `TEMPLATE_VARS[key]`                                                                                                     |
| `RemindersSettings`     | `quoteFollowUp` and `paymentDue`: `{ enabled, days (1–3 offsets), channels (≥ 1) }`; `quietStartHour`, `quietEndHour` (0–23). Defaults: `REMINDERS_DEFAULTS` (SYNTHETIC)                          |
| `Message`               | `id`, `direction` (`out` · `in`), `channel`, `template \| null`, `to`, `from`, `subject \| null`, `body`, `status` (`queued` · `sent` · `failed` · `received` · `skipped`), `error \| null`, `at` |
| `MessageCreate`         | `channel`, `subject \| null` (≤ 200), `body` (1–5000, trimmed)                                                                                                                                    |
| `DraftRequest`          | `channel`, `intent` (1–500, trimmed)                                                                                                                                                              |
| `Integrations`          | `mail` (`smtp` · `log`), `stripe` (`test` · `live` \| null), `sms`, `llm`                                                                                                                         |
| `OnMyWay`               | `lat?`, `lng?` (the phone's position)                                                                                                                                                             |
| `OnMyWayResult`         | `sent`, `etaMinutes \| null`, `smsUri \| null` (an `sms:` link with the same text when Twilio is off)                                                                                             |

**Templates** are plain text with `{{name}}` substitution (no conditionals or loops). The defaults live in code; `message_templates` holds only the owner's overrides, and `DELETE` returns a template to its default. Email has a default for every key except `message.custom` (the owner's own text); SMS has one for `quote.sent`, `quote.follow-up`, `invoice.issued`, `invoice.reminder`, `visit.appointment`, `visit.reminder`, `visit.changed` and `visit.on-my-way`. Other pairs are `404`. The company footer (and, on reminders, how to stop them) is added after the template, so no override can drop it. Variables per key:

| Key                                                    | Variables                                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `quote.sent`, `quote.follow-up`                        | `company`, `customer`, `number`, `total`, `expiresOn`, `link`              |
| `quote.accepted`                                       | `company`, `customer`, `number`, `option`, `acceptedBy`                    |
| `quote.declined`                                       | `company`, `customer`, `number`, `reason`                                  |
| `quote.question`                                       | `company`, `customer`, `number`, `message`                                 |
| `invoice.issued`                                       | `company`, `customer`, `number`, `total`, `dueOn`, `link`                  |
| `invoice.reminder`                                     | `company`, `customer`, `number`, `balance`, `dueOn`, `daysOverdue`, `link` |
| `creditnote.issued`                                    | `company`, `customer`, `number`, `total`, `invoiceNumber`, `link`          |
| `payment.receipt`                                      | `company`, `customer`, `number`, `amount`, `receivedOn`, `balance`, `link` |
| `visit.appointment`, `visit.reminder`, `visit.changed` | `company`, `customer`, `kind`, `date`, `window`, `address`, `link`         |
| `visit.confirmed`                                      | `company`, `customer`, `kind`, `date`, `window`                            |
| `visit.change-requested`                               | `company`, `customer`, `kind`, `date`, `message`                           |
| `visit.on-my-way`                                      | `company`, `customer`, `etaMinutes`                                        |
| `message.custom`                                       | `company`, `customer`                                                      |

**Sending.** Every customer email or SMS goes through the `email.send` / `sms.send` pg-boss queues (email: 5 retries, exponential backoff from 30 s, dead letter `email.dead`; SMS: 3 retries, dead letter `sms.dead`). The handler re-reads its subject before sending and drops what no longer applies (a paid invoice's reminder, a moved visit's reminder). Each send writes a `messages` row and a diary entry on the job. A missing address, a permanent SMTP rejection (`5xx`) or a dead letter writes a pinned diary entry; nothing fails silently. Every email carries the company's identification and contact details; reminder emails and SMS say how to stop them (CASL). `STOP` by SMS or the customer's `remindersOptOut` stops reminders; documents the owner sends on purpose still go.

**Reminders.** One cron sweep (`comms.reminder-sweep`, every 15 min) finds due quote follow-ups (days after sending, while the quote is `SENT`/`VIEWED`) and payment reminders (days after `dueOn`, while the balance is > 0). For each it inserts `reminders_sent(subject_kind, subject_id, key)` and queues the job in one transaction (`ON CONFLICT DO NOTHING`), so a reminder is sent once even after a second sweep or a database restore. When several offsets are due at once, only the latest is sent and every row is written. Nothing is sent outside `quietEndHour`–`quietStartHour` company time.

## Routes

| Route                                              | Request                 | Response                                                                                                         |
| -------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `GET /jobs/:id/messages`                           |                         | `200 Message[]` (newest first) · `404`                                                                           |
| `POST /jobs/:id/messages`                          | `MessageCreate`         | `201 Message` (`queued`) · `404` · `400 subject` (email needs one) · `422 NO_ADDRESS` · `422 SMS_NOT_CONFIGURED` |
| `POST /jobs/:id/message-drafts`                    | `DraftRequest`          | `200 { body }` (never sent by itself) · `404` (job unknown, or no LLM configured) · `503 EXTERNAL_SERVICE_ERROR` |
| `GET /settings/message-templates`                  |                         | `200 MessageTemplate[]` (every channel × key that has a default; see Templates)                                  |
| `PUT /settings/message-templates/:channel/:key`    | `MessageTemplateUpdate` | `200 MessageTemplate` · `400 body` (unknown variable) · `404` (unknown channel or key)                           |
| `DELETE /settings/message-templates/:channel/:key` |                         | `204` (back to the default; also when none was saved) · `404`                                                    |
| `GET /settings/reminders`                          |                         | `200 RemindersSettings` (`REMINDERS_DEFAULTS` until saved)                                                       |
| `PUT /settings/reminders`                          | `RemindersSettings`     | `200 RemindersSettings` · `400 <field>`                                                                          |
| `GET /settings/integrations`                       |                         | `200 Integrations`                                                                                               |
| `POST /settings/integrations/test-email`           | `{ to }`                | `200 { ok, error }` (`error`: the SMTP reply text)                                                               |
| `POST /visits/:id/on-my-way`                       | `OnMyWay`               | `200 OnMyWayResult` · `404` · `422 NO_PHONE`                                                                     |

### Public route (no session)

| Route                       | Request                     | Response                                                                           |
| --------------------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| `POST /webhooks/twilio/sms` | form + `X-Twilio-Signature` | `200 text/xml <Response/>` · `403 FORBIDDEN` (signature mismatch; nothing written) |

The signature is base64(HMAC-SHA1(auth token, URL + every POST parameter name and value in sorted order)), where the URL is `public_base_url` + the path (not the internal address behind Caddy). An inbound SMS writes an `in` message and a diary entry on the customer's latest open job. `STOP` sets the customer's `remindersOptOut`; `START` clears it.

## Deliverability

- Send through a transactional mail provider on the owner's domain. Publish SPF (`include:` the provider), DKIM (the provider's CNAME/TXT keys) and DMARC, starting at `v=DMARC1; p=none; rua=mailto:dmarc@<domain>` and moving to `p=quarantine` once the reports are clean. The `From:` domain must align with SPF or DKIM; Gmail requires SPF or DKIM from every sender, and all three from bulk senders.
- **DigitalOcean blocks outbound ports 25, 465 and 587 on every Droplet**, so a production `SMTP_URL` uses the provider's port 2525 (or another open submission port). Settings → Messages → "Send test email" shows the SMTP error text.
- Bounces are SMTP-time rejections only. `shortcut: no asynchronous bounce webhook, add the provider's bounce webhook if mail silently disappears.`
- With no `SMTP_URL` the app logs each email instead of sending it (`Integrations.mail = 'log'`).

## Changelog

- v1 (Phase 9 Task 1): first version.
