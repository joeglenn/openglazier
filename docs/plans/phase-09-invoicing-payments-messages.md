# Phase 9: Invoicing, Payments, Messages and Reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** from an accepted quote the owner issues deposit, progress and final invoices (and credit notes), the customer opens a link, sees the invoice with the job's before/after photos and pays by card through Stripe (an optional, Canadian-rules credit-card surcharge is off by default), payments and refunds land exactly once, receipts go out automatically, aging and credit limits are visible, and every customer email (quotes, invoices, receipts, reminders, appointments) is really sent through one `MailTransport`, with optional Twilio SMS. Reminders (quote follow-up, payment due+1/+7) come from one sweep that survives a database restore.

**Architecture:** Two contexts that the spec already names (§2.3), plus three edge ports.

- **`billing`** (full layers, like `sales`): `apps/api/src/modules/billing/{domain,application,infrastructure,interface}`. Invoices and credit notes are one table with a `kind`. A draft is editable; **issuing freezes it**: number from `numbering.next`, local `issued_on`/`due_on`, the `overdue_at` instant, a customer-facing `snapshot` and per-code tax rows, after which a Postgres trigger refuses every change to the money and the snapshot (the `quote_revision_immutable` pattern from `0005`). Corrections are credit notes, never edits or deletes. Balances, statuses, the job's invoiced/paid/overdue milestones and the Phase 11 ledger are **SQL views over append-only rows** (invoices, payments, refunds), so every total is a sum that ties. Payments come in through a `PaymentGateway` port: the Stripe adapter (PaymentIntents confirmed server-side from a Payment Element **ConfirmationToken**, so the server sees the card's funding type before it charges) and an in-memory fake. The customer page reuses the portal token pattern (`portal_tokens`, `subject_kind = 'invoice'`).
- **`comms`** (CRUD): message templates, the `messages` log, reminders, inbound SMS. The log-only `email.send` handler in `main.ts` is replaced by a real one: render the template, send through `MailTransport` (nodemailer SMTP adapter; a fake for tests; a log adapter when `SMTP_URL` is unset), record a `messages` row and a diary entry, and turn a permanent failure into a pinned diary entry via a pg-boss dead-letter queue. `SmsGateway` (Twilio REST over `fetch`, no SDK) is off unless configured. One cron sweep every 15 minutes queues due reminders, guarded by a unique `reminders_sent` row written in the same transaction, so a reminder is sent once even across a restore.
- **Pure parts** in packages: invoice lines from an accepted option, totals, the surcharge rule, refund proration and aging buckets in `packages/pricing/src/billing.ts`; invoice, credit-note and receipt HTML in `packages/documents`, printed by the existing Chromium `PdfRenderer`.

**Tech Stack:** TypeScript strict, zod 4, Fastify 5, Prisma 6 + Postgres 16, pg-boss 12 (`deadLetter` queues), `puppeteer-core` (existing pool), React 19 + Mantine 9 + TanStack Router/Query, MSW, Vitest + fast-check, Playwright. **New dependencies (3 + 1 dev):** `stripe` (api: webhook signature verification and the typed API), `nodemailer` + `@types/nodemailer` (api), `@stripe/stripe-js` (web, loaded only on the customer pay page). No Twilio SDK, no LiquidJS, no Stripe React bindings, no mail-template library. Dev/e2e only: the `axllent/mailpit` image in `infra/compose/e2e-real.yml` (catches real SMTP), and the `stripe/stripe-cli` image when a Stripe test key is present.

**Spec:** [`../spec.md`](../spec.md) §1.8 rows I1–I7, I11, I13 (consumer); §1.2 Q13; §1.4 S7; §1.5 F8; §1.6 G4, G6, G7; §1.10 A3, A4, A5 (send), A6; §2.3 (`billing`, `comms`); §2.4 (ports `PaymentGateway`, `SmsGateway`, `MailTransport`, `LlmDrafter`; idempotency keys; optimistic `version`); §2.5 (money, `computeTax`); §3 (billing, comms tables); §4 (reminders sweep, `email`/`sms` queues); §5 items 4, 5, 7; §6 items 4–7; §7 E2E flow 1 up to "paid"; §8.1 (transactional email). Roadmap: [Phase 9](../roadmap.md#phase-9-invoicing-payments-messages-reminders). ADRs 001, 005, 011, 012.

**Base:** `origin/main` with Phase 7 (`0008_scheduling`) and Phase 8 (`0009_*`) merged. On main today and used as-is: `numbering.next(tx, kind)` with an `INVOICE`/`INV-` row (`0001`), `computeTax`/`TaxCode`/`quoteOptionTotals` (`packages/pricing`), `Money` (`mulBp`, `mulFrac`, `allocate`; half-up on the magnitude), `acceptedOption()` (`sales/application/accepted.ts`), `QuoteSnapshotSchema`/`PresentationSchema`/`OptionTotalsSchema` (`packages/contracts/src/sales.ts`), `portal_tokens` + `hashToken`/`mintToken`/`portalUrl`/`baseUrl`/`companyBranding` (`sales/application/links.ts`), `findToken` (`sales/application/portal.ts`), the portal `reads`/`writes` rate limits (`sales/interface/portal.routes.ts`), `PUBLIC_ROUTES` (`shared/http/auth-hook.ts`), `JobQueue.send(tx, queue, data, { singletonKey, startAfter, retryLimit })` + `QUEUE_OPTIONS` + `createQueues` (`shared/jobs/job-queue.ts`), `startWorkers` (`shared/jobs/workers.ts`), the log-only `email.send` worker (`main.ts`), `addEntry` (diary), `attachments.tags` with `show_customer`/`before`/`after`, `ObjectStorage.signedUrl`, `audit()` (`shared/audit.ts`), `seal`/`open`/`deriveKey` (`shared/crypto.ts`), `companyToday`/`todayIn` (`shared/today.ts`), `PdfRenderer` + `createFakePdfRenderer`, `layout`/`esc`/`longDate`/`calendarDate` + `quoteHtml` (`packages/documents`), `instance_settings.reminders` and `.surcharge` jsonb (both `{}` today, from `0001`), `customers.terms_days`/`credit_limit_cents`/`province`, `v_job_progress` with three `NULL` placeholder columns for Phase 9 (`0007`), `jobStatus()` milestones `INVOICED`/`PAID`/`INVOICE_OVERDUE`, `buildDbTestApp`/`completeSetup`/`createRecordingJobQueue` (`apps/api/src/test-app.ts`). From Phase 7 (by its plan; where its Deviations renamed something, the Deviations win): `zonedToUtc`/`zonedParts`/`addDays` (`packages/contracts/src/zoned.ts`), `mintToken(tx, kind, subjectId, now, days)` and `findToken(db, raw, now, kind)`, the `email.send` union with the `visit.*` templates, `RoutingService` (`modules/scheduling/routing.ts`), `VisitDialog` (`apps/web/src/features/schedule/`).

## Global Constraints

- Single user (spec §0.2). Customers act only through tokenised links; the owner is the only login.
- **Money:** `Money` (integer cents, `bigint`, CAD only), half-up on the magnitude (CRA RC4022) through `mulBp`/`mulFrac`; the only exception is the surcharge, which **rounds down** so it can never exceed the cap (one `shortcut`-free comment says why). JSON form `{ cents: string }`. No floats in `packages/pricing` or `modules/billing` (the existing lint rule; add `modules/billing` to its file glob in Task 3 if it is not already covered). Every multiplication by a rate goes through one function that has a hand-calculated test.
- **Tax:** every document's tax is `computeTax(lines, 'per-invoice')` of its own lines, stored per code in `invoice_tax_lines` and in the snapshot. Credit notes carry negative amounts and the same codes. The card surcharge is **not** a taxable line: CRA treats a separately shown credit-card surcharge as an exempt financial service ([GST/HST Info Sheet GI-200](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-200/application-gst-hst-credit-card-surcharges.html)), so it lives on the payment row and prints as its own line on the receipt.
- **Immutability:** an issued invoice or credit note never changes its number, lines, totals, dates or snapshot (DB trigger + `409 INVOICE_ISSUED`). Payments and refunds are append-only (trigger). Mistakes are corrected with a credit note, a refund or a reversing manual entry, so the Phase 11 export can sum rows without special cases.
- **Dates and time:** `issued_on`, `due_on`, `received_on`, `refunded_on` are company-local `date`s computed in Node (`companyToday`, `addDays`); `overdue_at` is the instant the local day after `due_on` starts (`zonedToUtc(addDays(due_on, 1), '00:00', tz)`). SQL compares instants with `now()` only, never `AT TIME ZONE` or `::date` on an instant (Phase 7 rule). **Never hard-code a UTC offset in code or tests** (tzdata 2026c moved Alberta to permanent UTC−6); date tests use `America/Regina` or derive expectations through `Intl`.
- **Exactly once over at-least-once:** Stripe events dedupe on `webhook_events(provider, event_id)`; a payment is unique on `payments.provider_ref` (the PaymentIntent id) and a refund on `refunds.provider_ref`, so the webhook and the synchronous pay route can both apply the same PaymentIntent safely. Manual payments need an `Idempotency-Key` header (spec §5.4, the existing `idempotency_keys` table). Reminders are unique on `reminders_sent(subject_kind, subject_id, key)`. Every job handler is idempotent and re-reads state before acting.
- **Secrets:** Stripe, SMTP, Twilio and LLM settings come from env (`config.ts`), never from the repo, the DB or logs. Each adapter is built in `main.ts` only when its env is complete; otherwise the feature is hidden or falls back (log mail transport, `sms:` deep link, no AI button, no Pay button). Tests use the fakes; the Stripe signature code runs for real with a test secret.
- **Public routes** (customer invoice page, pay, webhooks) answer one `404` for every bad, expired or revoked token, show PII only after the token check, and are rate-limited like the quote portal (60/min reads, 10/min writes per IP); webhooks get 600/min and are trusted only after the signature check. Webhook bodies are read raw (a scoped content-type parser) for the signature.
- **Card data never touches the server:** the browser sends Stripe a card through the Payment Element iframe; the server sees a ConfirmationToken id, the card's brand, last four, funding and billing country/postal code. Logs redact `confirmationTokenId`, client secrets and tokens.
- **Messages are honest about delivery:** every customer email/SMS writes a `messages` row and a diary entry on the job; a missing address, a permanent SMTP rejection or the last failed retry writes a pinned diary entry. Nothing fails silently (spec §5.5).
- Contract first: Task 1 writes `docs/contracts/billing.md` v1 and `docs/contracts/comms.md` v1 + zod before any route; `contract.test.ts` hits every new route; the MSW mocks refuse what the api refuses.
- Migration: **`0010_billing_comms`** (one migration, written by lane 0 in Task 2). Phase 10 takes `0011_*`.
- Every SYNTHETIC default (deposit 50%, terms, reminder offsets and wording, quiet hours) is labelled `SYNTHETIC` with a `TODO(real-data)`.
- The repo is public: docs, fixtures and tests name no person, host or private address; use `example.com`, `+1 555 0100`-style numbers (`+15550100xxx`) and Stripe's documented test cards.
- Gate after every task: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck` (and `pnpm -w build` before reporting). 90% coverage on `packages/pricing`. Run `pnpm --filter @openglazier/api exec prisma generate` after every rebase before lint.
- Integrator-owned files touched (smallest edit, call out in the report): `apps/api/prisma/schema.prisma` (one contiguous block + back-relations on `Job`, `Customer`), `apps/api/src/app.ts` (route registration + raw-body scopes), `apps/api/src/main.ts` (adapters, workers, crons), `apps/api/src/config.ts` (new optional env), `apps/api/src/contract.test.ts` (two `describe`s before `covers every route`), `apps/api/src/shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += 7), `apps/api/src/shared/jobs/{queues,job-queue}.ts`, `apps/api/src/shared/audit.ts` (`AuditAction` += 6), `apps/api/src/modules/account/numbering.ts` (`NumberKind` += `'CREDIT'`), `apps/api/src/modules/sales/index.ts` (exports), `apps/api/src/modules/scheduling/{visits,appointments}.ts` (one call each for `visit.changed` and on-my-way), `.dependency-cruiser.cjs` (none expected: `billing` is already in `API_DOMAIN`), the money lint glob (`eslint.config.*`), `infra/compose/e2e-real.yml` + `infra/scripts/e2e-real.sh` (Mailpit, optional Stripe CLI), `apps/web/src/router.tsx`, `apps/web/src/Shell.tsx` (nav: Invoices), `apps/web/src/routes/settings.tsx`, `apps/web/src/mocks/browser.ts` + `apps/web/src/test/server.ts`, `docs/roadmap.md`, `docs/spec.md` (rows A4, I2, I4, §3 billing/comms, §4 reminders; done in Task 1).

## Review Focus

1. **A Stripe event is delivered twice, or the webhook and the pay route both see the same success.** Expected: one `payments` row (unique `provider_ref`), one diary entry, one receipt job; the replay answers `200`. A body signed with the wrong secret, or a valid signature older than 300 s, is `400` and logged with the event id only. Test in Task 11 (`stripe.webhooks.generateTestHeaderString` with a test secret, no network).
2. **The customer double-clicks Pay, or pays in two tabs.** Expected: the PaymentIntent create uses the Stripe idempotency key `pay:<invoiceId>:<confirmationTokenId>`, so one click = one intent. Two tabs with two cards can both succeed (the second check of the balance races): the invoice then shows a negative balance "Credit owing $753.11", a pinned diary entry says so, and the owner refunds from the payment row. Money is never dropped or double-applied. Test in Task 11.
3. **The surcharge rules (§6 item 6).** Expected, on a $753.11 payment with the setting at 2.40%: Visa credit → $18.07 (floor of 1807.464 ¢), total $771.18; debit → 0; prepaid → 0; unknown funding → 0; a Quebec billing address (province `QC`, or a Canadian postal code starting `G`, `H` or `J`) or a customer whose province is `QC` → 0; no billing country/postal code → 0; switch off → 0; inside the 30-day notice period → 0; a stored 3.00% (only possible by raw SQL; the setting refuses > 2.40%) → clamped to $18.07. $100.21 → $2.40, not $2.41 (round down: $2.41 would be 2.405%). The amount is shown with the required statements before the Pay button, and the server recomputes it from the ConfirmationToken: a client that shows a different amount gets `409 SURCHARGE_CHANGED` and nothing is charged. Test in Tasks 3 and 11.
4. **An issued invoice is edited from a stale tab, or by raw SQL.** Expected: the API answers `409 INVOICE_ISSUED`; a raw `UPDATE invoices SET total_cents = …`, `UPDATE invoice_lines …` or `DELETE` on an issued document raises; `status`-like derived values never live in the row, so nothing needs updating after issue. Test in Task 2 and Task 9.
5. **Deposit, progress and final invoices add up.** Expected (accepted Option A from Phase 5: $1,234.50 + 2 × $100.00, GST 5%): deposit 50% → $717.25 + GST $35.86 = $753.11; progress 30% → $430.35 + $21.52 = $451.87; final → $1,434.50 − $717.25 − $430.35 = $286.90 + $14.35 = $301.25; the three total $1,506.23, exactly the quote. With deposit + final only, the final is $717.25 + $35.86 = $753.11 and the job totals **$1,506.22**, 1¢ under the quote, because each invoice's GST is rounded on its own amount (CRA: tax is calculated per supply document). The final invoice prints "Total invoiced on this job", so the owner sees it; no hidden adjustment. Test in Task 3.
6. **A reminder for an invoice that was just paid, a sweep running twice, and a restored database.** Expected: the sweep inserts `reminders_sent` and queues the job in one transaction (`ON CONFLICT DO NOTHING`), so two sweeps queue one job; the email handler re-reads the balance and drops the reminder (with no message row) if it is paid; after `pg_dump` + restore of a database whose sweep had already run, the next sweep queues nothing; after restoring a dump from before the reminder, it is sent once. When due+1 and due+7 are both due in the same sweep (the app was down), only due+7 is sent and both rows are written. Reminders are not sent outside 08:00–20:00 company time. Test in Task 8.
7. **Mail failures.** Expected: an SMTP `5xx` on `RCPT TO` is permanent: no retry, `messages.status = 'failed'`, a pinned diary entry "Email to … failed: 550 …". A `4xx`, a timeout or a refused connection throws so pg-boss retries (5, exponential backoff); after the last retry the dead-letter handler writes the pinned entry. A customer with no email address gets a pinned "Not emailed: no email address" entry. A retry after a crash between SMTP accept and the `messages` update can resend once: documented as `shortcut:`. Test in Task 6.
8. **Refunding a surcharged payment.** Expected: $771.18 charged ($753.11 + $18.07). Refund $300.00 of the invoice amount → the surcharge share is round(1807 × 30000 / 75311) = 720 ¢, so Stripe refunds $307.20; refunding the remaining $453.11 returns $10.87 more (cumulative 1807 − 720), $463.98; the two refunds sum to exactly $771.18. A refund made in the Stripe Dashboard is split the same way from the charged total. Test in Tasks 3 and 11.
9. **Timezones on due dates.** Expected: an invoice issued on local 2027-03-01 with net 30 is due 2027-03-31, `overdue_at` is the instant local 2027-04-01 00:00 begins, the job shows `INVOICE_OVERDUE` only once that instant passes, and the due+1 reminder goes on local 2027-04-01. No test hard-codes an offset. Test in Tasks 8 and 12.
10. **Forged inbound SMS.** Expected: a Twilio POST whose `X-Twilio-Signature` does not match HMAC-SHA1(auth token, public URL + sorted params) is `403` and writes nothing; the URL is `public_base_url` + the path (not the internal address behind Caddy). `STOP` sets the customer's `reminders_opt_out`; `START` clears it. Test in Task 7.

---

## Research (cited)

### Stripe in Canada (desk spike; Task 11 Step 0 confirms it live in test mode)

