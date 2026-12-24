# Accountant export API contract (v1): GST summary, invoices, credit notes, payments and receivables aging

Owner: the reporting context (`apps/api/src/modules/reporting`, Phase 11, spec I13). Zod mirror: `packages/contracts/src/accountant.ts`. Every route is under `/api`, needs a session, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

**Units:** money is `{ "cents": "<integer string>" }`, CAD, as in [billing.md](./billing.md). Basis points (`rateBp`) are integer strings. Dates are company-local `YYYY-MM-DD`.

**Not tax advice.** Every return line below is a **suggestion**: the accountant decides. The page and the PDF carry the same sentence.

## Model

| Schema             | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AccountantQuery`  | `from?`, `to?` (`YYYY-MM-DD`, inclusive). Both or neither (`400 to`); `from ≤ to` (`400 to`). Neither: the previous calendar quarter of company today, decided by the api.                                                                                                                                                                                                                                                                                                                                                                                        |
| `AccountantFile`   | `gst-summary.csv` · `invoices.csv` · `credit-notes.csv` · `payments.csv` · `aging.csv`                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `GstCodeRow`       | `code`, `name`, `rateBp` (as printed on each document), `invoices: { taxable, tax }`, `creditNotes: { taxable, tax }` (negative), `net: { taxable, tax }`. A rate change or a renamed code is a separate row.                                                                                                                                                                                                                                                                                                                                                     |
| `AgingRow`         | `invoiceId`, `number`, `customerName`, `issuedOn`, `dueOn`, `bucket` (`current` · `1-30` · `31-60` · `61-90` · `91+` · `credit`), `balance`. Zero balances are left out; a negative balance (overpaid) is a `credit` row.                                                                                                                                                                                                                                                                                                                                         |
| `AccountantExport` | `from`, `to`, `timezone`, `generatedAt` (instant); `gst: { codes: GstCodeRow[], line101, line103, line107, netTax, quickMethodBase, surcharges }`; `invoices` / `creditNotes: { rows: LedgerDocumentRow[], totals: { subtotal, tax, total } }`; `payments: { rows: LedgerPaymentRow[], totals: { amount, surcharge, charged }, byMethod: { method, amount, surcharge }[] }`; `aging: { asOf, rows: AgingRow[], totals: Record<bucket, Money>, creditOwing }`; `ties: { openingAr, documents, payments, closingAr, rollForward, documentTotals, taxLines, aging }` |

`LedgerDocumentRow` and `LedgerPaymentRow` are the ledger rows of [billing.md](./billing.md) (`packages/contracts/src/billing.ts`): signed amounts, credit notes and refunds negative.

**GST lines (suggested):**

- `line101` = Σ document subtotals (credit notes negative) + `surcharges` (exempt supplies count on line 101).
- `line103` = Σ GST/HST on the period's invoices.
- `line107` = Σ GST/HST on the period's credit notes, as a positive amount (ETA s. 232). Many bookkeepers net it into line 103 instead; `GstCodeRow.net` shows that view.
- `netTax` = `line103 − line107`.
- `quickMethodBase` = Σ GST-included document totals (credit notes negative, surcharges excluded). No remittance rate is applied.
- `surcharges` = net card surcharges (payments − refunds).

Amounts are cents: the accountant rounds to dollars.

### CSV files

Data rows only (totals and ties are in the page and the PDF). RFC 4180, `\r\n` line ends, UTF-8. Amounts are dollars with two decimals (`-753.11`), dates `YYYY-MM-DD`. A text cell starting with `=`, `+`, `-`, `@`, TAB or CR gets a leading `'` (formula-injection guard); money cells are never guarded.

| File               | Columns                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `gst-summary.csv`  | Code, Name, Rate %, Invoices taxable, Invoices tax, Credit notes taxable, Credit notes tax, Net taxable, Net tax         |
| `invoices.csv`     | Number, Kind, Issued, Due, Job, Customer, Subtotal, Tax, Total                                                           |
| `credit-notes.csv` | Number, Issued, Credits invoice, Job, Customer, Subtotal, Tax, Total                                                     |
| `payments.csv`     | Date, Type (`Payment` · `Refund`), Invoice, Customer, Method, Amount, Card surcharge, Total charged, Processor reference |
| `aging.csv`        | Invoice, Customer, Issued, Due, `Bucket on <to>` (`current` … `91+`, or `Credit owing`), Balance                         |

## Rules

- **Periods are company-local dates.** Documents count by `issued_on`, payments by `received_on`, refunds by `refunded_on`; aging is the balances as of `to`. Those dates were fixed in the instance time zone when each row was written, so a period is a plain date range and an old period's GST never changes.
- **Each issued document appears once**, in its own section, in the period of its own `issued_on`. A void is a full credit note (there is no VOID status): an invoice voided in a later period stays in its own period's invoice list, and the credit note is in the later period's credit-note list.
- **Card surcharges are exempt** (CRA GI-200): never in a tax row, listed per payment, summed as `gst.surcharges` and added to suggested line 101.
- **A refund changes GST only when a credit note is issued with it** (RC4022). Refunds are negative rows in the payments section (with their surcharge share) and reopen the invoice's balance in the aging list.
- **Sums only.** The export adds stored cents; it never multiplies by a rate or re-rounds.
- **Ties** are computed on every export, from reads in one `REPEATABLE READ` snapshot:
  - `rollForward`: `openingAr` (balances on `from − 1`) + `documents` (Σ period document totals) − `payments` (Σ period payments, refunds negative) = `closingAr` (balances on `to`).
  - `documentTotals`: Σ subtotals + Σ tax = Σ totals.
  - `taxLines`: Σ tax rows = Σ document tax.
  - `aging`: Σ aging buckets + `creditOwing` = `closingAr`.

  If any is `false`, the page and the PDF say **"DOES NOT TIE: do not file from this export"**.

## Routes

| Route                                    | Request           | Response                                                                                                                                                          |
| ---------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /accountant-export?from=&to=`       | `AccountantQuery` | `200 AccountantExport` (no query: the previous calendar quarter in company time) · `400 to` (only one date, or `to` before `from`) · `400 from`/`to` (not a date) |
| `GET /accountant-export/:file?from=&to=` | `AccountantQuery` | `200 text/csv; charset=utf-8`, `attachment; filename="accountant-<from>-<to>-<file>"` · `400 file` (not one of the five) · the same `400`s                        |
| `GET /accountant-export.pdf?from=&to=`   | `AccountantQuery` | `200 application/pdf` (`accountant-<from>-<to>.pdf`) · the same `400`s · `503 EXTERNAL_SERVICE_ERROR` (Chromium down)                                             |

## Sources

Official CRA pages, read 2026-12-23:

- [Instructions for preparing a GST/HST return](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/instructions-preparing-return.html) (lines 101, 103, 104, 107; when GST is collectible)
- [Calculate the net GST/HST](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/calculate-net-gst-hst.html)
- [RC4022, General Information for GST/HST Registrants](https://www.canada.ca/content/dam/cra-arc/formspubs/pub/rc4022/rc4022-24e.pdf) (credit notes, refunds)
- [GST/HST Info Sheet GI-200, credit card surcharges](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-200/application-gst-hst-credit-card-surcharges.html)
- [RC4058, Quick Method of Accounting](https://www.canada.ca/content/dam/cra-arc/formspubs/pub/rc4058/rc4058-25e.pdf)
- [GST/HST records to keep](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/gst-hst-records-keep.html)

## Changelog

- v1 (Phase 11 Task 1): first version.
