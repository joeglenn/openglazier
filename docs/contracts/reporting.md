# Reporting API contract (v1): the dashboard

Owner: the reporting context (`apps/api/src/modules/reporting`, Phase 6 Task 8). Zod mirror: `packages/contracts/src/reporting.ts`. Every route is under `/api`, needs a session and, on non-GET, the `x-csrf-token` header, and can return the common errors in [auth-setup.md](./auth-setup.md#errors-every-authenticated-route-can-return-v13). Errors are `application/problem+json`.

## Model

| Schema              | Fields                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DashboardCardId`   | `quotes-follow-up`, `install-ready`, `awaiting-delivery`, `overdue-pos`, `ready-to-invoice`, `overdue-invoices`, `tasks-due`                                                                                                                                                                                                   |
| `DashboardSettings` | `order: DashboardCardId[]` (duplicates dropped, missing cards appended, so it is always a permutation), `hidden: DashboardCardId[]`. Stored in `instance_settings.dashboard`; the default is every card in the order above, none hidden.                                                                                       |
| `Dashboard`         | `cards: { id, title, count, items: { kind: job \| quote \| po \| task, id, label, sub, since: string \| null, href }[] (≤ 20), groups?: { label, count }[] }[]`, in `order` without the hidden cards. `groups` only on `overdue-pos` (by supplier). `since` is a timestamp, or a `YYYY-MM-DD` date for due and expected dates. |

## Routes

| Route                     | Request             | Response                                          |
| ------------------------- | ------------------- | ------------------------------------------------- |
| `GET /dashboard`          |                     | `200 Dashboard`                                   |
| `GET /settings/dashboard` |                     | `200 DashboardSettings`                           |
| `PUT /settings/dashboard` | `DashboardSettings` | `200 DashboardSettings` · `400` (unknown card id) |

## Changelog

- v1 (Phase 6): first version.
