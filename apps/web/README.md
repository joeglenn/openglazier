# @openglazier/web

The OpenGlazier single-page app: setup wizard, sign-in (with TOTP), settings and the app shell.
React 19, Vite, TanStack Router and Query, Mantine. It talks only to `/api`
(contract: `docs/contracts/auth-setup.md`, zod schemas in `@openglazier/contracts`).

## Scripts

| Command                                     | What it does                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm --filter @openglazier/web dev`        | Vite dev server; `/api`, `/healthz`, `/readyz` proxy to `127.0.0.1:3000`         |
| `pnpm --filter @openglazier/web dev:mock`   | Dev server with the MSW mock api instead (no backend needed)                     |
| `pnpm --filter @openglazier/web build`      | Static build in `dist/`, then fails if any MSW code reached it                   |
| `pnpm --filter @openglazier/web e2e`        | Playwright against the dev server with mocks (needs Chromium's system libraries) |
| `pnpm --filter @openglazier/web e2e:docker` | The same e2e inside `mcr.microsoft.com/playwright` (no system libraries needed)  |

Set `OG_SHOTS=/some/dir` on an e2e run to save mock-backed screenshots there (`mock-<width>-<name>.png`).
The 3D viewer needs WebGL; headless Chromium has no GPU, so `playwright.config.ts` runs it on SwiftShader.
`build` also fails if three.js lands in the initial bundle (`scripts/assert-lazy-three.mjs`): the viewer
loads with the `/designs/_test-panel` route.

`e2e-real/` runs against the real api behind real Caddy: `pnpm e2e:real` from the repo root (see the root
README). Its screenshots are `real-<width>-<name>.png`.

## Mock api

`src/mocks/` is a stateful MSW mock of the contract. It runs only when `VITE_API_MOCK=1` in dev, and in
the unit tests. It refuses what the real api refuses (CSRF, setup token, SVG logos, lockout, and so on).
Its state lives in `localStorage` (`og-mock-db`). Mock-only values: setup token `mock-setup-token`,
TOTP code `123456`; domains starting `wrong.` point elsewhere and `nxdomain.` resolve to nothing.

## Serving the build

`dist/` is plain static files, served by Caddy from `/srv` in the all-in-one image:

- Files under `/assets/` have content hashes in their names: cache them for a year, `immutable`.
- `index.html`, `sw.js`, `registerSW.js` and `manifest.webmanifest` must not be cached (`no-cache`), or
  clients keep an old app.
- SPA fallback: any path that is not a file and not `/api/*`, `/internal/*`, `/healthz` or `/readyz`
  answers with `/index.html` (Caddy: `try_files {path} /index.html`).
- The service worker caches only the app shell (built files). It never caches `/api` responses.