- **Integration surface.** Stripe recommends Checkout Sessions for most payments, but hosted Checkout cannot tell credit from debit before it charges, and "surcharging isn't available for invoices, including … payments on the hosted invoice page" ([Collect surcharges](https://docs.stripe.com/payments/cards/surcharge)). The surcharge needs the card's funding type before confirmation, which the **Payment Element + ConfirmationToken** flow gives: the browser creates a ConfirmationToken; the server reads `payment_method_preview.card.funding` (`credit`/`debit`/`prepaid`/`unknown`), `brand`, `last4` and `billing_details.address`, then creates and confirms the PaymentIntent with `confirmation_token` ([ConfirmationToken object](https://docs.stripe.com/api/confirmation_tokens/object)). This plan uses that one flow for every card payment, with or without a surcharge. Stripe Payment Links and Stripe Invoicing are not used: the invoice page link (portal token) is the payment link, so the same link works by email, SMS and QR.
- **Saved cards.** A Stripe Customer per OpenGlazier customer (`customers.stripe_customer_id`, created on first payment); the pay page gets a CustomerSession client secret with the Payment Element's save/redisplay/remove features, and the save box sets `setup_future_usage: 'off_session'` on the ConfirmationToken. A saved card requires CVC re-entry (`payment_method_options.card.require_cvc_recollection`), so a leaked invoice link cannot pay with someone's stored card. A standalone "save a card without paying" (SetupIntent) and owner-initiated off-session charges are not built (owner question 6).
- **Surcharge API.** Public preview: requests use the `2026-03-25.preview` API version; the total goes in `amount`, the surcharge in `amount_details[surcharge][amount]`, with `amount_details[surcharge][enforce_validation]=enabled` so Stripe rejects anything above its technical maximum (Canada: credit cards only, 2.4%). Refunds must return the whole surcharge on a full refund and a prorated share on a partial one; custom receipts must show it as a separate line ([Collect surcharges](https://docs.stripe.com/payments/cards/surcharge)). The account may need the preview enabled; if Stripe refuses a surcharged intent, the server retries once without the surcharge (charging less than shown is allowed) and pins a diary note.
- **Webhooks.** Verify `Stripe-Signature` with `stripe.webhooks.constructEvent(rawBody, header, secret, 300)` (5-minute tolerance, spec §5.7); events used: `payment_intent.succeeded`, `charge.refunded`, `charge.dispute.created`. All others answer `200` and are ignored.
- **Test cards** (test mode): `4242 4242 4242 4242` Visa credit, `4000 0566 5566 5556` Visa debit, `4000 0025 0000 3155` 3-D Secure, `4000 0000 0000 9995` declined; server-side test ConfirmationTokens come from `POST /v1/test_helpers/confirmation_tokens` with `payment_method=pm_card_visa` / `pm_card_visa_debit` ([ConfirmationToken API](https://docs.stripe.com/api/confirmation_tokens)).

### Canadian card-surcharge rules (what the guardrails enforce)

| Rule                                                                                                                                | Source                                                                                                                                                                                                                               | Guardrail                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Allowed since 2022-10-06 on **credit** cards only; never debit or prepaid                                                           | [Visa Canada FAQ](https://www.visa.ca/content/dam/VCOM/regional/na/canada/Support/Documents/surcharging-faq-businesses-en.pdf), [Mastercard Canada](https://www.mastercard.com/ca/en/business/support/merchant-surcharge-rules.html) | `funding === 'credit'` or 0; `unknown` → 0                                                                                                                         |
| Cap: the lesser of **2.4%** and the merchant's cost of acceptance                                                                   | Visa FAQ; Mastercard Rules ch. 12 r. 5.12.2 ("Maximum Surcharge Cap … the lesser of (i) 2.4%…") ([Mastercard Rules](https://www.mastercard.com/content/dam/public/mastercardcom/na/global-site/documents/mastercard-rules.pdf))      | setting `rateBp` ∈ 1…240; the pure function clamps to 240; round down; Stripe validation on. Stripe's Canadian card price is above 2.4%, so the cap binds          |
| Same surcharge across credit brands; not more than on Amex/PayPal                                                                   | Visa Rules 5.5.1.3 ([Visa Core Rules](https://www.visa.no/dam/VCOM/download/about-visa/visa-rules-public.pdf)), Mastercard r. 5.12.2                                                                                                 | one rate for every credit brand                                                                                                                                    |
| **30 days' written notice** to the acquirer (Stripe) and Mastercard (webform) before the first surcharge                            | Visa Rules 5.5.1.4; Mastercard Canada                                                                                                                                                                                                | enabling needs `noticeGivenOn` and two ticked attestations; no surcharge until `noticeGivenOn + 30 days`                                                           |
| Disclose at the **point of entry** and before completion: amount or %, "charged by the merchant, not Visa", credit only; can cancel | Visa FAQ; Visa Rules 5.5.1.3                                                                                                                                                                                                         | banner on the invoice page; the exact amount + statements + "Pay another way" before the Pay button; nothing charged until the customer confirms                   |
| Assessed on the **final amount** after discounts; shown separately on the receipt                                                   | Visa Rules 5.5.1.3; Stripe                                                                                                                                                                                                           | base = the amount being paid now (incl. GST, after credits); receipt line "Credit card surcharge"                                                                  |
| **Quebec:** the Consumer Protection Act forbids charging more than the advertised price; the OPC says card fees are prohibited      | [OPC: card fees prohibited](https://www.opc.gouv.qc.ca/en/commercant/pratique-commerce/prix-rabais/frais-interdit/), [CPA s. 224(c)](https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-40.1)                                       | 0 when the card's billing address is in Quebec (state `QC`, or a Canadian postal code starting `G`/`H`/`J`), when the customer's province is `QC`, or when unknown |
| Off-session / not-present card charges cannot disclose first                                                                        | Moneris program notes (manual, phone and mail orders excluded) ([Moneris](https://www.moneris.com/en/blog/posts/insights-trends/surcharging-101-what-it-is-and-what-to-expect))                                                      | no surcharge on manual payments; off-session charges are not built                                                                                                 |
| GST/HST: a separately shown surcharge is an exempt financial service                                                                | [CRA GI-200](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-200/application-gst-hst-credit-card-surcharges.html)                                                                                | not an invoice line; no GST; reported separately in the ledger read model                                                                                          |
| Refunds return the prorated surcharge                                                                                               | [Stripe](https://docs.stripe.com/payments/cards/surcharge)                                                                                                                                                                           | `splitRefund` (cumulative, half-up), full refund = exact                                                                                                           |

None of this is legal advice; the Settings screen says so and links these sources.

### Invoices (CRA) and messages (CASL, deliverability)

- **What an invoice must show** for the customer's input tax credit ([Input Tax Credit Information Regulations s. 3](https://laws-lois.justice.gc.ca/eng/regulations/SOR-91-45/FullText.html)): under $100 the supplier's name, the date and the total; from $100 also the supplier's GST registration number and the tax (or a tax-included statement); from $500 also the recipient's name, the **terms of payment** and a description of each supply. The template always prints all of them; issuing with tax > 0 and no GST number on the company profile warns `GST_NUMBER_MISSING` (does not block).
- **CASL.** Messages that solely provide a requested quote or "facilitate, complete or confirm a commercial transaction" need no consent ([CASL s. 6(6)](https://laws-lois.justice.gc.ca/eng/acts/E-1.6/section-6.html)); every email still carries the sender's identification and contact details (footer from the company profile), and reminder emails/SMS say how to stop them; `STOP` by SMS (Twilio's default opt-out keywords) and a ticked `reminders_opt_out` on the customer stop reminders (documents the owner sends on purpose still go). ([CRTC CASL FAQ](https://crtc.gc.ca/eng/com500/faq500.htm))
- **Sending domain.** Use a transactional provider on the owner's domain: SPF (`include:` the provider), DKIM (the provider's CNAME/TXT keys), DMARC starting at `v=DMARC1; p=none; rua=mailto:dmarc@<domain>`, then `p=quarantine` once reports are clean; the `From:` domain must align with SPF or DKIM. Gmail requires SPF or DKIM from every sender and SPF + DKIM + DMARC from bulk senders ([Google sender guidelines FAQ](https://support.google.com/mail/answer/14229414)). **DigitalOcean blocks outbound ports 25, 465 and 587 on every Droplet** ([DO: why is SMTP blocked](https://docs.digitalocean.com/support/why-is-smtp-blocked/)), so production `SMTP_URL` uses the provider's port 2525 (or another open submission port); the Settings → Messages "Send test email" button shows the SMTP error text. These notes go into `docs/contracts/comms.md` § Deliverability for the owner.
- **Twilio.** Outbound: `POST https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Messages.json` (form `To`, `From` or `MessagingServiceSid`, `Body`) with basic auth. Inbound: verify `X-Twilio-Signature` = base64(HMAC-SHA1(auth token, full URL + each POST param name+value in sorted order)) ([Twilio webhook security](https://www.twilio.com/docs/usage/security)); spec §4 sets concurrency 1 and a 1 s gap.
- **pg-boss dead letters.** `createQueue(name, { retryLimit, retryBackoff, deadLetter })` copies a job that exhausted its retries into the dead-letter queue, which must be created first ([pg-boss queues](https://pgboss.io/api/queues)).

## Decisions this plan makes (one line each)

- One documents table `invoices` with `kind ∈ deposit | progress | final | credit`; credit notes are `kind = 'credit'` with negative amounts and `credited_invoice_id`. Numbers: `INV-000001` (existing `INVOICE` row) and `CN-000001` (new `CREDIT` row).
- **No VOID status.** "Void" on an unpaid invoice issues a credit note for its full total (CRA-friendly, append-only). Draft invoices can be deleted.
- Status is derived, never stored: `DRAFT` (not issued), then from the balance `OPEN`, `PARTIAL`, `PAID`, `CREDITED` (credited to zero with nothing paid), plus `overdue` when `overdue_at ≤ now` and balance > 0. Credit notes: `DRAFT`/`ISSUED`.
- Deposit and progress invoices: one line per tax-code set of the accepted option, "Deposit 50% of Quote Q-000012 Option A", amount = group subtotal × percent (half-up). The final invoice copies every accepted line at full value and subtracts each earlier deposit/progress line ("Less INV-000012 deposit", same tax codes). Each invoice's GST is computed on its own lines (Review Focus 5).
- Invoices reuse the quote's `PresentationSchema` (itemised/summary, dimensions, terms). A labour/hardware/glass split of a design line is not built: design lines are priced as one sell amount. `shortcut: no labour/hardware/glass split on design lines, add it from the priced BOM if the owner asks`.
- Due date = issue date + `customers.terms_days` (0 = due on receipt), editable on the draft; the printed terms text comes from billing settings. Credit limit is a warning (`CREDIT_LIMIT_EXCEEDED`) at issue and on the customer page.
- Partial payments: the customer may pay any amount from $1.00 (or the balance if smaller) up to the balance; a deposit invoice defaults to its full amount. Overpayment by a race shows as a negative balance (Review Focus 2).
- Manual payments (cash, cheque, e-transfer, other) are recorded by the owner with an `Idempotency-Key`; a mistaken one is reversed by a manual refund row, never deleted.
- Refunds go to Stripe for card payments (with the prorated surcharge), or are recorded for manual ones. Disputes only pin a diary note. `shortcut: disputes are a diary note, model them if one ever happens`.
- Receipts: an email with a receipt PDF per payment, no receipt numbers (identified by invoice number + date + payment id).
- Emails attach the document PDF (rendered in the worker by the existing `PdfRenderer`) and carry the link. Quote "Send" gains an "Email the customer" box (`quote.sent`); Phase 5's `mailto:`/copy link stay.
- Templates: `{{variable}}` substitution from a fixed per-template variable list (validated on save), not LiquidJS (spec A4 note updated). `shortcut: no conditionals or loops in templates, add LiquidJS if the owner needs them`. Defaults live in code; the `message_templates` table stores only the owner's overrides.
- Reminders (A3/Q13/I7): `instance_settings.reminders` = quote follow-ups (on, days 3 and 7 after sending, email), payment reminders (on, days 1 and 7 after due, email + SMS when configured), quiet hours 08:00–20:00. SYNTHETIC. Phase 7's visit reminders keep their `startAfter` jobs and now really send.
- S7 change notices: rescheduling a visit whose customer was sent an appointment link queues `visit.changed` (email, + SMS when configured).
- F8 "On my way": with Twilio configured the server sends the SMS with an ETA from `RoutingService` (from the phone's position if given, else the depot is unknown → no ETA); without Twilio the button opens the phone's `sms:` link with the same text. `shortcut: ETA only from the phone's position, add a depot address if the owner wants ETAs from the desk`.
- G7 AI drafts: an `LlmDrafter` port to any OpenAI-compatible `/v1/chat/completions` (`LLM_BASE_URL`, `LLM_MODEL`, optional `LLM_API_KEY`); the "Draft" button exists only when configured; drafts are never sent without the owner pressing Send.
- Bounces: SMTP-time rejections only. `shortcut: no asynchronous bounce webhook, add the provider's bounce webhook if mail silently disappears`.
- Keys come from env only (spec §6.7's encrypted-at-rest rule is for keys stored in the DB; none are). `shortcut: keys in env, add a Settings form sealed with APP_ENCRYPTION_KEY if the owner wants to paste keys in the UI`.
- Phase 11 reads the ledger through views and three functions exported from `billing/index.ts` (Task 12); it adds no billing tables.

---

## File structure

| File                                                                                                                   | Responsibility                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `docs/contracts/billing.md` (v1), `comms.md` (v1)                                                                      | invoices, credit notes, payments, refunds, aging, customer invoice page, webhooks; messages            |
| `packages/contracts/src/{billing,comms,index}.ts`, `phase9.test.ts`                                                    | zod mirrors, `invoiceStatus()`, ledger row types                                                       |
| `apps/api/prisma/migrations/0010_billing_comms/migration.sql`                                                          | tables, triggers, views, numbering row, settings column                                                |
| `packages/pricing/src/billing.ts` (+ test)                                                                             | `invoiceLinesFromOption`, `finalLines`, `documentTotals`, `surchargeFor`, `splitRefund`, `agingBucket` |
| `packages/documents/src/{invoice,receipt}.ts` (+ tests)                                                                | invoice / credit note / receipt HTML                                                                   |
| `apps/api/src/shared/mail/{mail-transport,smtp}.ts`, `shared/sms/{sms-gateway,twilio}.ts`, `shared/llm/llm-drafter.ts` | edge ports, adapters and fakes                                                                         |
| `apps/api/src/modules/comms/{templates,send,sms-inbound,messages,reminders,routes,index}.ts`                           | rendering, send handlers, inbound SMS, composer, reminder sweep, settings routes                       |
| `apps/api/src/modules/billing/domain/{invoice,payment-gateway}.ts`                                                     | issue flow, status, the `PaymentGateway` port (types only)                                             |
| `apps/api/src/modules/billing/application/{invoices,portal,payments,aging}.ts`                                         | use cases                                                                                              |
| `apps/api/src/modules/billing/infrastructure/{invoice.repo,ledger.repo,stripe-gateway,fake-gateway}.ts`                | Prisma + views, Stripe adapter, fake                                                                   |
| `apps/api/src/modules/billing/interface/{routes,portal.routes,webhook.routes}.ts`, `billing/index.ts`                  | HTTP                                                                                                   |
| `apps/web/src/features/billing/`                                                                                       | invoices list + aging, invoice page, job panel, payment/refund/credit dialogs, billing settings        |
| `apps/web/src/features/portal/{InvoicePortalPage,PayCard}.tsx`                                                         | the customer's invoice page and the Payment Element                                                    |
| `apps/web/src/features/messages/`                                                                                      | job messages panel + composer, message and reminder settings, integrations status                      |
| `apps/web/src/mocks/{billing-handlers,comms-handlers}.ts`                                                              | MSW                                                                                                    |
| `apps/web/e2e/{billing,invoice-portal}.spec.ts`, `apps/web/e2e-real/phase9.spec.ts`                                    | mock and real e2e                                                                                      |

## Parallel lanes

Lanes touch disjoint files except the registration points under Global Constraints. A task starts when the tasks in "Needs" are merged into the lane's branch (or cherry-picked). Dispatch **one child per lane**, chaining its tasks in order and pushing after each. **At most 4 heavy children on the dev box at once.**

| Lane                  | Tasks             | Files                                                                                                         | Needs                                                  | Agent-h |
| --------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------- |
| 0: contracts + schema | 1 → 2             | `docs/contracts/*`, `packages/contracts/src/{billing,comms,index}.ts`, `prisma/`, `queues.ts`, `job-queue.ts` | —                                                      | 0.9     |
| A: pure billing       | 3 → 4             | `packages/pricing/src/billing.ts`, `packages/documents/src/{invoice,receipt}.ts`                              | 3: —; 4: Task 1                                        | 0.9     |
| B: api comms          | 5 → 6 → 7 → 8     | `shared/{mail,sms,llm}/**`, `modules/comms/**`, `config.ts`, `main.ts`, `scheduling/{visits,appointments}.ts` | 5: —; 6: Task 2; 8: Task 9 (invoices to remind about)  | 1.8     |
| C: api billing        | 9 → 10 → 11 → 12  | `modules/billing/**`, `numbering.ts`, `audit.ts`, `auth-hook.ts`, `sales/index.ts`                            | 9: Tasks 2, 3; 10: Task 4; 11: Task 6 (receipt emails) | 2.3     |
| D: web                | 13 → 14 → 15 → 16 | `apps/web/src/features/{billing,messages}/**`, `features/portal/{InvoicePortalPage,PayCard}`, `mocks/*`       | 13: Task 1; e2e:real waits for the api                 | 1.6     |
| —                     | 17                | e2e (mock + real, Mailpit, Stripe test mode), exit check, roadmap                                             | all                                                    | 0.5     |

**Wave 1:** Tasks 1, 3, 5. **Wave 2:** 2, 4, 13. **Wave 3:** 6, 9, 14. **Wave 4:** 7, 10, 15. **Wave 5:** 8, 11, 16. **Wave 6:** 12. **Wave 7:** 17. Never more than 4 children at once (lanes 0 and A finish in wave 2). **Total ≈ 8 agent-h** (roadmap Phase 9: 8). Critical path: 1 → 2 → 9 → 10 → 11 → 12 → 17 (about 3.7 h).

Cross-lane hand-offs: lane 0 pushes Task 1 early as `docs(contract): billing v1, comms v1 (Task 1)` for lanes A and D. Lane A pushes Task 3 as `feat(pricing): invoice lines, totals, surcharge, refund split, aging (Task 3)` for lane C. Lane B pushes Task 6 as `feat(comms): real email and sms send with dead letters (Task 6)` for lane C's receipts; lane C pushes Task 9 early for lane B's Task 8. Consumers poll `git fetch` for up to ~20 min, else build against the interfaces below.

---

## Lane 0: contracts and schema

### Task 1: Contracts (billing v1, comms v1), queue payloads, spec rows

**Files:**

- Create: `docs/contracts/billing.md`, `docs/contracts/comms.md`, `packages/contracts/src/billing.ts`, `packages/contracts/src/comms.ts`, `packages/contracts/src/phase9.test.ts`
- Modify: `packages/contracts/src/index.ts`, `packages/contracts/src/sales.ts` (export its local `SnapMoney` and `Dimensions` for the invoice snapshot), `apps/api/src/shared/jobs/queues.ts`, `apps/api/src/shared/jobs/job-queue.ts` (`QUEUE_OPTIONS` + dead-letter queues created first), `docs/spec.md` (A4 note: `{{variable}}` templates; I2 note: quote presentation reused; I4 note: Payment Element + ConfirmationToken; §3 billing/comms tables as built; §4 reminders row: the `reminders_sent` guard)

**Interfaces:**

- Consumes: `Id`, `Name`, `Version`, `withRow` (catalog), `MoneySchema`, `PresentationSchema`, `Timestamp`/`DateOnly` (local consts as in sales.ts).
- Produces (each `…Schema` has its `z.infer` type without the suffix):

```ts
// billing.ts
export const INVOICE_KINDS = ['deposit', 'progress', 'final', 'credit'] as const;
export const INVOICE_STATUSES = ['DRAFT', 'OPEN', 'PARTIAL', 'PAID', 'CREDITED', 'ISSUED'] as const; // ISSUED: credit notes only
export const PAYMENT_METHODS = ['card', 'cash', 'cheque', 'etransfer', 'other'] as const;
export const CARD_FUNDING = ['credit', 'debit', 'prepaid', 'unknown'] as const;
const TaxCodeIds = z.array(Id).max(4);
export const InvoiceLineInputSchema = z.object({
  description: Name.max(500),
  qty: z.int().positive(),
  unitPrice: MoneySchema, // may be negative ("Less deposit") only on final and credit documents (refine in the service)
  taxCodeIds: TaxCodeIds,
});
export const InvoiceLineSchema = InvoiceLineInputSchema.extend({
  id: Id,
  amount: MoneySchema,
  sourceInvoiceId: Id.nullable(), // the deposit/progress invoice a "Less …" line subtracts
  dimensions: z.array(z.object({ widthTicks: z.int(), heightTicks: z.int() })),
});
export const DocumentTotalsSchema = z.object({
  subtotal: MoneySchema,
  taxes: z.array(
    z.object({
      taxCodeId: Id,
      code: z.string(),
      name: z.string(),
      rateBp: z.int(),
      taxable: MoneySchema,
      amount: MoneySchema,
    }),
  ),
  total: MoneySchema,
});
export const InvoiceSchema = withRow(z.object({})).extend({
  jobId: Id,
  jobNumber: z.string(),
  customerId: Id,
  customerName: z.string(),
  kind: z.enum(INVOICE_KINDS),
  number: z.string().nullable(), // null while DRAFT
  status: z.enum(INVOICE_STATUSES),
  overdue: z.boolean(),
  daysOverdue: z.int(), // 0 unless overdue
  issuedOn: DateOnly.nullable(),
  dueOn: DateOnly.nullable(),
  quoteNumber: z.string().nullable(),
  creditedInvoiceId: Id.nullable(), // credit notes
  presentation: PresentationSchema,
  terms: z.string(),
  notes: z.string(),
  lines: z.array(InvoiceLineSchema),
  totals: DocumentTotalsSchema,
  paid: MoneySchema, // Σ payments − Σ refunds (invoice amounts, no surcharge)
  credited: MoneySchema, // Σ |issued credit notes|
  balance: MoneySchema, // total − paid − credited; negative = credit owing
  warnings: z.array(z.enum(['CREDIT_LIMIT_EXCEEDED', 'GST_NUMBER_MISSING', 'CREDIT_OWING'])),
});
export const InvoiceCreateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('deposit'), percentBp: z.int().min(1).max(10_000) }),
  z.object({ kind: z.literal('progress'), percentBp: z.int().min(1).max(10_000) }),
  z.object({ kind: z.literal('final') }), // no accepted quote → an empty draft for manual lines
]);
export const InvoiceUpdateSchema = z.object({
  version: Version,
  dueOn: DateOnly.nullable(), // null = issue date + customer terms
  presentation: PresentationSchema,
  terms: z.string().max(4000),
  notes: z.string().max(4000),
  lines: z
    .array(InvoiceLineInputSchema.extend({ sourceInvoiceId: Id.nullable().default(null) }))
    .max(200),
});
export const IssueSchema = z.object({ version: Version, email: z.boolean().default(false) });
export const IssueResultSchema = z.object({ invoice: InvoiceSchema, portalUrl: z.url() });
export const CreditNoteCreateSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('full') }), // "Void": the invoice's remaining uncredited total
  z.object({ mode: z.literal('lines'), lines: z.array(InvoiceLineInputSchema).min(1).max(50) }), // positive inputs, stored negative
]);
export const ManualPaymentSchema = z.object({
  method: z.enum(['cash', 'cheque', 'etransfer', 'other']),
  amount: MoneySchema, // > 0
  receivedOn: DateOnly, // ≤ company today
  reference: z.string().max(100).default(''),
});
export const PaymentSchema = z.object({
  id: Id,
  invoiceId: Id,
  method: z.enum(PAYMENT_METHODS),
  provider: z.enum(['stripe', 'manual']),
  amount: MoneySchema,
  surcharge: MoneySchema,
  cardBrand: z.string().nullable(),
  cardLast4: z.string().nullable(),
  cardFunding: z.enum(CARD_FUNDING).nullable(),
  receivedOn: DateOnly,
  reference: z.string(),
  refunded: MoneySchema, // invoice part
  refundedSurcharge: MoneySchema,
});
export const RefundCreateSchema = z.object({
  amount: MoneySchema,
  reason: z.string().max(500).default(''),
}); // invoice part; the surcharge share is added
export const AgingQuerySchema = z.object({ asOf: DateOnly.optional() }); // default company today
export const AGING_BUCKETS = ['current', '1-30', '31-60', '61-90', '91+'] as const;
export const AgingSchema = z.object({
  asOf: DateOnly,
  totals: z.record(z.enum(AGING_BUCKETS), MoneySchema),
  customers: z.array(
    z.object({
      customerId: Id,
      name: z.string(),
      creditLimit: MoneySchema.nullable(),
      buckets: z.record(z.enum(AGING_BUCKETS), MoneySchema),
      total: MoneySchema,
    }),
  ),
});
export const SurchargeSettingsSchema = z
  .object({
    enabled: z.boolean(),
    rateBp: z.int().min(1).max(240), // 2.40% is the Visa/Mastercard Canada cap (spec §6 item 6)
    noticeGivenOn: DateOnly.nullable(), // written notice to Stripe and the Mastercard webform
    attestNotified: z.boolean(),
    attestNotQuebec: z.boolean(),
  })
  .refine(
    (s) => !s.enabled || (s.noticeGivenOn !== null && s.attestNotified && s.attestNotQuebec),
    {
      path: ['enabled'],
      error: 'needs the notice date and both confirmations',
    },
  );
export const BillingSettingsSchema = z.object({
  depositBp: z.int().min(0).max(10_000), // SYNTHETIC 5000
  invoiceTerms: z.string().max(4000), // SYNTHETIC "Payment is due by the due date shown. …"
  presentation: PresentationSchema,
  surcharge: SurchargeSettingsSchema,
});
export const BILLING_DEFAULTS: BillingSettings; // surcharge.enabled false, rateBp 240
/** Customer-facing, frozen at issue; strict at every level like QuoteSnapshotSchema (no cost or margin key can parse). */
export const InvoiceSnapshotSchema = z.strictObject({
  number: z.string(),
  kind: z.enum(INVOICE_KINDS),
  issuedOn: DateOnly,
  dueOn: DateOnly.nullable(), // null on credit notes
  termsDays: z.int().min(0),
  units: UnitsSchema,
  customer: z.strictObject({
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    billingAddress: z.string(),
  }),
  site: z.strictObject({ address: z.string() }).nullable(),
  jobTitle: z.string(),
  quoteNumber: z.string().nullable(),
  creditedNumber: z.string().nullable(),
  presentation: PresentationSchema.strict(),
  terms: z.string(),
  notes: z.string(),
  lines: z.array(
    z.strictObject({
      description: z.string(),
      qty: z.int().positive(),
      unitPrice: SnapMoney,
      amount: SnapMoney,
      dimensions: z.array(z.strictObject(Dimensions)),
    }),
  ),
  subtotal: SnapMoney,
  taxes: z.array(
    z.strictObject({ code: z.string(), name: z.string(), rateBp: z.int(), amount: SnapMoney }),
  ),
  total: SnapMoney,
  totalInvoicedOnJob: SnapMoney.nullable(), // finals only (Review Focus 5)
});
export const PortalInvoiceSchema = z.object({
  company: z.object({
    name: z.string().nullable(),
    logoUrl: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address: z.string().nullable(),
    gstNumber: z.string().nullable(),
  }),
  invoice: InvoiceSnapshotSchema,
  status: z.enum(INVOICE_STATUSES),
  balance: MoneySchema,
  payments: z.array(
    z.object({
      id: Id,
      receivedOn: DateOnly,
      amount: MoneySchema,
      surcharge: MoneySchema,
      method: z.enum(PAYMENT_METHODS),
      cardLast4: z.string().nullable(),
    }),
  ),
  photos: z.array(z.object({ url: z.string(), tag: z.enum(['before', 'after', 'other']) })), // show_customer only
  pay: z
    .object({
      publishableKey: z.string(),
      minAmount: MoneySchema,
      customerSessionClientSecret: z.string().nullable(),
      surcharge: z.object({ rateBp: z.int(), notice: z.string() }).nullable(), // null when off or before the notice period ends
    })
    .nullable(), // null: Stripe not configured, credit note, or nothing owing
});
export const PaymentPreviewInputSchema = z.object({
  confirmationTokenId: z.string().regex(/^ctoken_[A-Za-z0-9]+$/),
  amount: MoneySchema,
});
export const PaymentPreviewSchema = z.object({
  amount: MoneySchema,
  surcharge: MoneySchema,
  total: MoneySchema,
  funding: z.enum(CARD_FUNDING),
  reason: z.enum(['APPLIED', 'DISABLED', 'NOT_CREDIT', 'QUEBEC', 'NO_ADDRESS', 'NOTICE_PERIOD']),
  brand: z.string().nullable(),
  last4: z.string().nullable(),
});
export const PayInputSchema = PaymentPreviewInputSchema.extend({ surcharge: MoneySchema }); // the surcharge the page showed
export const PayResultSchema = z.object({
  status: z.enum(['succeeded', 'processing', 'requires_action']),
  clientSecret: z.string().nullable(),
});
/** Phase 11's ledger rows (Task 12): signed cents as strings, local dates. */
export const LedgerDocumentRowSchema; // { id, number, kind, issuedOn, dueOn, jobNumber, customerName, creditedNumber, subtotal, tax, total }
export const LedgerTaxRowSchema; // { documentId, number, issuedOn, taxCode, name, rateBp, taxable, tax }
export const LedgerPaymentRowSchema; // { id, kind: 'payment' | 'refund', on, invoiceNumber, customerName, method, amount, surcharge, providerRef }

// comms.ts
export const CHANNELS = ['email', 'sms'] as const;
export const TEMPLATE_KEYS = [
  'quote.sent',
  'quote.follow-up',
  'quote.accepted',
  'quote.declined',
  'quote.question',
  'invoice.issued',
  'invoice.reminder',
  'creditnote.issued',
  'payment.receipt',
  'visit.appointment',
  'visit.reminder',
  'visit.changed',
  'visit.confirmed',
  'visit.change-requested',
  'visit.on-my-way',
  'message.custom',
] as const;
export const TEMPLATE_VARS: Readonly<Record<TemplateKey, readonly string[]>>; // e.g. invoice.reminder: company, customer, number, balance, dueOn, daysOverdue, link
export const MessageTemplateSchema = z.object({
  channel: z.enum(CHANNELS),
  key: z.enum(TEMPLATE_KEYS),
  subject: z.string().max(200).nullable(),
  body: z.string().min(1).max(10_000),
  isDefault: z.boolean(),
});
export const MessageTemplateUpdateSchema = z.object({
  subject: z.string().max(200).nullable(),
  body: z.string().min(1).max(10_000),
}); // unknown {{vars}} → 400 body
export const RemindersSettingsSchema = z.object({
  quoteFollowUp: z.object({
    enabled: z.boolean(),
    days: z.array(z.int().min(1).max(60)).min(1).max(3),
    channels: z.array(z.enum(CHANNELS)).min(1),
  }),
  paymentDue: z.object({
    enabled: z.boolean(),
    days: z.array(z.int().min(1).max(90)).min(1).max(3),
    channels: z.array(z.enum(CHANNELS)).min(1),
  }),
  quietStartHour: z.int().min(0).max(23), // send only from quietEndHour to quietStartHour
  quietEndHour: z.int().min(0).max(23),
});
export const REMINDERS_DEFAULTS: RemindersSettings; // SYNTHETIC: quote [3, 7] email; payment [1, 7] email+sms; 20 → 8
export const MessageSchema = z.object({
  id: Id,
  direction: z.enum(['out', 'in']),
  channel: z.enum(CHANNELS),
  template: z.enum(TEMPLATE_KEYS).nullable(),
  to: z.string(),
  from: z.string(),
  subject: z.string().nullable(),
  body: z.string(),
  status: z.enum(['queued', 'sent', 'failed', 'received', 'skipped']),
  error: z.string().nullable(),
  at: Timestamp,
});
export const MessageCreateSchema = z.object({
  channel: z.enum(CHANNELS),
  subject: z.string().max(200).nullable(),
  body: z.string().trim().min(1).max(5000),
});
export const DraftRequestSchema = z.object({
  channel: z.enum(CHANNELS),
  intent: z.string().trim().min(1).max(500),
});
export const IntegrationsSchema = z.object({
  mail: z.enum(['smtp', 'log']),
  stripe: z.enum(['test', 'live']).nullable(),
  sms: z.boolean(),
  llm: z.boolean(),
});
export const OnMyWaySchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export const OnMyWayResultSchema = z.object({
  sent: z.boolean(),
  etaMinutes: z.int().nullable(),
  smsUri: z.string().nullable(),
}); // smsUri when Twilio is off
```

- `contracts/src/billing.ts` also exports `invoiceStatus({ issued, kind, total, paid, credited }): InvoiceStatus` (pure; the api and the MSW mock share it, like `jobStatus`).
- queues.ts `JobData` adds:

```ts
readonly 'email.send': /* Phase 7 union */ | { readonly template: 'quote.sent' | 'quote.follow-up'; readonly quoteId: string }
  | { readonly template: 'invoice.issued' | 'invoice.reminder' | 'creditnote.issued'; readonly invoiceId: string; readonly reminderKey?: string }
  | { readonly template: 'payment.receipt'; readonly paymentId: string }
  | { readonly template: 'visit.changed'; readonly visitId: string }
  | { readonly template: 'message.custom'; readonly messageId: string };
readonly 'sms.send': JobData['email.send'] | { readonly template: 'visit.on-my-way'; readonly visitId: string; readonly etaMinutes: number | null };
readonly 'email.dead': JobData['email.send']; // dead letters: the payload pg-boss copies
readonly 'sms.dead': JobData['sms.send'];
readonly 'comms.reminder-sweep': Record<string, never>; // cron */15
```

- `QUEUE_OPTIONS`: `'email.send': { retryLimit: 5, retryBackoff: true, retryDelay: 30, deadLetter: 'email.dead' }`, `'sms.send': { retryLimit: 3, retryBackoff: true, retryDelay: 30, deadLetter: 'sms.dead' }`, `'email.dead': {}`, `'sms.dead': {}`, `'comms.reminder-sweep': {}`. `createQueues` creates the `*.dead` queues before the rest (pg-boss requires it).

Routes (billing.md / comms.md, same layout as sales.md: model table, route table with every status and code, changelog):

| Route                                                                   | Request                             | Response                                                                                                                                   |
| ----------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /invoices?status=&customerId=&overdue=&kind=`                      |                                     | `200 Invoice[]` (newest first)                                                                                                             |
| `GET /jobs/:id/invoices`                                                |                                     | `200 Invoice[]`                                                                                                                            |
| `POST /jobs/:id/invoices`                                               | `InvoiceCreate`                     | `201 Invoice` (DRAFT) · `404` · `422 NO_ACCEPTED_QUOTE` (deposit/progress) · `422 NOTHING_TO_INVOICE`                                      |
| `GET /invoices/:id`                                                     |                                     | `200 Invoice` · `404`                                                                                                                      |
| `PUT /invoices/:id`                                                     | `InvoiceUpdate`                     | `200` · `409 CONFLICT` · `409 INVOICE_ISSUED` · `400 lines.<i>.unitPrice` (negative on deposit/progress)                                   |
| `DELETE /invoices/:id`                                                  | `?version=`                         | `204` (DRAFT only) · `409 INVOICE_ISSUED`                                                                                                  |
| `POST /invoices/:id/issue`                                              | `Issue`                             | `200 IssueResult` · `409 CONFLICT` · `409 INVOICE_ISSUED` · `422 EMPTY_INVOICE` · `422 CREDIT_EXCEEDS_INVOICE`                             |
| `POST /invoices/:id/credit-notes`                                       | `CreditNoteCreate`                  | `201 Invoice` (credit DRAFT) · `422 NOT_ISSUED` · `422 CREDIT_EXCEEDS_INVOICE`                                                             |
| `POST /invoices/:id/link`                                               | `{}`                                | `201 { url, expiresAt }` · `422 NOT_ISSUED`                                                                                                |
| `GET /invoices/:id/pdf`                                                 |                                     | `200 application/pdf` (`INV-000012.pdf`; a draft is watermarked) · `503 EXTERNAL_SERVICE_ERROR`                                            |
| `GET /invoices/:id/payments`                                            |                                     | `200 Payment[]`                                                                                                                            |
| `POST /invoices/:id/payments`                                           | `ManualPayment` + `Idempotency-Key` | `201 Payment` · `400` (missing key) · `422 NOT_ISSUED` · `422 CREDIT_NOTE`                                                                 |
| `POST /payments/:id/refunds`                                            | `RefundCreate`                      | `201 Payment` · `422 REFUND_EXCEEDS_PAYMENT` · `502/503` (Stripe)                                                                          |
| `GET /payments/:id/receipt.pdf`                                         |                                     | `200 application/pdf`                                                                                                                      |
| `GET /aging?asOf=`                                                      |                                     | `200 Aging`                                                                                                                                |
| `GET/PUT /settings/billing`                                             | `BillingSettings`                   | `200` · `400 surcharge.rateBp` (> 240) · `400 surcharge.enabled`                                                                           |
| public `GET /customer-invoices/:token`                                  |                                     | `200 PortalInvoice` · `404` (every bad link)                                                                                               |
| public `GET /customer-invoices/:token/pdf`, `…/receipts/:paymentId/pdf` |                                     | `200 application/pdf` · `404`                                                                                                              |
| public `POST /customer-invoices/:token/payment-preview`                 | `PaymentPreviewInput`               | `200 PaymentPreview` · `404` · `400 amount` (< min or > balance) · `422 PAYMENTS_OFF`                                                      |
| public `POST /customer-invoices/:token/pay`                             | `PayInput`                          | `200 PayResult` · `404` · `400 amount` · `409 SURCHARGE_CHANGED` (body: the new `PaymentPreview`) · `402 CARD_DECLINED` (Stripe's message) |
| public `POST /webhooks/stripe`                                          | raw JSON + `Stripe-Signature`       | `200` · `400 BAD_SIGNATURE`                                                                                                                |
| `GET /jobs/:id/messages`, `POST /jobs/:id/messages`                     | `MessageCreate`                     | `200 Message[]` · `201 Message` (queued) · `422 NO_ADDRESS` · `422 SMS_NOT_CONFIGURED`                                                     |
| `POST /jobs/:id/message-drafts`                                         | `DraftRequest`                      | `200 { body }` · `404` (LLM not configured) · `503`                                                                                        |
| `GET /settings/message-templates`, `PUT …/:channel/:key`, `DELETE …`    | `MessageTemplateUpdate`             | `200 MessageTemplate[]` · `200` · `400 body` (unknown variable) · `204` (back to default)                                                  |
| `GET/PUT /settings/reminders`                                           | `RemindersSettings`                 | `200`                                                                                                                                      |
| `GET /settings/integrations`, `POST /settings/integrations/test-email`  | `{ to }`                            | `200 Integrations` · `200 { ok, error }`                                                                                                   |
| `POST /visits/:id/on-my-way`                                            | `OnMyWay`                           | `200 OnMyWayResult` · `404` · `422 NO_PHONE`                                                                                               |
| public `POST /webhooks/twilio/sms`                                      | form + `X-Twilio-Signature`         | `200 text/xml <Response/>` · `403`                                                                                                         |

- [ ] **Step 1: Write the failing tests**

```ts
// packages/contracts/src/phase9.test.ts
it('the surcharge setting refuses more than 2.40% and needs notice + attestations to enable', () => {
  const base = {
    enabled: false,
    rateBp: 240,
    noticeGivenOn: null,
    attestNotified: false,
    attestNotQuebec: false,
  };
  expect(SurchargeSettingsSchema.safeParse({ ...base, rateBp: 300 }).success).toBe(false);
  expect(SurchargeSettingsSchema.safeParse({ ...base, enabled: true }).success).toBe(false);
  expect(
    SurchargeSettingsSchema.safeParse({
      ...base,
      enabled: true,
      noticeGivenOn: '2027-03-01',
      attestNotified: true,
      attestNotQuebec: true,
    }).success,
  ).toBe(true);
});
it('BILLING_DEFAULTS and REMINDERS_DEFAULTS parse; the surcharge is off by default', () => {
  expect(BillingSettingsSchema.parse(BILLING_DEFAULTS).surcharge.enabled).toBe(false);
});
it.each([
  [{ issued: false, kind: 'deposit', total: 75311n, paid: 0n, credited: 0n }, 'DRAFT'],
  [{ issued: true, kind: 'deposit', total: 75311n, paid: 0n, credited: 0n }, 'OPEN'],
  [{ issued: true, kind: 'deposit', total: 75311n, paid: 30000n, credited: 0n }, 'PARTIAL'],
  [{ issued: true, kind: 'deposit', total: 75311n, paid: 75311n, credited: 0n }, 'PAID'],
  [{ issued: true, kind: 'deposit', total: 75311n, paid: 150622n, credited: 0n }, 'PAID'], // overpaid: balance −753.11, warning CREDIT_OWING
  [{ issued: true, kind: 'final', total: 30125n, paid: 0n, credited: 30125n }, 'CREDITED'],
  [{ issued: true, kind: 'credit', total: -10500n, paid: 0n, credited: 0n }, 'ISSUED'],
])('invoiceStatus %o → %s', (input, status) => {
  /* … */
});
it('every TEMPLATE_KEY has a TEMPLATE_VARS entry', () => {
  /* … */
});
it('PaymentPreviewInput rejects a non-ctoken id', () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail** — `pnpm exec vitest run packages/contracts/src/phase9.test.ts` → FAIL (`SurchargeSettingsSchema` is not exported).
- [ ] **Step 3: Write the contract docs and the zod files** with exactly the names above (`comms.md` gets the § Deliverability notes from Research), the queue types and options. Existing `email.send` senders still compile (their payloads are arms of the union). `main.ts` keeps logging until Task 6.
- [ ] **Step 4: Run the tests to verify they pass** (same command), then the gate.
- [ ] **Step 5: Commit and push at once** — `git add docs packages/contracts apps/api/src/shared/jobs && git commit -m "docs(contract): billing v1, comms v1; email/sms queue payloads and dead letters (Task 1)"`

**Deviations (as built, reconciled with Phases 7 and 8 on main):**

- **Names on main that differ from this plan's Base:** `mintToken(tx, subjectId, now, kind = 'quote', expiresAt = now + 90 d)` and `findToken(db, raw, now, kind = 'quote')` (Phase 7 Task 5–8 Deviations; not `mintToken(tx, kind, subjectId, now, days)`). The `email.send` handler lives in `apps/api/src/email-worker.ts` (Phase 7 Task 19), not `main.ts`: Task 6 replaces it there and `main.ts` only wires it. Quote links are `<base>/p/<token>` and appointment links `<base>/a/<token>`; the invoice link is `<base>/i/<token>`. `portal_tokens.subject_kind` has no CHECK, so `'invoice'` needs no migration.
- **Contract versions:** billing and comms are new (v1). `sales.md` stays v1.2 (`sales.ts` only exports its `SnapMoney` and `Dimensions`; no wire change); scheduling v1.2, field v1 and procurement v1.3 are untouched.
- Tax `rateBp` in `DocumentTotals`, `InvoiceSnapshot.taxes` and `LedgerTaxRow` is `BpSchema` (an integer string), as in `OptionTotalsSchema` and `QuoteSnapshotSchema`, not `z.int()`, so the invoice and quote documents read tax rows the same way. `percentBp`, `depositBp` and the surcharge `rateBp` stay integers.
- `ManualPayment.amount`, `RefundCreate.amount` and `PaymentPreviewInput.amount` (so also `PayInput.amount`) are a positive-cents schema (`/^[1-9]\d*$/`): zero, negative and zero-padded amounts are `400 amount` from the schema, in the api and the mock alike.
- Extra exports: `InvoiceListQuerySchema` (the `GET /invoices` query; `overdue` is a `z.stringbool()`), `INVOICE_WARNINGS`, `PHOTO_TAGS`, `SURCHARGE_REASONS`, `MESSAGE_STATUSES`, `InvoiceStatusInput`, `DraftSchema` (`{ body }`), `TestEmailSchema` and `TestEmailResultSchema`. `PortalInvoice.company` reuses `PortalQuoteSchema.shape.company`.
- `TEMPLATE_VARS` (the plan named only `invoice.reminder`'s): every key has `company` and `customer`; the full table is in `comms.md`.
- `queues.ts`: `quote.sent` and `quote.follow-up` join the existing quote arm of `email.send`, which gains an optional `reminderKey` like the invoice arm. `createQueues` creates every queue without a `deadLetter` before those with one (instead of a hand-kept order); `job-queue.test.ts` checks `email.send` and `sms.send` point at their dead letters on real pg-boss.
- `email.send` is a standard-policy pg-boss queue that does not enforce `singletonKey` (Phase 7 Deviations), so the reminder guard is the `reminders_sent` row alone, as planned; spec §4's reminders row now says so instead of "`singletonKey` per document + reminder".

### Task 2: Migration `0010_billing_comms`

**Files:**

- Create: `apps/api/prisma/migrations/0010_billing_comms/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (block `// ── billing + comms (0010_billing_comms) ── keep this block contiguous`; back-relations `invoices Invoice[]` on `Job` and `Customer`; `stripeCustomerId String? @unique @map("stripe_customer_id")` and `remindersOptOut Boolean @default(false) @map("reminders_opt_out")` on `Customer`; `billing Json @default("{}")` on `InstanceSettings`)
- Test: `apps/api/src/shared/db/schema.test.ts` (extend), `apps/api/src/shared/db/job-progress.test.ts` (extend)

**Interfaces** (std columns `id uuid v7, created_at, updated_at, version int, created_by` unless noted):

- `invoices(job_id uuid NOT NULL → jobs RESTRICT, customer_id uuid NOT NULL → customers RESTRICT, kind text CHECK IN ('deposit','progress','final','credit'), number text UNIQUE NULL, quote_revision_id uuid NULL → quote_revisions RESTRICT, option_id uuid NULL, percent_bp int NULL CHECK (percent_bp BETWEEN 1 AND 10000), credited_invoice_id uuid NULL → invoices RESTRICT, presentation jsonb, terms text DEFAULT '', notes text DEFAULT '', due_on date NULL, issued_on date NULL, overdue_at timestamptz NULL, issued_at timestamptz NULL, snapshot jsonb NULL, subtotal_cents bigint DEFAULT 0, tax_cents bigint DEFAULT 0, total_cents bigint DEFAULT 0)`; CHECKs: `(kind = 'credit') = (credited_invoice_id IS NOT NULL)`; `issued_at IS NULL OR (number IS NOT NULL AND issued_on IS NOT NULL AND snapshot IS NOT NULL)`; `kind = 'credit' OR issued_at IS NULL OR (due_on IS NOT NULL AND overdue_at IS NOT NULL)`; `kind <> 'credit' OR total_cents <= 0`; `total_cents = subtotal_cents + tax_cents`. Indexes `(job_id)`, `(customer_id)`, `(credited_invoice_id)`.
- `invoice_lines(invoice_id → invoices CASCADE, sort int, description text, qty int CHECK > 0, unit_price_cents bigint, amount_cents bigint, tax_code_ids uuid[] DEFAULT '{}', source_invoice_id uuid NULL → invoices RESTRICT, job_item_id uuid NULL → job_items RESTRICT, dimensions jsonb DEFAULT '[]')`, `CHECK (amount_cents = unit_price_cents * qty)`.
- `invoice_tax_lines(invoice_id → invoices CASCADE, tax_code_id uuid → tax_codes RESTRICT, code text, name text, rate_bp int, taxable_cents bigint, tax_cents bigint, UNIQUE (invoice_id, tax_code_id))` — written only at issue.
- `payments(invoice_id → invoices RESTRICT, provider text CHECK IN ('stripe','manual'), provider_ref text UNIQUE NULL, method text CHECK IN ('card','cash','cheque','etransfer','other'), amount_cents bigint CHECK > 0, surcharge_cents bigint DEFAULT 0 CHECK >= 0, card_brand text NULL, card_last4 text NULL, card_funding text NULL, received_at timestamptz, received_on date, reference text DEFAULT '')`, `CHECK (provider = 'manual' OR provider_ref IS NOT NULL)`, `CHECK (surcharge_cents = 0 OR card_funding = 'credit')`, index `(invoice_id)`.
- `refunds(payment_id → payments RESTRICT, provider_ref text UNIQUE NULL, amount_cents bigint CHECK > 0, surcharge_cents bigint DEFAULT 0 CHECK >= 0, refunded_at timestamptz, refunded_on date, reason text DEFAULT '')`, index `(payment_id)`.
- `webhook_events(provider text, event_id text, type text, received_at timestamptz, UNIQUE (provider, event_id))` (no version/created_by).
- `messages(direction text CHECK IN ('out','in'), channel text CHECK IN ('email','sms'), template text NULL, job_id uuid NULL → jobs RESTRICT, customer_id uuid NULL → customers RESTRICT, "to" text, "from" text, subject text NULL, body text, status text CHECK IN ('queued','sent','failed','received','skipped'), provider_ref text NULL, error text NULL, queue_job_id uuid UNIQUE NULL, sent_at timestamptz NULL)`, index `(job_id, created_at)`.
- `message_templates(channel text, key text, subject text NULL, body text, UNIQUE (channel, key))` (overrides only).
- `reminders_sent(subject_kind text, subject_id uuid, key text, sent_at timestamptz, UNIQUE (subject_kind, subject_id, key))` (no version/created_by).
- `numbering_sequences`: `INSERT ('CREDIT', 'CN-') ON CONFLICT DO NOTHING`.
- Triggers (plpgsql, like `quote_revision_immutable`):
  - `invoice_issued_immutable` BEFORE UPDATE OR DELETE ON invoices: when `OLD.issued_at IS NOT NULL` raise on DELETE, or on any change to `job_id, customer_id, kind, number, quote_revision_id, option_id, percent_bp, credited_invoice_id, presentation, terms, notes, due_on, issued_on, overdue_at, issued_at, snapshot, subtotal_cents, tax_cents, total_cents`.
  - `invoice_children_immutable` BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines and invoice_tax_lines: raise when the parent invoice is issued. The issue flow writes the tax rows first and sets `issued_at` last, in one transaction, so no exception is needed.
  - `money_rows_append_only` BEFORE UPDATE OR DELETE ON payments, refunds: always raise.
- Views:

```sql
CREATE VIEW v_invoice_balance AS
SELECT i.id AS invoice_id, i.job_id, i.customer_id, i.kind, i.issued_at, i.overdue_at, i.total_cents,
  COALESCE((SELECT sum(p.amount_cents) FROM payments p WHERE p.invoice_id = i.id), 0)
    - COALESCE((SELECT sum(r.amount_cents) FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE p.invoice_id = i.id), 0) AS paid_cents,
  COALESCE((SELECT -sum(c.total_cents) FROM invoices c WHERE c.credited_invoice_id = i.id AND c.issued_at IS NOT NULL), 0) AS credited_cents
FROM invoices i;  -- balance = total − paid − credited, computed by the caller (and in v_job_progress)

CREATE OR REPLACE VIEW v_job_progress AS … -- every 0007 column unchanged, then:
  (SELECT min(b.issued_at) FROM v_invoice_balance b WHERE b.job_id = j.id AND b.kind <> 'credit' AND b.issued_at IS NOT NULL) AS invoiced_at,
  (SELECT CASE WHEN bool_or(b.kind = 'final') AND sum(b.total_cents - b.paid_cents - b.credited_cents) <= 0
     THEN (SELECT max(p.received_at) FROM payments p JOIN invoices i2 ON i2.id = p.invoice_id WHERE i2.job_id = j.id) END
     FROM v_invoice_balance b WHERE b.job_id = j.id AND b.kind <> 'credit' AND b.issued_at IS NOT NULL) AS paid_at,
  (SELECT min(b.overdue_at) FROM v_invoice_balance b WHERE b.job_id = j.id AND b.kind <> 'credit'
     AND b.total_cents - b.paid_cents - b.credited_cents > 0 AND b.overdue_at <= now()) AS invoice_overdue_since
-- shortcut: a final invoice credited to zero with nothing paid leaves paid_at NULL (the job stays INVOICED); fine for one owner.

CREATE VIEW v_billing_documents AS …  -- issued invoices and credit notes: id, number, kind, issued_on, due_on, job number, customer name, credited number, subtotal/tax/total cents
CREATE VIEW v_billing_tax_lines AS …  -- invoice_tax_lines joined to issued documents with number + issued_on
CREATE VIEW v_billing_payments AS … -- payments (kind 'payment', +amount, +surcharge, received_on) UNION ALL refunds (kind 'refund', −amount, −surcharge, refunded_on)
```

- `paid_at` returns `NULL` when the job has payments but no issued final invoice — a balance of zero on a deposit alone is not "paid".

- [ ] **Step 1: Write the failing tests**

```ts
// schema.test.ts
it('an issued invoice refuses UPDATE of its total and DELETE; a draft allows both', async () => {
  /* raw SQL → P2010/P0001 */
});
it('adding, changing or removing a line of an issued invoice raises', async () => {
  /* … */
});
it('payments and refunds are append-only', async () => {
  /* … */
});
it('two payments with the same provider_ref violate the unique index', async () => {
  /* … */
});
it('a surcharge on a debit payment violates payments_surcharge_check', async () => {
  /* … */
});
it('a credit note without credited_invoice_id, or with a positive total, is refused', async () => {
  /* … */
});
it("numbering has a CREDIT row with prefix 'CN-'", async () => {
  /* … */
});
// job-progress.test.ts
it('INVOICED after a deposit is issued; PAID only when a final invoice exists and the job balance is ≤ 0', async () => {
  /* … */
});
it('INVOICE_OVERDUE once overdue_at has passed and a balance remains; not before', async () => {
  /* overdue_at = now() − 1 min vs now() + 1 min; no offsets */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/db` → FAIL (no `invoices`).
- [ ] **Step 3: Implement.** Base SQL from `prisma migrate diff --from-schema-datamodel <main's schema> --to-schema-datamodel prisma/schema.prisma --script`; append the CHECKs, triggers, the seed row and the views by hand (as `0005` and `0007` did). Uuid arrays are nullable with a `'{}'` default (Prisma scalar lists, Phase 6 deviation). Views are not modelled in Prisma.
- [ ] **Step 4: Run** the same command, then the gate → PASS. `jobStatus` fixtures in `phase6.test.ts` are unchanged.
- [ ] **Step 5: Commit** — `git add apps/api && git commit -m "feat(api): 0010_billing_comms: invoices, payments, refunds, messages, reminders; immutability triggers; ledger views; job progress"`

**Deviations (as built):**

- `instance_settings.surcharge` (an unused `{}` column from `0001`) is **dropped**: `BillingSettings`, surcharge included, lives in the new `billing` column, so there is one place to read it. `reminders` (also `{}` from `0001`) holds `RemindersSettings` as planned.
- Prisma needs both sides of every relation, so `JobItem.invoiceLines`, `QuoteRevision.invoices` and `TaxCode.invoiceTaxLines` are added beside the planned back-relations; the two invoice self-relations are named `CreditNotes` and `LessLines`. `webhook_events` and `reminders_sent` have a uuid `id` primary key (Prisma needs one) and no version/created_by. `option_id` has no FK, as planned.
- Extra CHECKs beyond the plan's: `invoices_kind_check`, `invoices_percent_bp_check`, `invoice_lines_qty_check`, `payments_{provider,method,card_funding,amount,surcharge_cents}_check`, `refunds_{amount,surcharge_cents}_check`, `messages_{direction,channel,status}_check`, `message_templates_channel_check`. The plan's CHECKs are named `invoices_credit_check`, `invoices_issued_check`, `invoices_due_check`, `invoices_credit_total_check`, `invoices_total_check`, `invoice_lines_amount_check`, `payments_provider_ref_check` and `payments_surcharge_check`.
- `invoice_issued_immutable` lets row bookkeeping (`version`, `updated_at`, `created_by`) change on an issued document, so an optimistic-lock bump never fails; every document column raises. The children trigger is one function (`invoice_child_immutable`) on both `invoice_lines` and `invoice_tax_lines`.
- `v_billing_documents.customer_name` and `v_billing_payments.customer_name` come from the frozen snapshot (`snapshot->'customer'->>'name'`), so renaming a customer never rewrites the ledger. The ledger views' columns: documents `id, number, kind, issued_on, due_on, job_number, customer_name, credited_number, subtotal_cents, tax_cents, total_cents`; tax lines `document_id, number, issued_on, tax_code, name, rate_bp, taxable_cents, tax_cents`; payments `id, kind, on, invoice_number, customer_name, method, amount_cents, surcharge_cents, provider_ref` (refunds negative). `v_invoice_balance`'s sums are `numeric`; cast in the repo.
- Extra tests: the line amount CHECK, the issued CHECK, `reminders_sent` `ON CONFLICT DO NOTHING` + `webhook_events` uniqueness, the new customer/settings columns (and `surcharge` gone), the payments ledger view summing a surcharged payment and its refund (77118 − 30720 → 45311 + 1087), a draft invoice not making a job `INVOICED`, and a refund reopening the job balance until a credit note closes it.

---

## Lane A: pure billing

### Task 3: `packages/pricing/src/billing.ts`

**Files:**

- Create: `packages/pricing/src/billing.ts`, `packages/pricing/src/billing.test.ts`
- Modify: `packages/pricing/src/index.ts`, the money lint file glob (add `apps/api/src/modules/billing/**` if not covered)

**Interfaces:**

```ts
import { Money } from '@openglazier/core/units';
import type { TaxCode } from './tax.js';

export interface BillLine {
  readonly description: string;
  readonly qty: number;
  readonly unitPrice: Money;
  readonly taxCodes: readonly TaxCode[];
  readonly sourceInvoiceId: string | null;
}
/** Deposit/progress: one line per distinct tax-code set of the accepted option, group subtotal × percent (half-up). */
export function percentLines(
  option: readonly { readonly amount: Money; readonly taxCodes: readonly TaxCode[] }[],
  percentBp: bigint,
  label: string, // "Deposit 50% of Quote Q-000012 Option A"
): BillLine[];
/** Final: the accepted lines at full value, then "Less <number> <kind>" for every earlier line with its codes. */
export function finalLines(
  accepted: readonly BillLine[],
  earlier: readonly {
    readonly number: string;
    readonly kind: 'deposit' | 'progress';
    readonly lines: readonly BillLine[];
  }[],
): BillLine[];
export interface DocumentTotals {
  readonly subtotal: Money;
  readonly taxes: readonly {
    readonly code: TaxCode;
    readonly taxable: Money;
    readonly amount: Money;
  }[];
  readonly total: Money;
}
/** computeTax(…, 'per-invoice') over the document's own lines. */
export function documentTotals(lines: readonly BillLine[]): DocumentTotals;

export type CardFunding = 'credit' | 'debit' | 'prepaid' | 'unknown';
export interface CardFacts {
  readonly funding: CardFunding;
  readonly country: string | null; // ISO 3166-1 alpha-2 of the billing address
  readonly state: string | null;
  readonly postalCode: string | null;
}
export interface SurchargeRule {
  readonly enabled: boolean;
  readonly rateBp: bigint;
  readonly noticeGivenOn: string | null; // YYYY-MM-DD
  readonly today: string; // company-local YYYY-MM-DD
  readonly customerProvince: string;
}
export const SURCHARGE_CAP_BP = 240n;
export type SurchargeReason =
  'APPLIED' | 'DISABLED' | 'NOT_CREDIT' | 'QUEBEC' | 'NO_ADDRESS' | 'NOTICE_PERIOD';
export function surchargeFor(
  base: Money,
  card: CardFacts,
  rule: SurchargeRule,
): { amount: Money; reason: SurchargeReason };
/** Cumulative proration: the surcharge share of refunding `refundBase` after `alreadyRefundedBase`, half-up; a full refund returns exactly `surcharge`. */
export function refundSurcharge(
  base: Money,
  surcharge: Money,
  alreadyRefundedBase: Money,
  refundBase: Money,
): Money;
/** Splits an amount refunded in the Stripe Dashboard (of the total charged) into invoice part and surcharge part, cumulatively. */
export function splitRefund(
  charged: Money,
  surcharge: Money,
  alreadyRefunded: Money,
  refund: Money,
): { base: Money; surcharge: Money };
export type AgingBucket = 'current' | '1-30' | '31-60' | '61-90' | '91+';
export function agingBucket(dueOn: string, asOf: string): AgingBucket; // days = asOf − dueOn (calendar), ≤ 0 → current
```

- `surchargeFor` order: `!enabled` → DISABLED; `noticeGivenOn === null || daysBetween(noticeGivenOn, today) < 30` → NOTICE_PERIOD; `funding !== 'credit'` → NOT_CREDIT; `customerProvince === 'QC' || (country === 'CA' && (state === 'QC' || /^[GHJ]/i.test(postalCode ?? '')))` → QUEBEC; `country === null || (country === 'CA' && postalCode === null)` → NO_ADDRESS; else `Money.cents((base.cents * min(rateBp, 240n)) / 10_000n)` with the comment `// round down: the surcharge must never exceed the 2.4% cap`.
- Date arithmetic uses the UTC-noon trick on `YYYY-MM-DD` strings (no timezone); it matches Phase 7's `addDays`.

- [ ] **Step 1: Write the failing tests** (every number hand-calculated; the fixture is Phase 5's Option A: $1,234.50 × 1 + $100.00 × 2, GST 5%)

```ts
const GST = { id: 'gst', name: 'GST', rateBp: 500n };
const optionA = [
  { amount: Money.cents(123450), taxCodes: [GST] },
  { amount: Money.cents(20000), taxCodes: [GST] },
];
it('deposit 50%: $717.25 + GST $35.86 (35.8625 half-up) = $753.11', () => {
  const t = documentTotals(percentLines(optionA, 5000n, 'Deposit 50%'));
  expect([t.subtotal.cents, t.taxes[0]?.amount.cents, t.total.cents]).toEqual([
    71725n,
    3586n,
    75311n,
  ]);
});
it('progress 30%: $430.35 + $21.52 (21.5175) = $451.87', () => {
  /* … */
});
it('final after deposit and progress: $286.90 + $14.35 (14.345) = $301.25; the three total $1,506.23 (the quote)', () => {
  /* … */
});
it('final after a deposit only: $717.25 + $35.86 = $753.11; the job totals $1,506.22, 1¢ under the quote (Review Focus 5)', () => {
  /* … */
});
it('a GST line and an exempt line make two deposit lines, each with its own codes', () => {
  /* $100.00 GST + $50.00 exempt at 50% → $50.00 (GST $2.50) + $25.00 (no tax) */
});
it('credit notes mirror charges: −$12.35 → GST −$0.62 (−0.6175 half-up on the magnitude), total −$12.97', () => {
  /* … */
});
describe('surchargeFor on $753.11 at 2.40% (Review Focus 3)', () => {
  const on = {
    enabled: true,
    rateBp: 240n,
    noticeGivenOn: '2027-03-01',
    today: '2027-03-31',
    customerProvince: 'AB',
  };
  const visa = { funding: 'credit', country: 'CA', state: 'AB', postalCode: 'K1A 0B1' } as const;
  it.each([
    ['credit → $18.07 (1807.464 ¢ rounded down)', visa, on, 1807n, 'APPLIED'],
    ['debit → 0', { ...visa, funding: 'debit' }, on, 0n, 'NOT_CREDIT'],
    ['prepaid → 0', { ...visa, funding: 'prepaid' }, on, 0n, 'NOT_CREDIT'],
    ['unknown funding → 0', { ...visa, funding: 'unknown' }, on, 0n, 'NOT_CREDIT'],
    ['Quebec by province → 0', { ...visa, state: 'QC' }, on, 0n, 'QUEBEC'],
    [
      'Quebec by postal code H → 0',
      { ...visa, state: null, postalCode: 'H2X 1Y4' },
      on,
      0n,
      'QUEBEC',
    ],
    ['Quebec customer → 0', visa, { ...on, customerProvince: 'QC' }, 0n, 'QUEBEC'],
    [
      'no billing address → 0',
      { ...visa, country: null, state: null, postalCode: null },
      on,
      0n,
      'NO_ADDRESS',
    ],
    ['disabled → 0', visa, { ...on, enabled: false }, 0n, 'DISABLED'],
    ['day 29 of the notice → 0', visa, { ...on, today: '2027-03-30' }, 0n, 'NOTICE_PERIOD'],
    ['3.00% stored → clamped to 2.40%: $18.07', visa, { ...on, rateBp: 300n }, 1807n, 'APPLIED'],
  ])('%s', (_name, card, rule, cents, reason) => {
    /* … */
  });
  it('$100.21 → $2.40, never $2.41', () => {
    /* 240.504 ¢ */
  });
  it('property: 0 ≤ surcharge ≤ base × 2.4% for every base ≤ $1,000,000', () => {
    /* fast-check */
  });
});
it('refundSurcharge: $300.00 of $753.11 → 720 ¢; then the remaining $453.11 → 1087 ¢; sum 1807 (Review Focus 8)', () => {
  /* … */
});
it('splitRefund: a $307.20 Dashboard refund of $771.18 → base $300.00 + surcharge $7.20', () => {
  /* … */
});
it('property: refunding a payment in any number of parts returns exactly the surcharge', () => {
  /* fast-check */
});
it.each([
  ['2027-03-31', 'current'],
  ['2027-03-01', '1-30'],
  ['2027-02-28', '31-60'],
  ['2026-12-31', '61-90'],
  ['2026-12-30', '91+'],
])('agingBucket(due %s, as of 2027-03-31) → %s', (due, bucket) => {
  /* 0, 30, 31, 90, 91 days */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/pricing/src/billing.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** with `Money` only (`mulBp`, `mulFrac`, bigint division only in `surchargeFor`); `documentTotals` calls `computeTax`.
- [ ] **Step 4: Run** the same command, then the gate (pricing coverage ≥ 90%) → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(pricing): invoice lines, totals, surcharge, refund split, aging (Task 3)"`

### Task 4: Invoice, credit-note and receipt HTML (`packages/documents`)

**Files:**

- Create: `packages/documents/src/invoice.ts`, `invoice.test.ts`, `receipt.ts`, `receipt.test.ts`
- Modify: `packages/documents/src/index.ts`, `fixtures.test-support.ts` (a SYNTHETIC `InvoiceSnapshot`)

**Interfaces:**

```ts
/** From the frozen snapshot only. Credit notes print "Credit note CN-000003 for INV-000012" and negative amounts. */
export function invoiceHtml(
  s: InvoiceSnapshot,
  b: Branding,
  opts: {
    readonly portalUrl: string | null;
    readonly draft: boolean;
    readonly balance: { cents: string } | null;
  },
): string;
export function receiptHtml(
  r: {
    readonly invoiceNumber: string;
    readonly receivedOn: string;
    readonly method: PaymentMethod;
    readonly card: { readonly brand: string; readonly last4: string } | null;
    readonly amount: { cents: string };
    readonly surcharge: { cents: string };
    readonly balanceAfter: { cents: string };
    readonly customerName: string;
  },
  b: Branding,
): string;
```

- `InvoiceSnapshot` (Task 1's `InvoiceSnapshotSchema`): `number, kind, issuedOn, dueOn, termsDays, units, customer { name, email, phone, billingAddress }, site, jobTitle, quoteNumber, creditedNumber, presentation, terms, notes, lines [{ description, qty, unitPrice, amount, dimensions }], subtotal, taxes [{ code, name, rateBp, amount }], total, totalInvoicedOnJob` (`totalInvoicedOnJob` only on finals, Review Focus 5).
- The invoice prints, always: company name, address, GST number (CRA ≥ $100), the date, the number, the customer's name (≥ $500), the terms ("Due on receipt" or "Net 30 — due 31 March 2027"), each line's description, GST per code and the total. Summary mode prints one row per document kind label. A QR code + link when `portalUrl` is set (reuse `uqr`, as the quote does). A draft carries the quote's DRAFT watermark class.
- The receipt prints the payment amount, then **"Credit card surcharge (not subject to GST)"** as its own line when > 0, the total charged, the card brand and last four, and the balance after.

- [ ] **Step 1: Write the failing tests**

```ts
it('prints the CRA fields: GST number, date, number, customer, terms, per-code GST, total', () => {
  /* … */
});
it('a final invoice prints the Less-deposit line and "Total invoiced on this job $1,506.22"', () => {
  /* … */
});
it('a credit note prints "Credit note CN-000003 for INV-000012" and −$105.00', () => {
  /* … */
});
it('escapes "Smith & Sons <Ltd>" and "O\'Brien 🪟" (as the quote test does)', () => {
  /* … */
});
it('the receipt shows the surcharge as a separate line and the charged total $771.18', () => {
  /* … */
});
it('no cost or margin key can reach the snapshot (strict schema)', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run packages/documents` → FAIL.
- [ ] **Step 3: Implement** with `layout(b, title, body)`, `esc`, `longDate` (no new CSS beyond `layout`'s).
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(documents): invoice, credit note and receipt templates (Task 4)"`

**Deviations (Lane A, as built):**

- `finalLines`' earlier invoices also carry `id`, so every "Less …" line gets its `sourceInvoiceId` (the interface above had only `number`).
- The notice period uses contracts' `addDays`: no surcharge while `addDays(noticeGivenOn, SURCHARGE_NOTICE_DAYS) > today` (`SURCHARGE_NOTICE_DAYS = 30`, exported). `surchargeFor` throws `RangeError` on a negative base and treats a negative stored rate as 0, as well as clamping above 240 bp.
- `surchargeFor` trims and upper-cases the card country, state and postal code and the customer province before the Quebec and address checks (a browser-entered `" h2x"` or `ca` must not pass); a blank postal code counts as missing.
- `splitRefund` is `refundSurcharge` over the charged total (one cumulative, half-up proration for both).
- The money lint glob already covered `apps/api/src/modules/billing/**`: unchanged.
- `quote.ts` now exports `money` and `optionSection`, which take any `{ label, lines, subtotal, taxes, total }`. Invoices and credit notes reuse them, so summary mode prints one row labelled by the document kind (Deposit, Progress invoice, Final invoice, Credit note). Quote output is unchanged.
- A negative balance prints "Credit owing $x" (invoice and receipt; Review Focus 2). A credit note's QR caption is "View online". The receipt's last line is "Balance remaining $x"; non-card payments print the method's label (`etransfer` → "Interac e-Transfer").
- Dates print through `calendarDate` (en-CA long, "March 31, 2027"), like the other documents.

---

## Lane B: api comms

### Task 5: `MailTransport` (SMTP adapter, fake, log), templates

**Files:**

- Create: `apps/api/src/shared/mail/mail-transport.ts`, `shared/mail/smtp.ts`, `shared/mail/mail-transport.test.ts`, `apps/api/src/modules/comms/templates.ts`, `modules/comms/templates.test.ts`
- Modify: `apps/api/src/config.ts` (+ test), `apps/api/package.json` (`nodemailer`, dev `@types/nodemailer`)

**Interfaces:**

```ts
// shared/mail/mail-transport.ts
export interface MailMessage {
  readonly to: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly attachments: readonly {
    readonly filename: string;
    readonly content: Uint8Array;
    readonly contentType: string;
  }[];
}
export class MailRejectedError extends Error {
  constructor(readonly response: string) {
    super(response);
  }
} // permanent (5xx): do not retry
export interface MailTransport {
  readonly kind: 'smtp' | 'log';
  send(m: MailMessage): Promise<{ readonly messageId: string }>; // throws MailRejectedError (permanent) or anything else (retry)
  verify(): Promise<void>; // the Settings test button
}
export function createFakeMailTransport(): MailTransport & {
  readonly sent: MailMessage[];
  failNext(err: Error): void;
};
export function createLogMailTransport(log: Logger): MailTransport; // SMTP_URL unset: logs to/subject only, never the body
// shared/mail/smtp.ts
export function createSmtpTransport(o: { url: string; from: string }): MailTransport; // nodemailer createTransport(url); responseCode ≥ 500 → MailRejectedError
// modules/comms/templates.ts
export const DEFAULT_TEMPLATES: Readonly<
  Record<Channel, Partial<Record<TemplateKey, { subject: string | null; body: string }>>>
>; // SYNTHETIC wording
export function renderTemplate(text: string, vars: Readonly<Record<string, string>>): string; // {{ name }} only; a missing var renders ''
export function unknownVariables(text: string, key: TemplateKey): string[]; // for PUT validation
export function toHtml(text: string): string; // esc() each paragraph, <br> for newlines, https:// links become <a>
export async function templateFor(
  db: Tx,
  channel: Channel,
  key: TemplateKey,
): Promise<{ subject: string | null; body: string }>; // override or default
```

- config.ts adds optional `SMTP_URL` (`smtp://` or `smtps://`, may hold credentials), `MAIL_FROM` (required when `SMTP_URL` is set: `Name <addr@domain>`), `STRIPE_SECRET_KEY` (`^sk_(test|live)_`), `STRIPE_PUBLISHABLE_KEY` (`^pk_(test|live)_`, same mode as the secret), `STRIPE_WEBHOOK_SECRET` (`^whsec_`), `TWILIO_ACCOUNT_SID` (`^AC`), `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (E.164 or `^MG`), `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`. Each group is all-or-nothing (a refine names the missing one). `Config` exposes them as `stripe: { secretKey, publishableKey, webhookSecret } | null`, etc.
- Email footer (every template, CASL identification): company name, address, phone, email; reminder templates add "Reply STOP to stop reminders." (SMS) or "Reply to this email to stop reminders." (email).

- [ ] **Step 1: Write the failing tests**

```ts
it('renderTemplate fills {{ customer }} and {{balance}}, leaves no braces, and never evaluates code', () => {
  expect(
    renderTemplate('Hi {{ customer }}, {{balance}} {{constructor}}', {
      customer: 'Jo',
      balance: '$753.11',
    }),
  ).toBe('Hi Jo, $753.11 ');
});
it('unknownVariables flags {{ secret }} on invoice.reminder', () => {
  /* … */
});
it('toHtml escapes <script> and links https://example.com/i/abc', () => {
  /* … */
});
it('the SMTP adapter maps a 550 to MailRejectedError and a 421 to a plain error', async () => {
  /* nodemailer stream transport or a stub transporter */
});
it('the log transport never logs the body', async () => {
  /* pino destination capture */
});
it('config: SMTP_URL without MAIL_FROM fails; a pk_live with an sk_test fails', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/shared/mail src/modules/comms src/config.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `createSmtpTransport` builds one pooled nodemailer transporter (`pool: true, maxConnections: 2`), `connectionTimeout`/`socketTimeout` 10 s.
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(comms): MailTransport port with SMTP, log and fake adapters; {{variable}} templates (Task 5)"`

### Task 6: Real email and SMS sending, dead letters, the message log

**Files:**

- Create: `apps/api/src/modules/comms/send.ts`, `modules/comms/send.test.ts`, `apps/api/src/shared/sms/sms-gateway.ts`, `shared/sms/twilio.ts`, `shared/sms/twilio.test.ts`, `modules/comms/index.ts`
- Modify: `apps/api/src/main.ts` (replace the log-only `email.send` handler; add `sms.send`, `email.dead`, `sms.dead`; build the adapters), `apps/api/src/modules/sales/index.ts` (export what `send.ts` needs to load a quote's customer and link)

**Interfaces:**

```ts
// shared/sms/sms-gateway.ts
export interface SmsGateway {
  send(to: string, body: string): Promise<{ readonly sid: string }>; // throws SmsRejectedError (4xx from Twilio: bad number, opted out) or other (retry)
}
export function createFakeSmsGateway(): SmsGateway & {
  readonly sent: { to: string; body: string }[];
};
// shared/sms/twilio.ts
export function createTwilioSms(o: {
  accountSid: string;
  authToken: string;
  from: string;
  fetch?: typeof fetch;
}): SmsGateway;
export function twilioSignature(
  authToken: string,
  url: string,
  params: Readonly<Record<string, string>>,
): string; // base64 HMAC-SHA1
// modules/comms/send.ts
export interface Outgoing {
  readonly channel: Channel;
  readonly template: TemplateKey;
  readonly jobId: string | null;
  readonly customerId: string | null;
  readonly to: string | null;
  readonly vars: Record<string, string>;
  readonly attachments: MailMessage['attachments'];
}
/** Loads whatever the payload names and builds the message, or null when it should be dropped (e.g. a reminder for a paid invoice). */
export function buildOutgoing(
  deps: SendDeps,
  data: JobData['email.send'] | JobData['sms.send'],
  channel: Channel,
): Promise<Outgoing | null>;
export function createSendHandlers(deps: SendDeps): {
  email: Handler<'email.send'>;
  sms: Handler<'sms.send'>;
  emailDead: Handler<'email.dead'>;
  smsDead: Handler<'sms.dead'>;
};
export interface SendDeps {
  prisma: PrismaClient;
  mail: MailTransport;
  sms: SmsGateway | null;
  pdf: PdfRenderer;
  storage: ObjectStorage;
  clock: () => Date;
  log: Logger;
}
```

- Handler flow (both channels): `messages` row upserted by `queue_job_id = ctx.jobId`; already `sent`/`skipped` → return (idempotent retry). `buildOutgoing` → null → status `skipped`, no diary. No address → `skipped`, pinned diary "Not emailed: <customer> has no email address (<template>)". Owner templates (`quote.accepted`, `visit.confirmed`, …) go to `company_profile.email` and write no customer diary entry. Render subject/body from `templateFor` + vars; documents attach their PDF (`invoiceHtml`/`quoteHtml`/`receiptHtml` → `pdf.render`). Send. Success → `sent`, `provider_ref`, `sent_at`, diary `email`/`sms` entry "Email to Jo Smith <jo@example.com>: <subject>\n\n<body>" (G6). `MailRejectedError`/`SmsRejectedError` → `failed`, `error`, pinned diary "Email to … failed: <response>", return (no retry). Other errors → rethrow (pg-boss retries). Dead-letter handlers: mark the message `failed` and pin "Email to … failed after 5 tries: <last error>". `shortcut: a crash between the SMTP accept and the messages update resends once on retry`.
- `quote.accepted`/`declined`/`question` (Phase 5) and `visit.*` (Phase 7) now send for real; `quote.sent`, `invoice.issued`, `creditnote.issued`, `payment.receipt` also queue an `sms.send` twin when SMS is configured and the customer has a phone (`invoice.issued` and reminders only; receipts are email-only).
- `main.ts` builds `mail = config.smtp ? createSmtpTransport(config.smtp) : createLogMailTransport(log)` and `sms = config.twilio ? createTwilioSms(config.twilio) : null`; the `sms.send` worker runs with concurrency 1 and waits 1 s after each send (spec §4).

- [ ] **Step 1: Write the failing tests** (`buildDbTestApp`, fake mail/SMS, fake PDF)

```ts
it('quote.accepted is mailed to the company email; no customer diary entry', async () => {
  /* … */
});
it('invoice.issued mails the customer with the PDF attached and adds an email diary entry; SMS twin when configured', async () => {
  /* … */
});
it('a retried job with the same pg-boss id sends once', async () => {
  /* call the handler twice with the same ctx.jobId */
});
it('a 550 is permanent: status failed, pinned diary entry, the handler resolves (Review Focus 7)', async () => {
  /* … */
});
it('a timeout rethrows; the dead-letter handler pins "failed after 5 tries"', async () => {
  /* … */
});
it('a customer with no email: skipped and a pinned "Not emailed" entry', async () => {
  /* … */
});
it('twilioSignature matches a fixture computed by hand with `printf … | openssl dgst -sha1 -hmac 12345 -binary | base64` for the Twilio docs example URL and params', () => {
  /* the value is pasted in the test */
});
it('the Twilio adapter posts To/From/Body with basic auth and a 10 s timeout; a 400 is SmsRejectedError', async () => {
  /* fake fetch */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/comms src/shared/sms` → FAIL.
- [ ] **Step 3: Implement**; delete the `shortcut: log-only email handler` comments in `main.ts` and `queues.ts`.
- [ ] **Step 4: Run** the same command + `src/modules/sales` + `src/modules/scheduling` → PASS, then the gate.
- [ ] **Step 5: Commit and push at once** — `git commit -m "feat(comms): real email and sms send with dead letters (Task 6)"`

### Task 7: Inbound SMS, the job composer, change notices, On my way, AI drafts

**Files:**

- Create: `modules/comms/{messages,sms-inbound,routes}.ts`, `modules/comms/messages.test.ts`, `modules/comms/sms-inbound.test.ts`, `apps/api/src/shared/llm/llm-drafter.ts` (+ test)
- Modify: `apps/api/src/app.ts` (register `commsRoutes`; a scoped `application/x-www-form-urlencoded` string parser for the Twilio route), `shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += `POST /api/webhooks/twilio/sms`), `modules/scheduling/visits.ts` (reschedule → `visit.changed` when an appointment token exists for the visit), `contract.test.ts`

**Interfaces:**

```ts
export function createMessageService(deps: {
  prisma;
  jobs: JobQueue;
  sms: SmsGateway | null;
  routing: RoutingService;
  llm: LlmDrafter | null;
  clock;
}): {
  list(jobId: string): Promise<Message[]>;
  create(jobId: string, body: MessageCreate): Promise<Message>; // row 'queued' + email.send/sms.send { template: 'message.custom', messageId } in one tx
  draft(jobId: string, req: DraftRequest): Promise<{ body: string }>;
  onMyWay(visitId: string, from: OnMyWay): Promise<OnMyWayResult>;
};
export function handleInboundSms(deps, params: Record<string, string>): Promise<void>; // From → customer (phone_e164) → latest open job → messages 'in' + pinned sms diary entry
export interface LlmDrafter {
  draft(system: string, prompt: string): Promise<string>;
} // POST {base}/v1/chat/completions, 20 s timeout, max_tokens 400
```

- Inbound route: rebuild the URL as `${publicBaseUrl}/api/webhooks/twilio/sms`; compare with `timingSafeEqual`; mismatch → `403`. Body `STOP`/`STOPALL`/`UNSUBSCRIBE`/`CANCEL`/`END`/`QUIT` → `reminders_opt_out = true` (Twilio replies itself); `START`/`UNSTOP` → false. An unknown number → a `messages` row with no job, logged (no diary).
- `onMyWay`: Twilio off → `{ sent: false, smsUri: 'sms:+1…?&body=<encoded>', etaMinutes }`; on → `sms.send { template: 'visit.on-my-way', visitId, etaMinutes }`. ETA from `routing.minutes(from, site, now)` when `from` and the site's coordinates exist, else null. The visit dialog (Task 16) gets the phone's position from `navigator.geolocation` only on click.
- The draft prompt contains the job title, the customer's first name, the latest 5 diary lines and the owner's intent; never prices or addresses. Hidden when `llm` is null (`404`).

- [ ] **Step 1: Write the failing tests**

```ts
it('POST /jobs/:id/messages queues one message.custom job and a queued row; SMS without Twilio → 422 SMS_NOT_CONFIGURED', async () => {
  /* … */
});
it('a forged X-Twilio-Signature is 403 and writes nothing; a valid one pins an sms diary entry on the latest open job (Review Focus 10)', async () => {
  /* … */
});
it('STOP sets reminders_opt_out; START clears it', async () => {
  /* … */
});
it('rescheduling a visit that has an appointment link queues visit.changed once per new start', async () => {
  /* singletonKey visit.changed:<id>:<startsAt> */
});
it('on-my-way without Twilio returns an sms: link with the ETA text; with Twilio queues sms.send', async () => {
  /* fake routing 23 min */
});
it('message-drafts is 404 without LLM config and returns the fake drafter text with it', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/comms src/shared/llm src/shared/http/route-table.test.ts` → FAIL.
- [ ] **Step 3: Implement**; contract describe for the comms routes.
- [ ] **Step 4: Run** the same command + contract → PASS, then the gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(comms): job messages, inbound sms with signature check, change notices, on my way, ai drafts"`

### Task 8: The reminder sweep (Q13, I7, A3) and reminder settings

**Files:**

- Create: `modules/comms/reminders.ts`, `modules/comms/reminders.test.ts`
- Modify: `modules/comms/routes.ts` (settings routes: reminders, templates, integrations, test email), `main.ts` (`boss.schedule('comms.reminder-sweep', '*/15 * * * *')` + worker concurrency 1), `shared/audit.ts` (`settings.reminders.update`)

**Interfaces:**

```ts
/** Queues every due reminder once; returns how many it queued (for the test and the log line). */
export async function sweepReminders(deps: {
  prisma: PrismaClient;
  jobs: JobQueue;
  smsConfigured: boolean;
  now: Date;
}): Promise<number>;
```

- Candidates, read from document state (spec §4): quotes `SENT`/`VIEWED`, not expired, `sent_at + d days ≤ now` for each `d` in `quoteFollowUp.days` → key `quote.follow-up:<d>`; issued non-credit invoices with balance > 0, `today − due_on ≥ d` for each `d` in `paymentDue.days` → key `invoice.reminder:<d>`. Skip customers with `reminders_opt_out`; skip everything while the company-local hour is outside `[quietEndHour, quietStartHour)`.
- When several offsets of one document are due at once, insert all their `reminders_sent` rows but queue only the largest (Review Focus 6).
- Per reminder, one transaction: `INSERT INTO reminders_sent … ON CONFLICT DO NOTHING RETURNING id`; only when a row came back, `jobs.send(tx, 'email.send', { template, invoiceId|quoteId, reminderKey }, { singletonKey: '<kind>:<id>:<key>' })`, plus the `sms.send` twin when the channel list has `sms` and SMS is configured.
- The email handler (Task 6 `buildOutgoing`) re-checks: an invoice with balance ≤ 0, or a quote no longer `SENT`/`VIEWED`, → null (skipped, no message row).

- [ ] **Step 1: Write the failing tests** (fixed clock instants; `America/Regina`; the invoice from Task 9's fixture or a raw insert if Task 9 is not merged yet)

```ts
it('an invoice due 2027-03-01 gets invoice.reminder:1 on local 2027-03-02 after 08:00 and :7 on 2027-03-08; nothing at 07:45', async () => {
  /* … */
});
it('two sweeps at the same instant queue one job (Review Focus 6)', async () => {
  /* Promise.all */
});
it('paid between the sweep and the send → the handler skips it', async () => {
  /* … */
});
it('after pg_dump + restore of a swept database, the next sweep queues nothing', async () => {
  /* container.exec(['pg_dump', '-Fc', …]) → restore into a fresh database in the same container → sweep → 0 */
});
it('down for 8 days: due+1 and due+7 both due → only :7 is queued, both rows written', async () => {
  /* … */
});
it('quote follow-ups at 3 and 7 days; an accepted quote gets none', async () => {
  /* … */
});
it('reminders_opt_out customers get none; PUT /settings/reminders is audited', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/comms/reminders.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command + the comms folder + contract → PASS, then the gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(comms): 15-minute reminder sweep, once per document and offset, restore-safe"`

**Deviations (Lane B, Tasks 5–8, as built):**

- `MailTransport.verify()` is not built: "Send test email" sends a real test message through the transport and returns its error text, which is what the owner needs. `LLM_BASE_URL` + `LLM_MODEL` are the LLM group; `LLM_API_KEY` is optional (a local model needs none).
- The send handlers live in `modules/comms/send.ts` (`email-worker.ts` and its test are gone; its real-pg-boss visit-reminder check moved to `send.test.ts`). `Outgoing` carries the rendered subject and text plus the document's HTML, printed after the `messages` row is written, instead of `vars` and ready attachments.
- Dead letters: `Handler` ctx gains `sourceId`/`sourceOutput` (`startWorkers` fetches with `includeMetadata`), so the dead-letter handler finds the message by the original job id and pins "Email to … failed after 5 retries: <last error>". A job that died before its message was built is only logged.
- SMS twins are queued by the email handler itself (`invoice.issued`, `visit.changed`), in the transaction that first writes the email's message row, when SMS is on and the customer has a phone. Producers (billing, scheduling) queue `email.send` only. The reminder sweep queues each channel itself.
- Owner notices (`quote.accepted`, `visit.confirmed`, …) keep the job id on their `messages` row; they add no diary entry. Failure and "Not emailed" entries are pinned `email`/`sms` diary entries.
- Every email mints its own portal link (raw tokens are never stored). Without `public_base_url` (no domain set yet) messages carry an empty link: `shortcut:` in `send.ts`.
- A reminder is also dropped by the handler when the customer opted out between the sweep and the send.
- Inbound SMS: the form parser is scoped to `commsRoutes` (not `app.ts`); a replayed `MessageSid` is ignored through `webhook_events(provider = 'twilio')`. The 403 problem code is `FORBIDDEN`. `CustomerInput.remindersOptOut` (crm.md v1.2) exposes the column.
- Drafts send the model only `note`/`system` diary lines, with dollar amounts masked (email/SMS entries hold addresses and whole messages).
- `GET /settings/message-templates` lists the channel × key pairs that have a default (every email key except `message.custom`; SMS for quote sent/follow-up, invoice issued/reminder, the customer visit notices and On my way); `PUT`/`DELETE` on any other pair is `404`. Saves are audited as `settings.templates.update`.
- `TestDb` exposes its `container` for the `pg_dump`/`pg_restore` test.

---

## Lane C: api billing

### Task 9: Invoices: drafts from the accepted quote, issue, credit notes, PDF, settings

**Files:**

- Create: `modules/billing/domain/invoice.ts`, `modules/billing/application/invoices.ts`, `modules/billing/infrastructure/invoice.repo.ts`, `modules/billing/interface/routes.ts`, `modules/billing/index.ts`, `modules/billing/invoices.test.ts`, `modules/billing/billing.test-support.ts`
- Modify: `modules/account/numbering.ts` (`NumberKind` += `'CREDIT'`), `shared/audit.ts` (`invoice.issue`, `creditnote.issue`, `settings.billing.update`), `app.ts`, `contract.test.ts`, `modules/sales/index.ts` (export `acceptedOption` and the accepted lines with their tax codes)

**Interfaces:**

```ts
export function createInvoiceService(deps: {
  prisma;
  jobs: JobQueue;
  pdf: PdfRenderer;
  storage: ObjectStorage;
  clock;
}): {
  list(q: { status?; customerId?; overdue?; kind? }): Promise<Invoice[]>;
  forJob(jobId: string): Promise<Invoice[]>;
  create(jobId: string, body: InvoiceCreate): Promise<Invoice>;
  get(id: string): Promise<Invoice>;
  update(id: string, body: InvoiceUpdate): Promise<Invoice>;
  remove(id: string, version: number): Promise<void>;
  issue(id: string, body: Issue, origin: string, actor: Actor): Promise<IssueResult>;
  creditNote(invoiceId: string, body: CreditNoteCreate): Promise<Invoice>;
  link(id: string, origin: string): Promise<{ url: string; expiresAt: string }>;
  pdf(id: string, origin: string): Promise<{ bytes: Uint8Array; filename: string }>;
  settings: {
    get(): Promise<BillingSettings>;
    put(s: BillingSettings, actor: Actor): Promise<BillingSettings>;
  };
};
```

- `create`: deposit/progress need the job's accepted option (`acceptedOption` + its lines' tax codes) → `percentLines`; `final` → `finalLines(accepted, earlier issued deposit/progress invoices of the job)`, or an empty draft when there is no accepted quote. Customer = the job's customer; `presentation`/`terms` from billing settings.
- `issue` (one transaction, row lock on the invoice): stale `version` → 409; already issued → `409 INVOICE_ISSUED`; no lines → `422 EMPTY_INVOICE`; credit notes: Σ issued credits on the original + this ≤ the original total, else `422 CREDIT_EXCEEDS_INVOICE`. Then `next(tx, kind === 'credit' ? 'CREDIT' : 'INVOICE')`, `issued_on = companyToday`, `due_on = body.dueOn ?? addDays(issued_on, customer.termsDays)`, `overdue_at = zonedToUtc(addDays(due_on, 1), '00:00', tz)`, totals via `documentTotals`, the tax rows, and last one `UPDATE` that sets the number, dates, totals, snapshot and `issued_at` (after it the trigger locks everything). Warnings: `CREDIT_LIMIT_EXCEEDED` (customer's open balance incl. this > `credit_limit_cents`), `GST_NUMBER_MISSING`. Audit, diary "Invoice INV-000012 issued: $753.11, due 31 March 2027", portal token (`mintToken(tx, 'invoice', id, now, 365)`), and `email.send invoice.issued` when `body.email`.
- `link` mints a fresh token like the quote's "Copy link" (the raw token is never stored).

- [ ] **Step 1: Write the failing tests**

```ts
it('deposit 50% from the accepted Option A is a draft of $717.25 + $35.86 = $753.11 (Task 3 numbers through the api)', async () => {
  /* … */
});
it('no accepted quote → deposit is 422 NO_ACCEPTED_QUOTE; final is an empty draft', async () => {
  /* … */
});
it('issue numbers INV-000001, freezes the snapshot and tax rows, and a stale-tab PUT is 409 INVOICE_ISSUED (Review Focus 4)', async () => {
  /* … */
});
it('issue dates: issued on local 2027-03-01, net 30 → due 2027-03-31, overdue_at = zonedToUtc("2027-04-01", "00:00", tz) (Review Focus 9)', async () => {
  /* fixed clock, America/Regina */
});
it('the final after a deposit and a progress invoice ties to the quote: $301.25, three totals $1,506.23', async () => {
  /* … */
});
it('credit note: full mode credits the remaining total (CN-000001, −$753.11); a second full credit is 422 CREDIT_EXCEEDS_INVOICE', async () => {
  /* … */
});
it('credit limit $500.00 with $753.11 open → CREDIT_LIMIT_EXCEEDED warning, still issued', async () => {
  /* … */
});
it('issue with email: true queues one email.send invoice.issued in the same transaction', async () => {
  /* createRecordingJobQueue */
});
it('the PDF contains the customer name, INV-000001 and $753.11; a draft PDF has the watermark', async () => {
  /* fake PDF */
});
it('PUT /settings/billing refuses rateBp 300 and enabling without the notice date', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/billing` → FAIL.
- [ ] **Step 3: Implement**; contract describe `billing contract v1: invoices`.
- [ ] **Step 4: Run** the same command + contract + route-table → PASS, then the gate.
- [ ] **Step 5: Commit and push at once** — `git commit -m "feat(billing): invoices from the accepted quote, issue with immutable snapshot, credit notes, pdf, billing settings (Task 9)"`

**Deviations (Lane C, as built):**

- `sales/index.ts` exports `acceptedQuote(db, jobId)` beside `acceptedOption`: the accepted option's frozen line rows (description, qty, unit price, tax code ids, job item, cut sizes from the design summary), its quote number and label. `TokenKind` (`sales/application/links.ts`) gains `'invoice'`; invoice links live 365 days and are `<base>/i/<token>` (`invoiceUrl`, `mintInvoiceLink` in `billing/index.ts`).
- `409 INVOICE_ISSUED` is an `AppError` subclass in `billing/domain/invoice.ts` (the shared `ConflictError` has a closed code list). A stale version on an issued document answers `INVOICE_ISSUED`, not `CONFLICT`.
- `PUT /invoices/:id`: credit-note lines must be ≤ 0 (`400 lines.<i>.unitPrice`), tax codes must be active and distinct (`400 lines.<i>.taxCodeIds`), a `sourceInvoiceId` must be an invoice of the same job. A line kept at the same index with the same description keeps its job item and cut sizes (the input has no line id).
- The final invoice skips a deposit/progress invoice that was credited to zero (voided). `shortcut: a partly credited one is subtracted in full, the owner edits that Less line`.
- Crediting a credit note is `404`. `mode: 'full'` mirrors the invoice's lines when nothing was credited yet (exact); after a partial credit it makes one line per tax-code set for what is left. `shortcut: each document's tax rounds on its own, so that can be 1¢ off; the owner then credits by lines`. Issuing a credit note locks the credited invoice row (`FOR UPDATE`) before the Σ check, so two credit notes issued at once cannot both pass.
- The snapshot's `termsDays` is the days from `issuedOn` to `dueOn`, so a due date edited on the draft prints as its own "Net N". `totalInvoicedOnJob` sums the job's issued invoices, credit notes excluded. A draft PDF prints the number "DRAFT".
- `AuditAction` gains Task 11's `payment.record` and `payment.refund` in the same edit, so `audit.ts` is touched once.
- `GET /invoices` filters status and overdue in memory. `shortcut: every matching document is loaded; page it if the list gets slow`.

### Task 10: The customer's invoice page (I3)

**Files:**

- Create: `modules/billing/application/portal.ts`, `modules/billing/interface/portal.routes.ts`, `modules/billing/portal.test.ts`
- Modify: `shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += `GET /api/customer-invoices/:token`, `GET …/pdf`, `GET …/receipts/:paymentId/pdf`), `app.ts`, `contract.test.ts`

**Interfaces:**

```ts
export function createInvoicePortal(deps: {
  prisma;
  storage;
  pdf;
  gateway: PaymentGateway | null;
  clock;
}): {
  view(raw: string): Promise<PortalInvoice>;
  pdf(raw: string, origin: string): Promise<{ bytes: Uint8Array; filename: string }>;
  receipt(raw: string, paymentId: string): Promise<{ bytes: Uint8Array; filename: string }>;
};
```

- `findToken(db, raw, now, 'invoice')`; every bad link → the same `404`; marks `last_viewed_at`.
- Photos: attachments of the job's diary entries with `show_customer`, image MIME only, newest 24, each `storage.signedUrl(key, 7 × 86_400)`; `tag` = `before`/`after` from the attachment's tags, else `other`. GPS is already stripped on upload (Phase 5).
- `pay` is null for credit notes, a balance ≤ 0, or no gateway. The surcharge block is null unless `surchargeFor`'s settings gate passes (enabled and past the notice period); its `notice` text: "We add a 2.40% surcharge to credit card payments. It is not greater than our cost of acceptance, is charged by <company>, not by Visa or Mastercard, and does not apply to debit or prepaid cards or Quebec addresses." `customerSessionClientSecret` from `gateway.customerSession` (Task 11; null until then).

- [ ] **Step 1: Write the failing tests**

```ts
it('the page shows the frozen invoice, balance and only show_customer photos with signed URLs', async () => {
  /* a photo without the tag is absent */
});
it('an unknown, malformed, expired or revoked token is the same 404', async () => {
  /* … */
});
it('a quote token cannot open an invoice and vice versa (subject_kind)', async () => {
  /* … */
});
it('pay is null without a gateway, for a credit note and for a paid invoice', async () => {
  /* … */
});
it("the receipt PDF of another invoice's payment is 404", async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/billing/portal.test.ts` → FAIL.
- [ ] **Step 3: Implement** with the quote portal's `reads`/`writes` limits and its plain-string token param.
- [ ] **Step 4: Run** the same command + contract + route-table → PASS, then the gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(billing): customer invoice page with tagged photos, pdf and receipts"`

**Deviations (Lane C, as built):**

- `domain/payment-gateway.ts` (the Task 11 port, types only) lands here so the portal can take `gateway: PaymentGateway | null`; `AppDeps.gateway` is optional (absent = no Pay button).
- `receiptPdf(db, storage, pdf, paymentId)` is exported from `billing/index.ts`: the customer's receipt route, the owner's `GET /payments/:id/receipt.pdf` (Task 11) and the `payment.receipt` email (Task 6) print one receipt. Its "Balance remaining" counts the payments, refunds and credit notes up to that payment's time.
- `pay.surcharge` is also null for a customer whose province is `QC` (no Quebec customer is ever surcharged, so the page does not announce one). `pay.customerSessionClientSecret` stays null until Task 11.
- `shared/log.ts` masks `/api/customer-invoices/<token>` like the other portal links.
- A receipt `paymentId` is a plain string (a malformed id is the same 404, not a 400).

### Task 11: Payments: `PaymentGateway`, Stripe adapter, pay, webhook, manual payments, refunds

**Files:**

- Create: `modules/billing/domain/payment-gateway.ts`, `modules/billing/infrastructure/{stripe-gateway,fake-gateway}.ts`, `modules/billing/application/payments.ts`, `modules/billing/interface/webhook.routes.ts`, `modules/billing/payments.test.ts`, `modules/billing/webhook.test.ts`, `modules/billing/stripe-gateway.test.ts`
- Modify: `apps/api/package.json` (`stripe`), `app.ts` (raw-body scope for `/api/webhooks/stripe`), `main.ts` (gateway from config), `shared/http/auth-hook.ts` (`PUBLIC_ROUTES` += `POST /api/customer-invoices/:token/payment-preview`, `POST …/pay`, `POST /api/webhooks/stripe`), `shared/audit.ts` (`payment.record`, `payment.refund`), `modules/billing/interface/{routes,portal.routes}.ts`, `contract.test.ts`, `apps/api/src/shared/log.ts` (redact `confirmationTokenId`, `clientSecret`, `*.client_secret`)

**Interfaces:**

```ts
// domain/payment-gateway.ts (types only)
export interface CardPreview {
  readonly funding: CardFunding;
  readonly brand: string | null;
  readonly last4: string | null;
  readonly country: string | null;
  readonly state: string | null;
  readonly postalCode: string | null;
}
export interface PaymentGateway {
  readonly mode: 'test' | 'live';
  readonly publishableKey: string;
  previewCard(confirmationTokenId: string): Promise<CardPreview>;
  ensureCustomer(c: {
    readonly id: string;
    readonly name: string;
    readonly email: string | null;
    readonly stripeCustomerId: string | null;
  }): Promise<string>;
  customerSession(stripeCustomerId: string): Promise<string>;
  charge(i: {
    readonly invoiceId: string;
    readonly amountCents: bigint; // invoice part
    readonly surchargeCents: bigint;
    readonly stripeCustomerId: string;
    readonly confirmationTokenId: string;
    readonly returnUrl: string;
    readonly idempotencyKey: string;
  }): Promise<{
    readonly status: 'succeeded' | 'processing' | 'requires_action';
    readonly clientSecret: string | null;
    readonly paymentRef: string;
    readonly applied: GatewayPayment | null;
  }>;
  refund(i: {
    readonly paymentRef: string;
    readonly amountCents: bigint;
    readonly idempotencyKey: string;
  }): Promise<{ readonly refundRef: string }>;
  /** Verifies the signature (300 s tolerance) and maps the event; throws BadSignatureError. */
  parseEvent(raw: Buffer, signature: string): GatewayEvent;
}
export interface GatewayPayment {
  readonly paymentRef: string;
  readonly invoiceId: string;
  readonly amountCents: bigint;
  readonly surchargeCents: bigint;
  readonly funding: CardFunding;
  readonly brand: string | null;
  readonly last4: string | null;
  readonly receivedAt: Date;
}
export type GatewayEvent =
  | { readonly kind: 'payment'; readonly eventId: string; readonly payment: GatewayPayment }
  | {
      readonly kind: 'refund';
      readonly eventId: string;
      readonly paymentRef: string;
      readonly refunds: readonly {
        readonly refundRef: string;
        readonly amountCents: bigint;
        readonly at: Date;
      }[];
    }
  | {
      readonly kind: 'dispute';
      readonly eventId: string;
      readonly paymentRef: string;
      readonly reason: string;
    }
  | { readonly kind: 'ignored'; readonly eventId: string; readonly type: string };
// application/payments.ts
export function createPaymentService(deps: {
  prisma;
  jobs;
  gateway: PaymentGateway | null;
  clock;
}): {
  preview(raw: string, body: PaymentPreviewInput): Promise<PaymentPreview>;
  pay(raw: string, body: PayInput, origin: string): Promise<PayResult>;
  webhook(raw: Buffer, signature: string): Promise<void>;
  recordManual(
    invoiceId: string,
    body: ManualPayment,
    idempotencyKey: string,
    actor: Actor,
  ): Promise<Payment>;
  refund(paymentId: string, body: RefundCreate, actor: Actor): Promise<Payment>;
  list(invoiceId: string): Promise<Payment[]>;
};
/** The one writer: idempotent on provider_ref; used by pay (synchronous success) and the webhook. */
export function applyPayment(
  tx: Tx,
  jobs: JobQueue,
  p: GatewayPayment,
): Promise<'applied' | 'duplicate'>;
```

- Stripe adapter: `new Stripe(secretKey)` with the SDK's pinned API version; `charge` = `paymentIntents.create({ amount: amount + surcharge, currency: 'cad', customer, confirmation_token, confirm: true, return_url, metadata: { invoiceId, amountCents, surchargeCents }, payment_method_options: { card: { require_cvc_recollection: true } }, ...(surcharge > 0 && { amount_details: { surcharge: { amount, enforce_validation: 'enabled' } } }) }, { idempotencyKey, ...(surcharge > 0 && { apiVersion: SURCHARGE_API_VERSION }) })`; `SURCHARGE_API_VERSION = '2026-03-25.preview'` (Step 0 confirms the current name). Stripe refusing the surcharge (an `invalid_request_error` on `amount_details`) → one retry without it (`idempotencyKey + ':plain'`) and the result carries a flag the service turns into a pinned diary note. `parseEvent` uses `stripe.webhooks.constructEvent(raw, sig, webhookSecret, 300)`; `payment_intent.succeeded` maps funding/brand/last4 from the latest charge's `payment_method_details.card` and the surcharge from `amount_details.surcharge.amount ?? 0`, cross-checked with metadata (a mismatch still applies `amount_received − surcharge` and pins "Check this payment").
- `preview`: token check; `amount` between `min($1.00, balance)` and the balance, else `400 amount`; `gateway.previewCard`; `surchargeFor(amount, card, rule)`.
- `pay`: recompute the preview; `body.surcharge` ≠ recomputed → `409 SURCHARGE_CHANGED` with the new preview; `ensureCustomer` (stores `stripe_customer_id`); `charge` with `idempotencyKey = pay:<invoiceId>:<confirmationTokenId>`; a succeeded result → `applyPayment` in a transaction; a card error → `402 CARD_DECLINED` with Stripe's customer-facing message.
- `applyPayment`: `INSERT … ON CONFLICT (provider_ref) DO NOTHING RETURNING id`; on insert: `received_on = companyToday`, audit `payment.record` (actor null), diary `payment` entry "Payment $753.11 by Visa credit ••4242 (surcharge $18.07) — INV-000012, balance $0.00", a pinned `CREDIT_OWING` note when the balance goes negative, and `email.send payment.receipt`.
- `webhook`: `parseEvent` (bad → `400 BAD_SIGNATURE`, logged with nothing but the reason); one transaction: `INSERT INTO webhook_events … ON CONFLICT DO NOTHING` → nothing inserted → return (replay); `payment` → `applyPayment`; `refund` → each refund not yet recorded (unique `provider_ref`) is inserted with `splitRefund`; `dispute` → pinned diary note; `ignored` → nothing. A thrown error rolls the event row back, so Stripe's retry runs it again.
- `refund` (owner): `amount` ≤ payment − refunded, else `422 REFUND_EXCEEDS_PAYMENT`; surcharge share via `refundSurcharge`; Stripe payments → `gateway.refund(amount + share, idempotencyKey = refund:<paymentId>:<refunded so far>)` and insert the refund row with the returned `re_…` (the later `charge.refunded` event is a duplicate); manual payments → a manual refund row (the "reverse" of a mistaken entry). Audit `payment.refund`, diary.
- `recordManual`: `Idempotency-Key` required (spec §5.4, stored 24 h with the response); `received_on` ≤ today; never a surcharge.

- [ ] **Step 0 (spike, needs a Stripe test key in env; otherwise record "skipped: no key" in Deviations):** create test ConfirmationTokens with `pm_card_visa` and `pm_card_visa_debit`; read `payment_method_preview.card.funding`; create a confirmed CAD PaymentIntent of $753.11 + $18.07 with the preview version and `amount_details.surcharge`; record the exact API version string, the response's `amount_details.surcharge` and whether the account needed the preview enabled, under this task's Deviations.
- [ ] **Step 1: Write the failing tests** (fake gateway for flows; the real `parseEvent` with `stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test' })`)

```ts
it('preview: credit card at 2.40% on $753.11 → surcharge $18.07, total $771.18; debit → 0 (Review Focus 3)', async () => {
  /* … */
});
it('pay with a stale surcharge → 409 SURCHARGE_CHANGED and nothing charged', async () => {
  /* fake gateway records no charge */
});
it('pay twice with the same confirmation token uses one idempotency key (Review Focus 2)', async () => {
  /* … */
});
it('a synchronous success, then the same payment_intent.succeeded webhook twice → one payment, one receipt job (Review Focus 1)', async () => {
  /* … */
});
it('a wrong secret is 400 BAD_SIGNATURE; a valid signature 301 s old is 400; neither writes', async () => {
  /* timestamp option */
});
it('two tabs pay the full balance → balance −$753.11, CREDIT_OWING warning and a pinned note', async () => {
  /* … */
});
it('refund $300.00 of a surcharged payment sends $307.20 to Stripe; the rest sends $463.98 (Review Focus 8)', async () => {
  /* … */
});
it('a Dashboard refund arriving as charge.refunded is split and recorded once', async () => {
  /* … */
});
it('manual payment without Idempotency-Key → 400; the same key twice → one payment, same response', async () => {
  /* … */
});
it('a refund over the remaining amount → 422 REFUND_EXCEEDS_PAYMENT', async () => {
  /* … */
});
it('Stripe refusing the surcharge retries plain and pins a note', async () => {
  /* fake gateway option */
});
it('stripe-gateway maps a payment_intent.succeeded fixture (funding, brand, last4, surcharge) — no network', () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/billing` → FAIL on the new files.
- [ ] **Step 3: Implement**; contract describes for the pay, webhook, payments and refund routes.
- [ ] **Step 4: Run** the same command + contract + route-table → PASS, then the gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(billing): stripe payments via confirmation tokens, canadian surcharge guardrails, idempotent webhooks, manual payments, refunds"`

**Deviations (Lane C, as built):**

- **Step 0 skipped: no key.** No Stripe test key exists on the dev box (`~/og-private/stripe.env` is absent), so the live spike did not run and nothing here is a Stripe test-mode result. `SURCHARGE_API_VERSION = '2026-03-25.preview'` is the desk-spike name, marked `TODO(real-data)`. To run it later: `set -a; . ~/og-private/stripe.env; set +a` (needs `STRIPE_SECRET_KEY=sk_test_…`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`), then `curl -su "$STRIPE_SECRET_KEY:" https://api.stripe.com/v1/test_helpers/confirmation_tokens -d payment_method=pm_card_visa` (and `pm_card_visa_debit`), read `payment_method_preview.card.funding`, then `curl -su "$STRIPE_SECRET_KEY:" -H "Stripe-Version: 2026-03-25.preview" https://api.stripe.com/v1/payment_intents -d amount=77118 -d currency=cad -d confirm=true -d confirmation_token=<ctoken> -d "amount_details[surcharge][amount]=1807" -d "amount_details[surcharge][enforce_validation]=enabled" -d return_url=https://example.com/i/x`; record the version string, the answer's `amount_details.surcharge` and whether the preview had to be enabled. Tests use the fake gateway and webhook bodies signed for real with `Stripe.webhooks.generateTestHeaderString` (no network).
- **Concurrent payments are serialised:** `pay`, `preview` and `recordManual` lock the invoice row (`FOR UPDATE`) and check the balance under that lock, and `pay` charges and applies inside the same transaction (30 s timeout). Two tabs paying the whole balance: one is charged, the other is `400 amount` with nothing charged (Review Focus 2's "both succeed" no longer happens synchronously). A payment that completes later (3-D Secure, `processing`) can still cross another one; that case keeps the plan's behaviour: negative balance, `CREDIT_OWING`, a pinned "Credit owing" note. Manual payments refuse more than the balance (`400 amount`). Refunds lock the payment row, so concurrent refunds never exceed it.
- The webhook needs no Stripe API call: `charge` writes the previewed card's funding, brand and last four (and the invoice id and amounts) into the PaymentIntent's metadata, and `payment_intent.succeeded` maps them from there; an intent without our `invoiceId` is ignored. `charge`'s input therefore carries the `card` (`CardPreview`), and its result `surchargeDropped` (Stripe refused the surcharge; the service pins a note). `GatewayPayment.check` carries a metadata/amount mismatch for the "Check this payment" note.
- Refund events: `refund.created` (one refund per event, what Dashboard refunds send) as well as `charge.refunded` (Stripe stopped expanding `Charge.refunds` in 2022, so that list is often empty); failed or cancelled refunds are skipped. A refund or dispute event for a payment we have not recorded throws, so the event row rolls back and Stripe retries it.
- Errors: `BAD_SIGNATURE` (400) and `CARD_DECLINED` (402) are `AppError`s in `domain/payment-gateway.ts`; `SURCHARGE_CHANGED` (409) carries the new preview in `details.preview`. Other Stripe failures are `ExternalServiceError` (503 when retriable, else 502). Without a gateway, preview and pay are `422 PAYMENTS_OFF` and the webhook is `400 BAD_SIGNATURE`. A credit note is `422 CREDIT_NOTE` before `NOT_ISSUED` for manual payments.
- Manual payments also queue the `payment.receipt` email, like card payments. The webhook route answers `200 { received: true }`; its plugin scope replaces the JSON parser with a raw-buffer one.
- `pay.customerSessionClientSecret` is filled when the customer already has a Stripe customer (made at the first card payment); a Stripe error there only hides saved cards.
- Flows are tested in `payments.test.ts` (fake gateway through the app) and `stripe-gateway.test.ts` (event mapping and the real signature check); there is no separate `webhook.test.ts`.

### Task 12: Aging, the job's billing milestones and the Phase 11 read model

**Files:**

- Create: `modules/billing/application/aging.ts`, `modules/billing/infrastructure/ledger.repo.ts`, `modules/billing/ledger.test.ts`
- Modify: `modules/billing/interface/routes.ts` (`GET /aging`), `modules/billing/index.ts`, `contract.test.ts`, `modules/crm` customer view (open balance + credit limit warning) only through a call to `openBalances`

**Interfaces** (exported from `billing/index.ts` for Phase 11 and reporting):

```ts
export function ledgerDocuments(
  db: Tx | PrismaClient,
  from: string,
  to: string,
): Promise<LedgerDocumentRow[]>; // issued_on in [from, to]
export function ledgerTaxLines(
  db: Tx | PrismaClient,
  from: string,
  to: string,
): Promise<LedgerTaxRow[]>;
export function ledgerPayments(
  db: Tx | PrismaClient,
  from: string,
  to: string,
): Promise<LedgerPaymentRow[]>; // received_on / refunded_on in range
/** Balance per issued non-credit invoice as of a local date: documents issued, and payments, refunds and credit notes dated, on or before it. */
export function openBalances(
  db: Tx | PrismaClient,
  asOf: string,
): Promise<{ invoiceId: string; customerId: string; dueOn: string; balance: Money }[]>;
export function aging(db: Tx | PrismaClient, asOf: string): Promise<Aging>; // agingBucket per open balance > 0
```

- [ ] **Step 1: Write the failing tests** (a SYNTHETIC ledger: Task 9's deposit, progress and final, a $100.00 credit note on the final, one surcharged card payment, one cheque, one partial refund)

```ts
it('ties: Σ document totals = Σ subtotals + Σ tax lines; each document's tax rows sum to its tax', async () => { /* … */ });
it('ties: Σ open balances today = Σ (total − paid − credited) from v_invoice_balance', async () => { /* … */ });
it('ties: Σ ledger payments − refunds per invoice = paid; surcharges sum separately and never enter tax rows', async () => { /* … */ });
it('a credit note in the period appears once, negative, with its credited number', async () => { /* … */ });
it('aging as of 2027-03-31 puts the five fixture invoices in current, 1-30, 31-60, 61-90 and 91+', async () => { /* … */ });
it('openBalances as of a past date ignores later payments', async () => { /* … */ });
it('the job shows INVOICED, then PAID after the final is paid, then INVOICE_OVERDUE never (paid)', async () => { /* jobStatus over jobProgress */ });
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/api exec vitest run src/modules/billing/ledger.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `$queryRaw` over the views (Prisma does not model them), converting `bigint` cents to `Money`.
- [ ] **Step 4: Run** the same command + contract → PASS, then the gate.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(billing): aging, job billing milestones, ledger read model for the accountant export"`

**Deviations (Lane C, as built):**

- `billing/index.ts` also exports `customerBalance(db, customerId, asOf)`. The customer page gets it through `crm`: `CustomerDetail` gains `openBalance` and `creditLimitExceeded` (crm.md v1.2), both with zod defaults so older mocks still parse. `createCrmService(prisma, clock)` takes the clock.
- `openBalances` returns every issued non-credit invoice (zero and negative balances too); `aging` keeps those above zero. Aging customers are sorted by name. `GET /aging` defaults `asOf` to the company's today.
- The milestone test runs `jobStatus` over `jobProgress` (the `v_job_progress` from Task 2 already carries the three billing columns); no billing code feeds the milestones.

---

## Lane D: web

### Task 13: Data layer and MSW mocks

**Files:**

- Create: `apps/web/src/features/billing/api.ts`, `apps/web/src/features/messages/api.ts`, `apps/web/src/mocks/{billing-handlers,comms-handlers}.ts`, `apps/web/src/mocks/billing-handlers.test.ts`
- Modify: `apps/web/src/mocks/work-db.ts` (invoices, payments, messages), `mocks/browser.ts`, `test/server.ts`

- Query hooks per route in Task 1's tables; mutations send `version` and, for manual payments, a `crypto.randomUUID()` `Idempotency-Key` held for the dialog's lifetime.
- The mock computes totals with `@openglazier/pricing` (`percentLines`, `documentTotals`, `surchargeFor`) and statuses with `invoiceStatus`, so mock numbers equal the api's. It refuses what the api refuses: PUT on an issued invoice (`409 INVOICE_ISSUED`), `rateBp > 240`, enable without notice, a stale surcharge on pay (`409 SURCHARGE_CHANGED`), a refund over the payment, SMS without configuration. The mock pay route accepts `ctoken_mock_credit`, `ctoken_mock_debit`, `ctoken_mock_qc`.

- [ ] **Step 1: Write the failing tests** — `it('mock deposit 50% is $753.11, a surcharge preview on ctoken_mock_credit is $18.07, and PUT on an issued invoice is 409', …)`.
- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/mocks/billing-handlers.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): billing and messages data layer with MSW mocks"`

### Task 14: Invoices list, invoice page, the job's invoices panel

**Files:**

- Create: `features/billing/{InvoicesPage,InvoicePage,InvoicesPanel,LinesEditor,PaymentDialog,RefundDialog,CreditNoteDialog,AgingSummary}.tsx`, `features/billing/billing.test.tsx`
- Modify: `apps/web/src/router.tsx` (`invoices`, `invoices/$id`), `Shell.tsx` (nav "Invoices"), `features/jobs/JobPage.tsx` (the panel), `features/crm/CustomerPage.tsx` (open balance, credit limit warning)

- Invoices page: status/kind filters, overdue badge ("12 days overdue"), the aging strip (five buckets, click filters).
- Job panel: "Invoice ▾" → Deposit (percent prefilled from settings) · Progress (percent) · Final; lists the job's documents with status and balance.
- Invoice page: draft → line editor (description, qty, unit price, tax codes; negative prices only on final/credit, mirroring the api), due date, presentation, terms, notes, Save (version), Issue (with "Email the customer"), Delete. Issued → read-only document view, PDF, Copy link, Email again, payments table (with Refund), Record payment, Credit note / Void (full credit, with a confirm naming the amount). Warnings render as Mantine alerts.

- [ ] **Step 1: Write the failing tests**

```ts
it('Deposit 50% from the job creates a $753.11 draft; Issue shows INV-000001 and locks the lines', async () => {
  /* … */
});
it('Record payment $300.00 cash → Partial, balance $453.11; a second submit of the same dialog sends the same Idempotency-Key', async () => {
  /* … */
});
it('Void asks "Issue a credit note for $753.11?" and the invoice becomes Credited', async () => {
  /* … */
});
it('the aging strip shows the mock buckets and filters the list', async () => {
  /* … */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/billing` → FAIL.
- [ ] **Step 3: Implement** with existing house components (`WriteError`, `StatusBadge` pattern, Mantine tables).
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): invoices list with aging, invoice editor and issue, payments, refunds, credit notes"`

### Task 15: The customer's invoice page and the Payment Element

**Files:**

- Create: `features/portal/InvoicePortalPage.tsx`, `features/portal/PayCard.tsx`, `features/portal/invoice-portal.test.tsx`
- Modify: `apps/web/src/router.tsx` (public `i/$token`), `apps/web/package.json` (`@stripe/stripe-js`), `apps/web/scripts/assert-lazy-three.mjs` or a sibling check only if needed to keep Stripe out of the initial bundle

- Page: company header, the invoice (reuse the quote portal's document styling), balance, payments, "Before and after" photo grid (lazy `<img loading="lazy">`), PDF and receipt links.
- `PayCard` (code-split; `loadStripe(pay.publishableKey)` only when the customer clicks "Pay by card"): amount field (balance prefilled, min shown), the surcharge **banner** (point of entry) when `pay.surcharge` is set, the Payment Element (`elements({ mode: 'payment', amount, currency: 'cad', customerSessionClientSecret })`, billing address `auto`), "Review payment" → `elements.submit()` → `stripe.createConfirmationToken({ elements })` → `payment-preview` → a breakdown "Invoice $753.11 · Credit card surcharge $18.07 · Total $771.18" with the statements and "Pay $771.18" / "Use another card or pay another way" (cancel) → `pay` with the shown surcharge; `409 SURCHARGE_CHANGED` re-shows the new breakdown; `requires_action` → `stripe.handleNextAction({ clientSecret })`; then poll the page (2 s, 30 s max) until the payment shows. Without `pay`, the card says how to pay the company (phone/email from the profile).
- Errors (declined) show Stripe's message in the card; the amount is never sent from anything but the field the customer sees.

- [ ] **Step 1: Write the failing tests** (Stripe.js mocked at the module boundary; MSW for the api)

```ts
it('shows only tagged photos and the balance; no Pay card for a credit note', async () => {
  /* … */
});
it('credit card: the breakdown shows the $18.07 surcharge and the statements before the Pay button (Review Focus 3)', async () => {
  /* … */
});
it('debit: no surcharge line, Pay $753.11', async () => {
  /* … */
});
it('a 409 SURCHARGE_CHANGED re-shows the new total and charges nothing until confirmed again', async () => {
  /* … */
});
it('Stripe.js is not loaded until "Pay by card" is clicked', async () => {
  /* loadStripe spy */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/portal` → FAIL.
- [ ] **Step 3: Implement**; `pnpm --filter @openglazier/web build` must keep `@stripe/stripe-js` out of the initial chunk.
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): customer invoice page with photos and card payment, surcharge disclosure"`

### Task 16: Settings (billing, surcharge, messages, reminders), job messages, On my way

**Files:**

- Create: `features/billing/BillingSettings.tsx`, `features/messages/{MessagesPanel,MessageSettings,RemindersSettings,IntegrationsCard}.tsx`, `features/messages/messages.test.tsx`
- Modify: `apps/web/src/routes/settings.tsx` (sections), `features/jobs/JobPage.tsx` (messages panel), `features/quotes/SendDialog.tsx` ("Email the customer"), `features/schedule/VisitDialog.tsx` ("On my way")

- Billing settings: deposit %, invoice terms, presentation; **Surcharge** section: off by default; turning on requires the rate (≤ 2.40%, the field refuses more), "Date I gave written notice to Stripe and Mastercard", and two checkboxes ("I notified Stripe and Mastercard at least 30 days before charging a surcharge", "My business is not in Quebec, and I will not surcharge Quebec customers"); shows "Surcharges start on <notice + 30 days>", the sources from the Research table, and "This is not legal advice."
- Messages settings: each template per channel with its variable list and "Reset to default"; reminders switches, days, channels, quiet hours; integrations status (Mail: SMTP/log, Stripe: test/live/off, SMS, AI) and "Send test email" (shows the SMTP error text).
- Job messages panel: the conversation (in/out, status, failures in red), composer (email/SMS, subject for email), "Draft with AI" only when configured.
- Visit dialog: "On my way" → asks for the position on click → api → "Sent" or opens the returned `sms:` link.

- [ ] **Step 1: Write the failing tests**

```ts
it('the surcharge switch stays disabled until the notice date and both boxes are set; 2.5% is refused', async () => {
  /* … */
});
it('a template with {{ secret }} shows the api 400 on the body field', async () => {
  /* … */
});
it('the composer sends an email and the message appears as queued; SMS is disabled when not configured', async () => {
  /* … */
});
it('On my way without Twilio opens the sms: link with the ETA text', async () => {
  /* window.location spy */
});
```

- [ ] **Step 2: Run** `pnpm --filter @openglazier/web exec vitest run src/features/messages src/features/billing` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, then the gate → PASS.
- [ ] **Step 5: Commit and push** — `git commit -m "feat(web): billing and surcharge settings, message templates and reminders, job messages, on my way"`

**Deviations (Lane D, as built):**

- The mock's ConfirmationTokens are `ctoken_mockcredit`, `ctoken_mockdebit`, `ctoken_mockqc` and `ctoken_mockdeclined` (402 `CARD_DECLINED`): `PaymentPreviewInputSchema` allows only `ctoken_[A-Za-z0-9]+`, so the planned `ctoken_mock_credit` names are refused by the contract itself.
- The Payment Element is faked by `mocks/stripe-mock.ts` (a native picker of those cards). `PayCard` imports it only when `import.meta.env.DEV && VITE_API_MOCK === '1'` (build-time constants, as `main.ts` does for MSW), else `@stripe/stripe-js/pure`, whose script loads on the first `loadStripe` call; unit tests mock `@stripe/stripe-js/pure` with the same fake. `assert-lazy-three.mjs` also fails the build if `js.stripe.com` reaches the initial bundle.
- With no Stripe keys (`pay: null`) the customer page says online card payment isn't available and how to pay the company instead; that line also shows under the Pay card. A `409 SURCHARGE_CHANGED` re-runs `payment-preview` for the new breakdown rather than reading it from the problem body.
- `apiFetch` takes optional `headers` (the manual-payment `Idempotency-Key`); `field-handlers.ts`'s replay rules moved into an exported `replayable()` that the billing mock reuses.
- Mock-only shortcuts (header of `billing-handlers.ts`, `comms-handlers.ts`): no PDFs (503); messages stay `queued`; placeholder default template wording; a phone position gives a fixed 25-minute ETA; a `full` credit note after a partial one is refused.
- Files: the payment/refund/credit-note/void dialogs share `features/billing/dialogs.tsx`; the aging strip lives in `InvoicesPage.tsx`; message templates, reminders and integrations share `features/messages/MessageSettings.tsx`; "On my way" is `OnMyWayButton` in `MessagesPanel.tsx`; `InvoiceDocument.tsx` renders an invoice for both the owner and the customer page; `PortalPage.tsx` exports its `CompanyHeader` and `LinkError` for the invoice page.
- The quote Send dialog's "Email the customer" posts through `POST /jobs/:id/messages` (sales.md v1.2 has no email flag on send).
- The customer form's "No reminders" box edits `remindersOptOut` with the same `crm.ts` line as Lane B, so the two merge cleanly.
- `e2e/billing.spec.ts` (mock, desktop + phone) takes the lane's screenshots; `e2e-real/phase9.spec.ts` is a skipped `TODO(Task 17)` placeholder.

---

### Task 17: End-to-end (mock, real with Mailpit, Stripe test mode) and the phase exit check

**Files:**

- Create: `apps/web/e2e/{billing,invoice-portal}.spec.ts`, `apps/web/e2e-real/phase9.spec.ts`
- Modify: `infra/compose/e2e-real.yml` (a `mailpit` service; the api gets `SMTP_URL=smtp://mailpit:1025`, `MAIL_FROM=OpenGlazier Test <billing@example.com>`), `infra/scripts/e2e-real.sh` (when `STRIPE_TEST_SECRET_KEY` and `STRIPE_TEST_PUBLISHABLE_KEY` are set: pass them as `STRIPE_*`, start `stripe/stripe-cli listen --forward-to http://<the e2e-real Caddy service>/api/webhooks/stripe --api-key …` on the compose network, read the `whsec_` it prints into `STRIPE_WEBHOOK_SECRET`), `docs/roadmap.md` (Phase 9 exit ticks, only if they hold), the README ✅/🚧 marks

- [ ] **Step 1: Write the failing tests**

```ts
// e2e/billing.spec.ts (MSW, desktop + phone)
test('accepted job → Deposit 50% → Issue → Record payment → Paid; Void a second invoice → Credited', async ({
  page,
}) => {
  /* … */
});
// e2e/invoice-portal.spec.ts (MSW)
test('customer page: photos, surcharge breakdown on a credit card, debit without one', async ({
  page,
}) => {
  /* … */
});
// e2e-real/phase9.spec.ts (real api, Postgres, Caddy, Chromium, Mailpit)
test('issue with email → Mailpit has one message to the customer with INV-000001.pdf attached; the diary has the email entry', async ({
  request,
}) => {
  /* GET http://mailpit:8025/api/v1/messages */
});
test('a forged Stripe webhook through Caddy is 400; a replayed signed one gives one payment', async ({
  request,
}) => {
  /* signs with the e2e whsec_ test secret when no Stripe key is set */
});
test('spec E2E #1 up to paid, in Stripe test mode: quote → send → accept → deposit invoice → pay 4242 → PAID; final invoice → pay → job PAID', async ({
  page,
  browser,
}) => {
  test.skip(!process.env['STRIPE_TEST_SECRET_KEY'], 'needs a Stripe test key (owner question 1)');
  /* frameLocator for the Payment Element; postal code A1A 1A1; poll the invoice until PAID; the receipt email is in Mailpit */
});
```

- [ ] **Step 2: Run them to verify they fail** — `pnpm --filter @openglazier/web e2e:docker` and `pnpm e2e:real` → FAIL on the new specs.
- [ ] **Step 3: Fix what the e2e finds** in the task that owns the code; record it under a Deviations heading in this plan.
- [ ] **Step 4: Run everything**

Run: `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build && pnpm --filter @openglazier/api test:pdf && pnpm --filter @openglazier/web e2e:docker && pnpm e2e:real` (then once more with the owner's test key from `~/og-private/stripe.env` exported as `STRIPE_TEST_*`).
Expected: all exit 0; the Stripe test-mode spec runs (not skipped) in the keyed run.

Then check the roadmap's Phase 9 exit criteria:

- a replayed Stripe webhook gives one payment and a bad signature gives 400 (Task 11 + e2e-real);
- surcharge tests: debit 0, prepaid 0, credit at 3% configured → 2.4%, Quebec 0, disabled 0 (Task 3, through the api in Task 11); the spike pinned Stripe's current Canadian surcharge flow (Task 11 Step 0, or "skipped: no key" until the owner sends one);
- the reminder sweep sends each due reminder exactly once, including after a DB restore (Task 8);
- spec E2E #1 up to "paid" in Stripe test mode (this task, keyed run).

- [ ] **Step 5: Commit** — `git add apps/web infra docs README.md && git commit -m "test(e2e): phase 9 invoices, customer payment, real email via mailpit, stripe test mode"`

**Deviations (Task 17, as built):**

- **No Stripe keys exist, so nothing here is a Stripe result.** The test-mode spec is a skipped `TODO(real-data)` at the end of `e2e-real/phase9.spec.ts` with the wiring it still needs (e2e-real.sh passing `STRIPE_TEST_*` as `STRIPE_*`, the `stripe/stripe-cli listen` container) and the command to run then: `set -a; . ~/og-private/stripe.env; set +a; pnpm e2e:real`. The roadmap's webhook and surcharge-spike exit criteria stay unticked.
- `e2e-real/phase9.spec.ts` (real api, Postgres, Caddy, Chromium, Mailpit) covers: accepted quote → deposit draft → issue with email → Mailpit has one message with `INV-…pdf` → its link opens the customer page, which says online card payment isn't available; quote and invoice tokens are a 404 on each other's routes; without keys `payment-preview` is `422` and a forged webhook through Caddy is `400`; a manual payment from the dialog → Paid → a receipt email; one payment per `Idempotency-Key`; deposit + progress + final = $1,506.23, the quote to the cent, and the job goes INVOICED → PAID; Void → a full credit note, Credited, the CN PDF; an invoice 10 days overdue → `INVOICE_OVERDUE`, two sweeps send one reminder, none to an opted-out customer, and aging shows it in 1–30 days. The overdue invoice is a draft whose due date is edited into the past before issuing (the api allows it).
- `e2e-real/phase9-no-smtp.spec.ts` runs in a second pass of `e2e-real.sh`: the same instance rebooted with `OG_NO_SMTP=1` (the app's command unsets `SMTP_URL`/`MAIL_FROM`), Playwright project `no-smtp` only. Settings and the composer say email is not set up; an issued invoice and a composed message reach no one (Mailpit is empty for that address), both rows are Skipped with the reason and the diary has two pinned "Not emailed" entries.
- `infra/compose/e2e-real.yml` gains `mailpit` (`axllent/mailpit:v1.27`); the app gets `SMTP_URL=smtp://mailpit:1025` and `MAIL_FROM`. The Playwright container gets `E2E_MAILPIT_URL` and the database env, because the spec runs **`openglazier sweep-reminders`** (new CLI command in `cli.ts`: one sweep now, through a pg-boss instance that only queues; the app's workers send). The owner can use it too, e.g. after fixing SMTP. The first test sets the domain to `glass.example.com` so emails carry links, and clears it after.
- Bugs the real stack found, fixed in the owning code:
  1. **Record payment crashed on plain HTTP** (Task 14): `PaymentDialog` called `crypto.randomUUID()`, which only exists in secure contexts. The owner's pre-domain LAN access and the e2e-real stack are plain HTTP; the mock e2e runs on `127.0.0.1`, which counts as secure, so it never showed. It now uses `features/field/uuid.ts` (Phase 8 had met the same thing), and root `eslint.config.js` forbids `crypto.randomUUID` in `apps/web/src` outside tests and mocks.
  2. **With no SMTP every email was recorded as sent** (Task 6): the log transport "succeeded", so the message said `sent` and the diary said "Email to …". Now the handler skips it before rendering the PDF: status `skipped`, error `Email is not set up: SMTP_URL is not set`, and a pinned "Not emailed: email is not set up …" diary entry on customer messages (owner notices keep only the skipped row). The job composer warns that nothing is sent (Task 16).
- Fixed from the `ponytail-audit` of `modules/billing`, `modules/comms` and `shared/{mail,sms,llm}`: 3. **The receipt email printed its own receipt** (Tasks 6/10): `send.ts` rebuilt `receiptHtml` with the invoice's current balance, the live customer name and another file name, so a receipt sent after a second payment said the wrong "Balance remaining". `billing/index.ts` exports `receiptDocument` (HTML, file name, balance right after the payment); the email, the owner's PDF and the customer's PDF all use it. 4. **STOP opted out only one customer** (Task 7): customers can share a mobile number, and Twilio's own STOP blocks the number. STOP/START now update every customer on that number. 5. **Resetting a message template was not audited** (Task 7): `DELETE /settings/message-templates/:channel/:key` writes `settings.templates.update` with `{ reset: true }` when an override existed.
- Audit findings left as they are (none is a bug at one owner's load):
  - A draft's due date may be before the issue date, so an invoice can be overdue (and reminded) the day it is issued; the e2e relies on it. Refuse or warn at issue if the owner finds it confusing.
  - `portal.ts` repeats part of `surchargeFor`'s rules (on, notice period, Quebec customer) to decide whether to announce a surcharge; both agree today. Export one `surchargeActive` from `pricing` if a rule changes.
  - Every owner PDF render and every email mints a new 365-day invoice link (raw tokens are never stored), so live links accumulate; revoke-all-for-invoice would need one query if a link leaks.
  - The pooled SMTP transporter is never closed on shutdown (connections just drop).
  - Not checked: the Stripe adapter's behaviour against Stripe itself (declines that come back as a status rather than an error, the preview surcharge API version), and Twilio's real API.
- No separate mock `e2e/invoice-portal.spec.ts`: Lane D's `e2e/billing.spec.ts` already covers the customer page (surcharge breakdown on a credit card, the no-keys message).
- `docs/contracts/crm.md`: the two v1.2 changelog lines are one entry, after v1.1.

---

## Phase exit

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
pnpm --filter @openglazier/api test:pdf && pnpm e2e:real
```

Expected: exit 0, `packages/pricing` coverage ≥ 90%. Then run `ponytail:ponytail-audit` for the phase and push.

## Open questions for the owner (none block the build)

1. **Stripe:** create the account (Canadian business, KYC) and put the **test** keys in a 600 file on the dev box (`STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_PUBLISHABLE_KEY`) so the test-mode run and the surcharge spike can run. Live keys and the production webhook come at go-live.
2. **Sending email:** which domain sends (e.g. `billing@<your domain>`), and which transactional provider (Postmark, Amazon SES, Mailgun, Brevo, SMTP2GO, or your existing mail host's SMTP)? You will add SPF, DKIM and DMARC records at your DNS host. The droplet cannot use ports 25/465/587, so the provider must offer 2525 (most do).
3. **Deposit:** what percentage do you take (50% is the placeholder), and do you ever bill progress payments?
4. **Terms:** due on receipt for homeowners and net 30 for builders, or something else? Any late fee (not built)? The wording you want printed under "Terms".
5. **Card surcharge:** do you want it at all? If yes: your rate (at most 2.4%), and confirm you have given Stripe and Mastercard 30 days' written notice. You do not work in Quebec, right?
6. **Saved cards:** may customers save a card at their first payment? Would you want to charge a saved card yourself for the final balance (needs the customer's written authorisation; not built)?
7. **Reminders:** quote follow-ups at 3 and 7 days and payment reminders 1 and 7 days after the due date, between 08:00 and 20:00, by email (and SMS if you get Twilio) — right days, and any wording you already use?
8. **SMS:** do you want Twilio (a Canadian number, billed monthly plus per message)? Without it, "On my way" opens your phone's messages app with the text ready.
9. **AI drafts:** an endpoint to use (a local model on your own server, or none)?
10. **First invoice number:** start at INV-000001, or continue from your current system's next number?

Already open from earlier phases (repeat in the phase report): crew names, hours and visit lengths; OpenRouteService key; railing systems and code heights; entrance patch-fitting line and templates; PO self-check wording; custom job statuses; shower deductions and hinge ratings; supplier price sheets; Flexijet sample exports.
