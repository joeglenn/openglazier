# Phase 1: Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Also load `ponytail:ponytail` (full), `superpowers:test-driven-development` and `superpowers:verification-before-completion`. Run `ponytail:ponytail-review` on the branch before reporting.

**Goal:** The owner can set up and sign in to the app running on the dev box, with background jobs, sessions, file storage and CPU work ready for every later phase.

**Architecture:** One `apps/api` process built from a hand-written composition root (`main.ts`). It runs Fastify 5 HTTP, pg-boss workers and one Piscina `CpuPool`, chosen by `ROLE`. All state is in Postgres: Prisma tables, the `pgboss` schema and a `sessions` table. In this phase it runs on the dev box: the compose Postgres, the app under `node`, and the SPA under Vite, which proxies `/api`. The all-in-one production image (s6-overlay + Postgres + app + Caddy, ADR-012) is Phase 13. Ports exist only at external edges (`JobQueue`, `ObjectStorage`).

**Tech Stack:** Node 22, TypeScript strict, Fastify 5 + `fastify-type-provider-zod`, zod 4, Prisma 6 + Postgres 16, pg-boss, Piscina, `@node-rs/argon2`, `otpauth`, pino, Vitest + Testcontainers, React 19 + Vite + TanStack Router/Query + Mantine, Playwright, Docker Compose (dev Postgres only).

**Spec:** [`../spec.md`](../spec.md) (§0.2, §2.1, §2.2, §2.7, §3 account tables, §4, §5, §6) and [`../contracts/auth-setup.md`](../contracts/auth-setup.md) v1.1. Roadmap: [`../roadmap.md`](../roadmap.md), Phase 1.

## Starting state

This plan starts from `main` at or after `57a4aaa` (the code-fixes merge). Task 1 checks each of these and stops if one is missing.

- `packages/core/src/{units,geometry,design-engine,design-modules}`, imported as `@openglazier/core/<folder>`.
  - `TICKS_PER_INCH = 8128`, `TICKS_PER_MM = 320`, `Length.ticks(n)`, `.ticks`, and `toFractionalInches(den, 'nearest' | 'down')`.
  - `Money` is CAD-only (`Money.cents(c)`) and `mulBp` rounds half-up on the magnitude.
- `computeTax(lines, policy)` in `packages/pricing/src/tax.ts` returns `TaxBreakdown { byCode, total }`.
- `transition()` uses own-property lookup.
- `toProblemDetails` keeps the 4xx status of Fastify `FST_*` errors (code `REQUEST_REJECTED`). Other libraries' `statusCode` stays 500.
- `apps/worker` and Turborepo are gone. Builds use `pnpm -r build`.
- `infra/compose` is dev-only (Postgres). `infra/caddy/Caddyfile` is the all-in-one image's config: the app on `127.0.0.1:3000`, `:80` for private/tailnet clients only, a 308 redirect for everyone else, HSTS on HTTPS.
- `.dependency-cruiser.cjs` has `no-undeclared-deps`, `api-domain-framework-free` and `api-domain-no-node`.
- CI runs on GitHub Actions with the same gate. **Run the local gate before every push; CI must stay green.**

## Global Constraints

- Every HTTP route is under `/api`, except `/healthz`, `/readyz` and `/internal/tls-allowed`.
- Errors are RFC 9457 problem+json produced by `toProblemDetails` in `apps/api/src/shared/errors.ts`.
- Cookies: `og_session` (httpOnly, SameSite=Lax, Path=/, `Secure` when `X-Forwarded-Proto: https` came from a trusted proxy: Caddy in the image, Vite in dev, both on loopback) and `og_csrf`. Every non-GET request carries `x-csrf-token` equal to `og_csrf`, except `POST /api/setup` and `POST /api/auth/login`, which check `Origin`.
- Plain HTTP is accepted only from the RFC 1918 ranges, the RFC 6598 shared address space (used by tailnets) and loopback (`DEFAULT_PLAIN_HTTP_CLIENTS`). A plain-HTTP login from anywhere else returns `403 HTTPS_REQUIRED`.
- One owner: the `users` table can hold at most one row.
- Currency is `CAD` only. Contract v1.1 still lists `CAD | USD`; the spec wins.
- `/readyz` returns `{ db, storage }` in this phase (Phase 5 adds `pdf`). Contract v1.1's `/readyz` shape still lists two services that no longer exist; the spec wins. The integrator bumps the contract to v1.2.
- New code uses only the stack in spec §2 and §4: Fastify, Prisma, pg-boss, Piscina. No other queue, cache, framework or `Result` library.
- Passwords: at least 12 characters, argon2id. Session lifetime 30 days sliding; `last_seen_at` is updated at most once a minute.
- Lockout: 5 failed logins per email or per IP within 15 minutes → `429 TOO_MANY_ATTEMPTS` with `Retry-After`.
- `CpuPool`: `maxThreads` from `CPU_POOL_THREADS` (default 2), `idleTimeout` 30 s, per-task timeout 5 s.
- Postgres in tests comes from Testcontainers (`postgres:16-alpine`), labelled `og-test=phase1`, at most 8 test workers.
- Lint, typecheck, test and depcheck must pass after every task, run locally before pushing; CI runs the same gate. Conventional commits.

## Review Focus

1. **A spoofed `X-Forwarded-Proto: https` from a client that is not Caddy** must not mark the request secure. Login from a public IP stays `403 HTTPS_REQUIRED` (Task 12).
2. **Two `POST /api/setup` requests at the same time** must give exactly one `201`; the other gets `409 ALREADY_CONFIGURED` (Task 11).
3. **An app restart** must keep the owner signed in, because sessions are in Postgres. An expired session gets `401`, and the sweep deletes its row (Task 10).
4. **A TOTP code replayed within its 30 s window** must be rejected, even though it is still "valid" by clock (Task 13).
5. **A domain typed as `Shop.Example.com.` or `https://shop.example.com:443/`** must be saved as `shop.example.com`, and the TLS ask must accept `SHOP.example.com` (Task 14).

---

## File structure

```
apps/api/
  package.json                       # adds fastify, pg-boss, piscina, prisma, argon2, otpauth, pino, tsx (dev)
  prisma/schema.prisma               # account tables (spec §3)
  prisma/migrations/0001_account/migration.sql
  src/main.ts                        # composition root; ROLE switch
  src/config.ts                      # env → Config (zod)
  src/app.ts                         # buildApp(deps): FastifyInstance
  src/roles.ts                       # partsForRole()
  src/shutdown.ts                    # graceful shutdown
  src/cli.ts                         # `openglazier setup-token | reset-password`
  src/shared/errors.ts               # (exists) + ForbiddenError, 4xx framework mapping
  src/shared/http/error-handler.ts   # setErrorHandler → toProblemDetails
  src/shared/http/client-ip.ts       # trusted-proxy + private-range checks
  src/shared/http/auth-hook.ts       # onRequest auth + public allowlist + CSRF
  src/shared/db/prisma.ts            # createPrisma(url)
  src/shared/db/test-db.ts           # startTestDb() for integration tests
  src/shared/jobs/queues.ts          # JobData registry
  src/shared/jobs/job-queue.ts       # JobQueue port + pg-boss adapter (or outbox fallback)
  src/shared/jobs/workers.ts         # startWorkers()
  src/shared/cpu/cpu-pool.ts         # CpuPool (Piscina)
  src/shared/cpu/worker.ts           # Piscina entry: dispatch by task name
  src/shared/cpu/tasks.ts            # CpuTasks registry
  src/shared/storage/object-storage.ts  # ObjectStorage port + fs adapter + signed URLs
  src/shared/audit.ts                # audit(tx, entry)
  src/modules/account/index.ts       # facade
  src/modules/account/numbering.ts   # next(tx, kind)
  src/modules/account/sessions.ts    # session store
  src/modules/account/setup.routes.ts / setup.service.ts
  src/modules/account/auth.routes.ts / auth.service.ts
  src/modules/account/settings.routes.ts / settings.service.ts
  src/modules/account/domain-name.ts # normaliseDomain()
  src/health.routes.ts               # /healthz, /readyz, /internal/tls-allowed
packages/contracts/src/auth-setup.ts # zod schemas for the contract
apps/web/                            # Vite SPA shell
infra/compose/docker-compose.yml     # dev only: postgres
infra/scripts/smoke.sh
e2e/phase1.spec.ts                   # Playwright
```

---

### Task 1: Baseline check

**Files:** none (read-only).

**Interfaces:**

- Consumes: `main` after the code-fixes merge.
- Produces: a go/no-go for Phase 1.

- [ ] **Step 1: Run the checks**

```bash
cd ~/projects/og-wt/phase-01-platform
git merge-base --is-ancestor 57a4aaa HEAD && echo ok
grep -n "TICKS_PER_INCH = 8128" packages/core/src/units/length.ts
grep -n "TICKS_PER_MM = 320" packages/core/src/units/length.ts
grep -c "'USD'" packages/core/src/units/money.ts        # expect 0
grep -n "TaxBreakdown" packages/pricing/src/tax.ts
grep -n "Object.hasOwn" apps/api/src/shared/domain/state-machine.ts
grep -n "FST_" apps/api/src/shared/errors.ts
grep -n "redir https" infra/caddy/Caddyfile
grep -n "no-undeclared-deps" .dependency-cruiser.cjs
test ! -e turbo.json && test ! -e apps/worker && echo ok
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck
```

Expected: every grep prints one or more lines (the `'USD'` count prints `0`), both `ok` lines print, and the gate exits 0.

> Note (p1a): `57a4aaa` is not an ancestor of main after the rebase; every content check above still passes, so the check is the content, not the SHA.

- [ ] **Step 2: Stop if any check fails**

Report the failing line to the integrator and stop. Those fixes belong to the code-fixes branch, not this phase.

---

### Task 2: Context layering rules

**Files:**

- Modify: `.dependency-cruiser.cjs` (integrator file: smallest edit, call it out in the report)
- Test: the probe below (deleted after the check)

**Interfaces:**

- Consumes: Task 1.
- Produces: two dependency-cruiser changes (spec §2.1):
  - `api-domain-framework-free` and `api-domain-no-node` apply only to `modules/(sales|billing|procurement|design)/domain/`. CRUD contexts have no `domain/`.
  - A new rule `routes-no-solve`: files matching `^apps/api/src/modules/[^/]+/(routes\.ts|interface/)` may not import `@openglazier/core/design-modules`.

- [ ] **Step 1: Write the failing check**

Create the probe `apps/api/src/modules/sales/interface/_probe.ts` containing `import '@openglazier/core/design-modules';`, then run `pnpm -w depcheck`.
Expected: FAIL is wanted, but today it PASSES (no rule yet). That is the red step.

- [ ] **Step 2: Add the rules**

Edit `.dependency-cruiser.cjs` as above.

- [ ] **Step 3: Verify**

Run: `pnpm -w depcheck`
Expected: FAIL naming `routes-no-solve`. Then delete the probe and run `pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck`.
Expected: exit 0.

> Note (p1a): `routes-no-solve` matches `[^/]*routes\.ts$`, so `setup.routes.ts` and friends are covered too.

- [ ] **Step 4: Commit**

```bash
git add .dependency-cruiser.cjs && git commit -m "chore(depcheck): full layering only in sales/billing/procurement/design; routes never import design modules"
```

---

### Task 3: Config, Fastify app and problem+json

**Files:**

- Create: `apps/api/src/config.ts`, `apps/api/src/app.ts`, `apps/api/src/shared/http/error-handler.ts`, `apps/api/src/health.routes.ts`
- Modify: `apps/api/src/shared/errors.ts` (add `ForbiddenError`), `apps/api/package.json`
- Test: `apps/api/src/config.test.ts`, `apps/api/src/app.test.ts`, `apps/api/src/shared/errors.test.ts`

**Interfaces:**

- Consumes: `toProblemDetails(err: unknown, traceId: string): ProblemDetails` (exists).
- Produces:

```ts
// config.ts
export type Role = 'all' | 'web' | 'worker';
export interface Config {
  readonly role: Role;
  readonly port: number; // PORT, default 3000
  readonly databaseUrl: string; // DATABASE_URL
  readonly encryptionKey: Buffer; // APP_ENCRYPTION_KEY: 64 hex chars → 32 bytes
  readonly storageRoot: string; // STORAGE_FS_ROOT
  readonly cpuPoolThreads: number; // CPU_POOL_THREADS, default 2
  readonly trustedProxies: readonly string[]; // TRUSTED_PROXIES, CIDRs, default ['127.0.0.1/32', '::1/128']
  readonly plainHttpClients: readonly string[]; // PLAIN_HTTP_CLIENTS, default DEFAULT_PLAIN_HTTP_CLIENTS (RFC 1918 + RFC 6598 + loopback)
  readonly encryptionKeySource: 'env' | 'file'; // env, else /data/config/app-encryption-key when present
  readonly logLevel: string;
}
export class ConfigError extends Error {
  readonly missing: readonly string[];
}
export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config;

// app.ts: AppDeps grows by one field per later task
export interface AppDeps {
  readonly config: Config;
  readonly log: import('pino').Logger;
}
export function buildApp(deps: AppDeps): Promise<import('fastify').FastifyInstance>;

// errors.ts
export class ForbiddenError extends AppError {
  readonly status = 403;
  constructor(code: 'INVALID_SETUP_TOKEN' | 'HTTPS_REQUIRED', message: string);
}
```

- [ ] **Step 1: Write the failing tests**

```ts
// config.test.ts
it('lists every missing variable', () => {
  expect(() => loadConfig({})).toThrow(ConfigError);
  try {
    loadConfig({});
  } catch (e) {
    expect((e as ConfigError).missing).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'APP_ENCRYPTION_KEY']),
    );
  }
});
it('rejects a key that is not 32 bytes', () => {
  expect(() => loadConfig({ ...validEnv, APP_ENCRYPTION_KEY: 'abcd' })).toThrow(/32 bytes/);
});
it('reads APP_ENCRYPTION_KEY from /data/config when env lacks it (ADR-012 first boot)', () => {
  const c = loadConfig({
    ...validEnv,
    APP_ENCRYPTION_KEY: undefined,
    OG_CONFIG_DIR: dirWithKeyFile,
  });
  expect([c.encryptionKey.length, c.encryptionKeySource]).toEqual([32, 'file']);
});
it('defaults ROLE to all and CPU_POOL_THREADS to 2', () => {
  const c = loadConfig(validEnv);
  expect([c.role, c.cpuPoolThreads]).toEqual(['all', 2]);
});

// app.test.ts (fastify.inject, no network)
it('GET /healthz → 200 {status:"ok"}', async () => {
  const r = await app.inject('/healthz');
  expect([r.statusCode, r.json()]).toEqual([200, { status: 'ok' }]);
});
it('unknown /api route → 404 problem+json with traceId', async () => {
  const r = await app.inject('/api/nope');
  expect(r.statusCode).toBe(404);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.json().traceId).toMatch(/^[0-9a-f-]{36}$/);
});
it('malformed JSON body → 400 REQUEST_REJECTED, not 500', async () => {
  const r = await app.inject({
    method: 'POST',
    url: '/api/_echo',
    headers: { 'content-type': 'application/json' },
    payload: '{',
  });
  expect([r.statusCode, r.json().code]).toEqual([400, 'REQUEST_REJECTED']);
});
it('a thrown Error("pg password=hunter2") → 500 with a generic detail', async () => {
  const r = await app.inject('/api/_boom');
  expect(r.statusCode).toBe(500);
  expect(r.body).not.toContain('hunter2');
});

// errors.test.ts
it('an oversized body (FST_ERR_CTP_BODY_TOO_LARGE) → 413 through the real handler', async () => {
  const r = await app.inject({
    method: 'POST',
    url: '/api/_echo',
    headers: { 'content-type': 'application/json' },
    payload: 'x'.repeat(2_000_000),
  });
  expect(r.statusCode).toBe(413);
});
it('ForbiddenError → 403 with its code', () => {
  expect(toProblemDetails(new ForbiddenError('HTTPS_REQUIRED', 'x'), 't').code).toBe(
    'HTTPS_REQUIRED',
  );
});
```

`/api/_echo` and `/api/_boom` are registered only inside the test file, on the app instance returned by `buildApp`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/config.test.ts apps/api/src/app.test.ts apps/api/src/shared/errors.test.ts`
Expected: FAIL with "Cannot find module './config.js'" (and similar for `./app.js`).

- [ ] **Step 3: Implement**

- Add the dependencies: `pnpm add --filter @openglazier/api fastify fastify-type-provider-zod pino`.
- `buildApp`: `Fastify({ loggerInstance: deps.log, genReqId: () => randomUUID() })`, the zod validator and serializer compilers, `registerErrorHandler(app)` (which calls `toProblemDetails(err, req.id)` and sends it as `application/problem+json`), a not-found handler that throws `NotFoundError`, and `/healthz`.
- `toProblemDetails` already maps Fastify `FST_*` 4xx errors; only `ForbiddenError` is new in `errors.ts`. Set `bodyLimit: 1_048_576` on the instance.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2.
Expected: PASS (3 files).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): Fastify app, config loader and problem+json error handler"
```

---

### Task 4: Prisma schema v1 and the test database

**Files:**

- Create: `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/0001_account/migration.sql`, `apps/api/src/shared/db/prisma.ts`, `apps/api/src/shared/db/test-db.ts`
- Test: `apps/api/src/shared/db/schema.test.ts`

**Interfaces:**

- Consumes: Config `databaseUrl`.
- Produces:

```ts
export function createPrisma(url: string): PrismaClient;
export type Tx = Prisma.TransactionClient;
export interface TestDb {
  readonly url: string;
  readonly prisma: PrismaClient;
  stop(): Promise<void>;
}
export function startTestDb(): Promise<TestDb>; // postgres:16-alpine, runs `prisma migrate deploy`
```

The tables are the spec §3 "account" block: `users`, `sessions`, `login_attempts`, `company_profile`, `instance_settings`, `numbering_sequences`, `tax_codes`, `audit_log`, `idempotency_keys`. The single-owner rule is enforced by the `users.singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton)` column.

- [ ] **Step 1: Write the failing test**

```ts
it('migrates an empty database', async () => {
  const rows = await db.prisma.$queryRaw<
    { n: bigint }[]
  >`SELECT count(*)::bigint AS n FROM information_schema.tables WHERE table_name IN ('users','sessions','instance_settings')`;
  expect(rows[0]?.n).toBe(3n);
});
it('refuses a second owner', async () => {
  await db.prisma.user.create({ data: { email: 'a@x.ca', passwordHash: 'h' } });
  await expect(
    db.prisma.user.create({ data: { email: 'b@x.ca', passwordHash: 'h' } }),
  ).rejects.toThrow(/Unique constraint/);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/src/shared/db/schema.test.ts`
Expected: FAIL with "Cannot find module './test-db.js'".

- [ ] **Step 3: Implement**

Add the dependencies `prisma` and `@prisma/client`, and `@testcontainers/postgresql` (dev). `startTestDb` starts the container with the label `og-test=phase1`, then runs `prisma migrate deploy` via `execFile` with `DATABASE_URL` set.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS (2 tests). `docker ps --filter label=og-test=phase1` is empty afterwards.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): Prisma schema v1 (single-owner account tables) + Testcontainers helper"
```

---

### Task 5: Spike: pg-boss transactional send (`JobQueue`)

**Files:**

- Create: `apps/api/src/shared/jobs/queues.ts`, `apps/api/src/shared/jobs/job-queue.ts`
- Modify: `docs/adr/005-queue-in-postgres.md` (record the result)
- Test: `apps/api/src/shared/jobs/job-queue.test.ts`

**Interfaces:**

- Consumes: `Tx`, `startTestDb()`.
- Produces:

```ts
// queues.ts: every later phase adds its queues here
export interface JobData {
  readonly noop: { readonly n: number };
}
export type QueueName = keyof JobData;

// job-queue.ts
export interface SendOptions {
  readonly singletonKey?: string;
  readonly startAfter?: Date;
  readonly retryLimit?: number;
}
export interface JobQueue {
  send<Q extends QueueName>(tx: Tx, queue: Q, data: JobData[Q], opts?: SendOptions): Promise<void>;
}
export function createJobQueue(boss: PgBoss): JobQueue;
```

- [ ] **Step 1: Write the failing test**

```ts
const count = async () =>
  (
    await db.prisma.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*)::bigint n FROM pgboss.job WHERE name='noop'`
  )[0]?.n;

it('a committed transaction leaves exactly one job', async () => {
  await db.prisma.$transaction(async (tx) => {
    await jobs.send(tx, 'noop', { n: 1 });
  });
  expect(await count()).toBe(1n);
});
it('a rolled-back transaction leaves no job', async () => {
  await expect(
    db.prisma.$transaction(async (tx) => {
      await jobs.send(tx, 'noop', { n: 2 });
      throw new Error('rollback');
    }),
  ).rejects.toThrow('rollback');
  expect(await count()).toBe(1n);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/src/shared/jobs/job-queue.test.ts`
Expected: FAIL with "Cannot find module './job-queue.js'".

- [ ] **Step 3: Implement the primary path**

- Add `pg-boss`. Create the `noop` queue with `boss.createQueue('noop')`.
- `send` calls `boss.send(queue, data, { ...opts, db: { executeSql: (text, values) => tx.$queryRawUnsafe(text, ...values).then((rows) => ({ rows })) } })`.
- Check the `db` option's shape against the installed pg-boss version's types before writing the adapter.

- [ ] **Step 4: Run the test**

Run: the same command as Step 2.
Expected: PASS (2 tests). If it passes, skip Step 5.

- [ ] **Step 5: Fallback, only if Step 4 cannot pass**

- Add the migration `0002_job_outbox`: `job_outbox(id uuid primary key, queue text, data jsonb, options jsonb, created_at timestamptz default now())`.
- `send` inserts into `job_outbox` through `tx`.
- Add `drainOutbox(prisma: PrismaClient, boss: PgBoss): Promise<number>`, started by `startWorkers` every 1 s. It selects 100 rows `FOR UPDATE SKIP LOCKED`, calls `boss.send(queue, data, { ...options, id })` for each (the row's uuid becomes the job id, so a re-send after a crash is a no-op), then deletes the rows, all in one transaction.
- Change the test to call `drainOutbox` before `count()`, and add: `drainOutbox` twice → `count()` is still `1n`.

> Note (p1a): Step 4 passed with pg-boss 12's own `fromPrisma(tx)` adapter; no outbox. `createQueues(boss)` must run after `boss.start()`.

- [ ] **Step 6: Record the result**

Write one paragraph in `docs/adr/005-queue-in-postgres.md` under "Spike result": which path is in use, the pg-boss version, and the exact `db` adapter shape.

- [ ] **Step 7: Commit**

```bash
git add apps/api docs/adr/005-queue-in-postgres.md && git commit -m "feat(api): JobQueue with pg-boss send inside the Prisma transaction (spike result in ADR-005)"
```

---

### Task 6: Workers, ROLE switch and graceful shutdown

**Files:**

- Create: `apps/api/src/shared/jobs/workers.ts`, `apps/api/src/roles.ts`, `apps/api/src/shutdown.ts`, `apps/api/src/main.ts`
- Test: `apps/api/src/roles.test.ts`, `apps/api/src/shutdown.test.ts`

**Interfaces:**

- Consumes: `JobData`, `QueueName`, `Config.role`.
- Produces:

```ts
export type Handler<Q extends QueueName> = (
  data: JobData[Q],
  ctx: { readonly jobId: string },
) => Promise<void>;
export type Handlers = {
  readonly [Q in QueueName]?: { readonly handler: Handler<Q>; readonly concurrency: number };
};
export function startWorkers(boss: PgBoss, handlers: Handlers): Promise<void>;
export function partsForRole(role: Role): { readonly http: boolean; readonly workers: boolean };
export interface Stoppable {
  readonly app?: FastifyInstance;
  readonly boss?: PgBoss;
  readonly cpu?: { destroy(): Promise<void> };
  readonly prisma: PrismaClient;
}
export function shutdown(parts: Stoppable, graceMs?: number): Promise<void>; // default 25_000
```

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['all', { http: true, workers: true }],
  ['web', { http: true, workers: false }],
  ['worker', { http: false, workers: true }],
] as const)('ROLE=%s', (role, parts) => expect(partsForRole(role)).toEqual(parts));

it('shutdown waits for an in-flight job to finish', async () => {
  let finished = false;
  await startWorkers(boss, {
    noop: {
      concurrency: 1,
      handler: async () => {
        await sleep(300);
        finished = true;
      },
    },
  });
  await db.prisma.$transaction((tx) => jobs.send(tx, 'noop', { n: 1 }));
  await waitForState(boss, 'noop', 'active');
  await shutdown({ boss, prisma: db.prisma });
  expect(finished).toBe(true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/roles.test.ts apps/api/src/shutdown.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- `shutdown` order: `app.close()`, `boss.stop({ graceful: true, timeout: graceMs })`, `cpu.destroy()`, `prisma.$disconnect()`.
- `main.ts` builds every dependency with constructors (`loadConfig(process.env)`, `createPrisma`, `new PgBoss({ connectionString, max: 4 })`, `createJobQueue`, `createCpuPool`, `createFsStorage`), starts the parts `partsForRole` asks for, and calls `shutdown` on SIGTERM and SIGINT.

> Note (p1a): `main.ts` builds only what something uses (unused locals fail typecheck); `createJobQueue` and `createFsStorage` are wired by the tasks that consume them (10–15).

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): pg-boss workers, ROLE switch and graceful shutdown"
```

---

### Task 7: `CpuPool` (Piscina)

**Files:**

- Create: `apps/api/src/shared/cpu/cpu-pool.ts`, `apps/api/src/shared/cpu/worker.ts`, `apps/api/src/shared/cpu/tasks.ts`
- Test: `apps/api/src/shared/cpu/cpu-pool.test.ts`

**Interfaces:**

- Consumes: `Config.cpuPoolThreads`.
- Produces:

```ts
// tasks.ts: later phases add entries (design.solve, dxf.write, sheet.parse …)
export interface CpuTasks {
  readonly 'selftest.echo': { readonly in: string; readonly out: string };
  readonly 'selftest.spin': { readonly in: { readonly ms: number }; readonly out: null };
}
export const cpuTaskImpls: {
  readonly [K in keyof CpuTasks]: (i: CpuTasks[K]['in']) => CpuTasks[K]['out'];
};

// cpu-pool.ts
export interface CpuPool {
  run<K extends keyof CpuTasks>(
    task: K,
    input: CpuTasks[K]['in'],
    opts?: { readonly timeoutMs?: number },
  ): Promise<CpuTasks[K]['out']>;
  destroy(): Promise<void>;
}
export class CpuTimeoutError extends DomainError {} // code 'CPU_TIMEOUT', status 422
export function createCpuPool(opts: {
  readonly maxThreads: number;
  readonly idleTimeoutMs?: number;
  readonly execArgv?: readonly string[];
}): CpuPool;
```

- [ ] **Step 1: Write the failing test**

```ts
const pool = createCpuPool({ maxThreads: 2, execArgv: ['--import', 'tsx'] });
afterAll(() => pool.destroy());
it('runs a task on a worker thread', async () => {
  expect(await pool.run('selftest.echo', 'hi')).toBe('hi');
});
it('kills a runaway task at the timeout and keeps serving', async () => {
  await expect(pool.run('selftest.spin', { ms: 5_000 }, { timeoutMs: 100 })).rejects.toBeInstanceOf(
    CpuTimeoutError,
  );
  expect(await pool.run('selftest.echo', 'after')).toBe('after');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/src/shared/cpu/cpu-pool.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- Add `piscina`, and `tsx` (dev, so tests can load the `.ts` worker).
- `run` passes an `AbortSignal.timeout(timeoutMs ?? 5_000)` as Piscina's `signal` and maps the resulting `AbortError` to `CpuTimeoutError`.
- `selftest.spin` is a busy loop on `Date.now()`, so it is truly CPU-bound.
- Production loads the compiled `dist/shared/cpu/worker.js` with no `execArgv`.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): Piscina CpuPool with per-task timeout"
```

---

### Task 8: Gapless numbering `next(tx, kind)`

**Files:**

- Create: `apps/api/src/modules/account/numbering.ts`
- Test: `apps/api/src/modules/account/numbering.test.ts`

**Interfaces:**

- Consumes: `Tx`, the `numbering_sequences` table.
- Produces: `export type NumberKind = 'JOB' | 'QUOTE' | 'PO' | 'INVOICE';` and `export function next(tx: Tx, kind: NumberKind): Promise<string>;`, which returns `prefix + zero-padded number`, e.g. `Q-000001`. The seed prefixes are `J-`, `Q-`, `PO-` and `INV-`.

- [ ] **Step 1: Write the failing test**

```ts
it('50 concurrent calls give 50 distinct, contiguous numbers', async () => {
  const got = await Promise.all(
    Array.from({ length: 50 }, () => db.prisma.$transaction((tx) => next(tx, 'QUOTE'))),
  );
  expect(new Set(got).size).toBe(50);
  expect([...got].sort()).toEqual(
    Array.from({ length: 50 }, (_, i) => `Q-${String(i + 1).padStart(6, '0')}`),
  );
});
it('a number taken in a rolled-back transaction is reused', async () => {
  await expect(
    db.prisma.$transaction(async (tx) => {
      await next(tx, 'INVOICE');
      throw new Error('rollback');
    }),
  ).rejects.toThrow();
  expect(await db.prisma.$transaction((tx) => next(tx, 'INVOICE'))).toBe('INV-000001');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/src/modules/account/numbering.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

Use one statement, `UPDATE numbering_sequences SET next = next + 1 WHERE kind = $1 RETURNING prefix, next - 1 AS n`, inside `tx`. The row lock gives the ordering, and a rollback undoes the increment.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(account): gapless numbering inside the caller's transaction"
```

---

### Task 9: `ObjectStorage` (fs adapter and signed URLs)

**Files:**

- Create: `apps/api/src/shared/storage/object-storage.ts`
- Test: `apps/api/src/shared/storage/object-storage.test.ts`

**Interfaces:**

- Consumes: `Config.storageRoot`, `Config.encryptionKey` (HMAC key derivation).
- Produces:

```ts
export interface ObjectStorage {
  put(bytes: Uint8Array, mime: string): Promise<{ readonly key: string; readonly bytes: number }>; // key = sha256 hex
  get(key: string): Promise<NodeJS.ReadableStream>; // NotFoundError if absent
  head(key: string): Promise<{ readonly bytes: number; readonly mime: string } | null>;
  delete(key: string): Promise<void>;
  signedUrl(key: string, ttlSeconds: number, now?: Date): string; // /api/files/<key>?exp=<unix>&sig=<hex>
  verify(key: string, exp: number, sig: string, now?: Date): boolean;
}
// shortcut: fs only, add an s3 adapter if files outgrow the droplet disk (160 GB)
export function createFsStorage(root: string, hmacKey: Buffer): ObjectStorage;
```

- [ ] **Step 1: Write the failing test**

```ts
it('stores content-addressed and sharded', async () => {
  const { key } = await s.put(new TextEncoder().encode('abc'), 'text/plain');
  expect(key).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  expect(existsSync(join(root, 'ba', '78', key))).toBe(true);
});
it('a signed URL verifies until it expires, and not after tampering', () => {
  const now = new Date('2026-12-23T00:00:00Z');
  const url = new URL(s.signedUrl('k', 60, now), 'http://x');
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') ?? '';
  expect(s.verify('k', exp, sig, now)).toBe(true);
  expect(s.verify('k', exp, sig, new Date(now.getTime() + 61_000))).toBe(false);
  expect(s.verify('other', exp, sig, now)).toBe(false);
});
it('rejects a key with path traversal', async () => {
  await expect(s.get('../../etc/passwd')).rejects.toBeInstanceOf(NotFoundError);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/api/src/shared/storage/object-storage.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- Write to a temp file in the same directory, then `rename` it into place (atomic).
- Keys must match `/^[0-9a-f]{64}$/`, otherwise `NotFoundError`.
- The MIME type goes in a `<key>.meta` JSON file.
- HMAC-SHA256 over `key + '.' + exp`, compared with `timingSafeEqual`.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): fs ObjectStorage with HMAC-signed URLs (ADR-010)"
```

---

### Task 10: Sessions, auth hook and the route table

**Files:**

- Create: `apps/api/src/modules/account/sessions.ts`, `apps/api/src/shared/http/auth-hook.ts`, `apps/api/src/shared/http/client-ip.ts`
- Modify: `apps/api/src/app.ts` (`AppDeps.prisma`, `AppDeps.clock`), `apps/api/src/shared/jobs/queues.ts` (`'account.sweep-sessions'`)
- Test: `apps/api/src/modules/account/sessions.test.ts`, `apps/api/src/shared/http/route-table.test.ts`, `apps/api/src/shared/http/client-ip.test.ts`

**Interfaces:**

- Consumes: `Tx`, `UnauthorizedError`, `ConflictError`.
- Produces:

```ts
// sessions.ts
export interface Session {
  readonly userId: string;
  readonly expiresAt: Date;
}
export interface SessionStore {
  create(
    tx: Tx,
    userId: string,
    meta: { ip: string; userAgent: string },
  ): Promise<{ token: string; csrf: string }>; // 32 random bytes each, base64url
  read(token: string, now: Date): Promise<Session | null>; // looks up sha256(token); null if expired
  destroy(token: string): Promise<void>;
  sweep(now: Date): Promise<number>; // deletes expired rows, returns the count
}
export function createSessionStore(prisma: PrismaClient): SessionStore;

// client-ip.ts
export const RFC6598_CIDR: string; // the RFC 6598 shared address space /10, used by tailnets
export const DEFAULT_PLAIN_HTTP_CLIENTS: readonly string[]; // the three RFC 1918 blocks, RFC6598_CIDR, 127.0.0.0/8, ::1/128
export function isPrivateClient(ip: string, plainHttpClients: readonly string[]): boolean;
export function clientIp(
  remoteAddr: string,
  forwardedFor: string | undefined,
  trustedProxies: readonly string[],
): string; // last untrusted hop of X-Forwarded-For, only when the peer is trusted
export function requestIsHttps(
  remoteAddr: string,
  forwardedProto: string | undefined,
  trustedProxies: readonly string[],
): boolean;

// auth-hook.ts
export const PUBLIC_ROUTES: ReadonlySet<string>; // 'GET /healthz', 'GET /readyz', 'GET /internal/tls-allowed', 'GET /api/setup/status', 'POST /api/setup', 'POST /api/auth/login', 'GET /api/files/:key'
export function registerAuth(
  app: FastifyInstance,
  deps: { sessions: SessionStore; isConfigured: () => Promise<boolean>; clock: () => Date },
): void;
// sets request.session; 401 UNAUTHORIZED without a valid session; 409 SETUP_REQUIRED while unconfigured; 403 CSRF_MISMATCH on non-GET without a matching x-csrf-token
```

- [ ] **Step 1: Write the failing tests**

```ts
// route-table.test.ts: walks app.printRoutes / onRoute hook output
it('every route outside PUBLIC_ROUTES returns 401 without a session', async () => {
  for (const r of routes.filter((r) => !PUBLIC_ROUTES.has(`${r.method} ${r.url}`))) {
    const res = await app.inject({ method: r.method, url: r.url.replace(/:(\w+)/g, 'x') });
    expect([r.url, res.statusCode]).toEqual([r.url, 401]);
  }
});
it('PUBLIC_ROUTES lists only routes that exist', () => {
  for (const p of PUBLIC_ROUTES) expect(routes.map((r) => `${r.method} ${r.url}`)).toContain(p);
});

// sessions.test.ts (Testcontainers)
it('stores only the sha256 of the token', async () => {
  const { token } = await db.prisma.$transaction((tx) => store.create(tx, userId, meta));
  const row = await db.prisma.session.findFirstOrThrow();
  expect(row.idHash).toBe(createHash('sha256').update(token).digest('hex'));
});
it('survives a new store instance (app restart)', async () => {
  const { token } = await db.prisma.$transaction((tx) => store.create(tx, userId, meta));
  expect(await createSessionStore(db.prisma).read(token, now)).not.toBeNull();
});
it('an expired session reads as null and is swept', async () => {
  const later = new Date(now.getTime() + 31 * 86_400_000);
  expect(await store.read(token, later)).toBeNull();
  expect(await store.sweep(later)).toBe(1);
});

// client-ip.test.ts
it.each([
  ['10.1.2.3', true],
  ['172.16.5.4', true],
  [firstHostOf(RFC6598_CIDR), true],
  ['::1', true],
  ['8.8.8.8', false],
  [firstHostAfter(RFC6598_CIDR), false],
])('isPrivateClient(%s) = %s', (ip, ok) =>
  expect(isPrivateClient(ip, DEFAULT_PLAIN_HTTP_CLIENTS)).toBe(ok),
);
const LO = ['127.0.0.1/32', '::1/128'];
// firstHostOf / firstHostAfter are test helpers computing addresses from a CIDR with node:net
it('ignores X-Forwarded-Proto from an untrusted peer', () => {
  expect(requestIsHttps('203.0.113.9', 'https', LO)).toBe(false);
  expect(requestIsHttps('127.0.0.1', 'https', LO)).toBe(true);
});
it('takes the client IP from X-Forwarded-For only behind a trusted proxy', () => {
  expect(clientIp('127.0.0.1', '8.8.8.8', LO)).toBe('8.8.8.8');
  expect(clientIp('203.0.113.9', '10.1.2.3', LO)).toBe('203.0.113.9');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/account/sessions.test.ts apps/api/src/shared/http/`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- Use `node:net` `BlockList` for the CIDR checks.
- Register the hourly pg-boss cron `account.sweep-sessions` (it also deletes expired `idempotency_keys`).
- `read` updates `last_seen_at` and extends `expires_at` to now + 30 days only when `last_seen_at` is more than 60 s old.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

> Note (p1b): Codes follow the web client and contract v1.3: `401 UNAUTHENTICATED` (not `UNAUTHORIZED`) and `403 CSRF_FAILED` (not `CSRF_MISMATCH`). The CSRF token is `sha256("og_csrf:" + token)`, so it is tied to the session and nothing extra is stored. `create` also takes `now`, from the injected clock. `DEFAULT_PLAIN_HTTP_CLIENTS` moved from `config.ts` to `client-ip.ts`. `buildApp` is now sync and its routes load on `ready()`, so the route-table test can add an `onRoute` hook first. `createServer(log)` is the core without auth, used by the error-path tests. `PUBLIC_ROUTES` gains its entries as Tasks 11–15 add the routes. The hourly sweep also deletes stale `login_attempts`.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(account): Postgres sessions, auth hook with public allowlist, trusted-proxy HTTPS detection"
```

---

### Task 11: Setup wizard API and `setup-token` CLI

**Files:**

- Create: `packages/contracts/src/auth-setup.ts`, `apps/api/src/modules/account/setup.routes.ts`, `apps/api/src/modules/account/setup.service.ts`, `apps/api/src/cli.ts`
- Test: `apps/api/src/modules/account/setup.test.ts`, `packages/contracts/src/auth-setup.test.ts`

**Interfaces:**

- Consumes: `SessionStore`, `ForbiddenError`, `ConflictError`, `normaliseDomain` (Task 14 defines it; for this task import it from `domain-name.ts` and create that file here with the Task 14 signature and tests).
- Produces:

```ts
// contracts
export const SetupRequest: z.ZodObject<…>; // per contract v1.1, but currency: z.literal('CAD').default('CAD')
export type SetupRequest = z.infer<typeof SetupRequest>;
// setup.service.ts
export interface SetupService {
  status(): Promise<{ configured: boolean }>;
  ensureSetupToken(): Promise<string | null>; // creates and logs a token while unconfigured; null when configured
  complete(req: SetupRequest, meta: { ip: string; userAgent: string }): Promise<{ email: string; token: string; csrf: string }>;
}
```

- [ ] **Step 1: Write the failing tests**

```ts
it('unconfigured: status false, and an authenticated route returns 409 SETUP_REQUIRED', async () => {
  expect((await app.inject('/api/setup/status')).json()).toEqual({ configured: false });
  const r = await app.inject('/api/auth/me');
  expect([r.statusCode, r.json().code]).toEqual([409, 'SETUP_REQUIRED']);
});
it('a wrong setup token → 403 INVALID_SETUP_TOKEN', async () => {
  const r = await postSetup({ ...valid, setupToken: 'nope' });
  expect([r.statusCode, r.json().code]).toEqual([403, 'INVALID_SETUP_TOKEN']);
});
it('a valid setup → 201, both cookies, and the owner row', async () => {
  const r = await postSetup(valid);
  expect(r.statusCode).toBe(201);
  expect(r.cookies.map((c) => c.name).sort()).toEqual(['og_csrf', 'og_session']);
  expect(r.cookies.find((c) => c.name === 'og_session')?.httpOnly).toBe(true);
});
it('two concurrent setups → exactly one 201, the other 409 ALREADY_CONFIGURED', async () => {
  const [a, b] = await Promise.all([postSetup(valid), postSetup(valid)]);
  expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
});
it('a password shorter than 12 characters → 400 with the field path owner.password', async () => {
  const r = await postSetup({ ...valid, owner: { ...valid.owner, password: 'short' } });
  expect(r.json().errors[0].path).toBe('owner.password');
});
it('currency USD is rejected', () => {
  expect(SetupRequest.safeParse({ ...valid, currency: 'USD' }).success).toBe(false);
});
it('a cross-origin POST /api/setup is rejected', async () => {
  const r = await postSetup(valid, { origin: 'https://evil.example' });
  expect(r.statusCode).toBe(403);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/account/setup.test.ts packages/contracts/src/auth-setup.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- `complete` runs in one transaction: lock `instance_settings` `FOR UPDATE`, throw `ConflictError('ALREADY_CONFIGURED')` if `setup_completed_at` is set, verify the token against `setup_token_hash` (sha256, `timingSafeEqual`), insert the user (argon2id via `@node-rs/argon2`), the company profile and the domain, set `setup_completed_at`, create the session.
- `openglazier setup-token` (in `cli.ts`) prints a fresh token and stores its hash; it prints "already configured" and exits 1 when configured.
- `package.json` `bin`: `{ "openglazier": "dist/cli.js" }`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

> Note (p1b): `packages/contracts/src/auth-setup.ts` already existed (the web-shell merge) and is used as is. Migration `0002_setup_token_expiry` adds `setup_token_expires_at`: a token is valid for 24 h, each boot or CLI call issues a new one, and setup clears it. The HTTPS rule covers `POST /api/setup` too, and a bad `Origin` is `403 ORIGIN_MISMATCH`. The `SETUP_REQUIRED` check moved into Task 12's commit, once `/api/auth/me` exists. argon2id uses the OWASP minimum (19 MiB, t=2, p=1).

- [ ] **Step 5: Commit**

```bash
git add apps/api packages/contracts && git commit -m "feat(account): first-run setup wizard API and setup-token CLI"
```

---

### Task 12: Login, logout, me, lockout and the plain-HTTP rule

**Files:**

- Create: `apps/api/src/modules/account/auth.routes.ts`, `apps/api/src/modules/account/auth.service.ts`
- Modify: `packages/contracts/src/auth-setup.ts` (`LoginRequest`, `MeResponse`)
- Test: `apps/api/src/modules/account/auth.test.ts`

**Interfaces:**

- Consumes: `SessionStore`, `requestIsHttps`, `isPrivateClient`.
- Produces: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` per contract v1.1, plus:

```ts
export interface LoginThrottle {
  check(
    keys: readonly string[],
    now: Date,
  ): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>;
  fail(keys: readonly string[], now: Date): Promise<void>;
  reset(keys: readonly string[]): Promise<void>;
}
```

- [ ] **Step 1: Write the failing tests**

```ts
it('right password → 200 {email} and cookies; /me → 200 {email, totpEnabled:false}', async () => {
  const r = await login('owner@x.ca', PW);
  expect(r.statusCode).toBe(200);
  const me = await app.inject({ url: '/api/auth/me', cookies: cookiesOf(r) });
  expect(me.json()).toEqual({ email: 'owner@x.ca', totpEnabled: false });
});
it('wrong password → 401 INVALID_CREDENTIALS; the 6th try in 15 min → 429 with Retry-After', async () => {
  for (let i = 0; i < 5; i++)
    expect((await login('owner@x.ca', 'wrong-password!')).statusCode).toBe(401);
  const r = await login('owner@x.ca', PW);
  expect(r.statusCode).toBe(429);
  expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
});
it('plain HTTP from a public IP → 403 HTTPS_REQUIRED, even with a spoofed X-Forwarded-Proto', async () => {
  const r = await login('owner@x.ca', PW, {
    remoteAddress: '203.0.113.9',
    headers: { 'x-forwarded-proto': 'https' },
  });
  expect([r.statusCode, r.json().code]).toEqual([403, 'HTTPS_REQUIRED']);
  const viaProxy = await login('owner@x.ca', PW, {
    remoteAddress: '127.0.0.1',
    headers: { 'x-forwarded-for': '8.8.8.8' },
  });
  expect(viaProxy.statusCode).toBe(403);
});
it('plain HTTP from the tailnet → 200 and a cookie without Secure', async () => {
  const r = await login('owner@x.ca', PW, { remoteAddress: firstHostOf(RFC6598_CIDR) });
  expect(r.cookies.find((c) => c.name === 'og_session')?.secure).toBeFalsy();
});
it('HTTPS via Caddy → the cookie is Secure', async () => {
  const r = await login('owner@x.ca', PW, {
    remoteAddress: '127.0.0.1',
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '8.8.8.8' },
  });
  expect(r.cookies.find((c) => c.name === 'og_session')?.secure).toBe(true);
});
it('logout → 204; the old cookie then gets 401 on /me', async () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/account/auth.test.ts`
Expected: FAIL, routes not found (404).

- [ ] **Step 3: Implement**

- Throttle keys are `ip:<addr>` and `email:<lowercased>`, stored in `login_attempts` with a 15-minute window and a limit of 5.
- Compare against a dummy argon2 hash when the email is unknown, so timing does not reveal whether the account exists.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

> Note (p1b): `LoginThrottle` is `hit(keys, now)` plus `reset(keys)`, not `check` and `fail`. `hit` counts the attempt with one atomic upsert per key and then decides, so parallel guesses cannot all pass a read-then-write check. Because of that, every attempt counts, `TOTP_REQUIRED` included. A login also rotates the session: the cookie sent with it is destroyed.

- [ ] **Step 5: Commit**

```bash
git add apps/api packages/contracts && git commit -m "feat(account): owner login/logout/me with lockout and the plain-HTTP rule"
```

---

### Task 13: TOTP, password change and `reset-password`

**Files:**

- Modify: `apps/api/src/modules/account/auth.routes.ts`, `auth.service.ts`, `apps/api/src/cli.ts`
- Test: `apps/api/src/modules/account/totp.test.ts`

**Interfaces:**

- Consumes: `encryptionKey` (AES-256-GCM for `totp_secret_enc`).
- Produces: `POST /api/auth/password`, `/totp/enroll`, `/totp/confirm`, `/totp/disable` per contract; `openglazier reset-password <email>` (reads the new password from stdin); `export function seal(key: Buffer, plain: string): string; export function open(key: Buffer, sealed: string): string;` in `apps/api/src/shared/crypto.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
it('enroll → confirm → login without totp → 401 TOTP_REQUIRED; with a code → 200', async () => {
  /* uses otpauth TOTP with the returned secret and a fixed clock */
});
it('the same TOTP code used twice → the second login is 401 INVALID_CREDENTIALS', async () => {
  /* same 30 s step, totp_last_step blocks the replay */
});
it('seal/open round-trips, and a flipped byte throws', () => {
  const s = seal(key, 'JBSWY3DPEHPK3PXP');
  expect(open(key, s)).toBe('JBSWY3DPEHPK3PXP');
  expect(() => open(key, flipLastChar(s))).toThrow();
});
it('password change with a wrong current password → 401; with the right one → 204 and other sessions revoked', async () => {
  /* … */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/account/totp.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`otpauth` with SHA1, 6 digits, a 30 s period and a window of ±1 step. Store the accepted step in `users.totp_last_step` and reject any step ≤ the stored one.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

> Note (p1b): `seal` returns bytes (`Uint8Array`) for the BYTEA column, not a string. In Settings, a wrong current password, wrong TOTP code or wrong disable password is `400 VALIDATION_FAILED` with a field path, not `401` (web client, contract v1.3). A password change answers with new cookies. `reset-password` also clears `login_attempts`. Enroll while TOTP is on, or confirm without an enroll, is `409 CONFLICT`. The confirm code claims its step too, so it cannot be replayed to log in.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(account): TOTP with replay guard, password change, reset-password CLI"
```

---

### Task 14: Settings, domain and the TLS ask endpoint

**Files:**

- Create: `apps/api/src/modules/account/settings.routes.ts`, `settings.service.ts`, `domain-name.ts`
- Modify: `apps/api/src/health.routes.ts` (`/internal/tls-allowed`)
- Test: `apps/api/src/modules/account/settings.test.ts`, `domain-name.test.ts`

**Interfaces:**

- Consumes: `ObjectStorage.put`, `audit()` (Task 15; call it with a no-op until then, or do Task 15 first).
- Produces: the contract's Settings routes, and:

```ts
export function normaliseDomain(input: string): string | null; // lowercase, strip scheme/port/path/trailing dot; null if not a hostname
export interface DnsLookup {
  resolve(host: string): Promise<readonly string[]>;
}
```

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['Shop.Example.com.', 'shop.example.com'],
  ['https://shop.example.com:443/x', 'shop.example.com'],
  ['not a host', null],
  ['localhost', null],
])('normaliseDomain(%s) = %s', (i, o) => expect(normaliseDomain(i)).toBe(o));
it('tls-allowed: 200 for the saved domain in any case, 403 for www. and others', async () => {
  await putDomain('shop.example.com');
  expect((await app.inject('/internal/tls-allowed?domain=SHOP.example.com.')).statusCode).toBe(200);
  expect((await app.inject('/internal/tls-allowed?domain=www.shop.example.com')).statusCode).toBe(
    403,
  );
});
it('PUT /api/settings/domain sets publicBaseUrl to https://<domain>', async () => {
  expect((await putDomain('shop.example.com')).json()).toEqual({
    domain: 'shop.example.com',
    publicBaseUrl: 'https://shop.example.com',
  });
});
it('a logo that is SVG → 415; a 3 MB PNG → 413', async () => {
  /* … */
});
it('PUT company name is audited', async () => {
  /* audit_log has one row with action 'settings.company.update' */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/modules/account/settings.test.ts apps/api/src/modules/account/domain-name.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `/internal/tls-allowed` is registered on the app, but Caddy never proxies it: only `/api/*` is proxied.
- `POST /api/settings/domain/check` uses `DnsLookup` (a `node:dns/promises` adapter; a fake in tests). It compares the result with the server's public addresses (`SERVER_PUBLIC_IPS` env, comma-separated).
- Detect the logo MIME type by magic bytes: PNG `89 50 4E 47`, JPEG `FF D8 FF`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

> Note (p1b): A logo that is not PNG/JPEG by its magic bytes is `400` at path `file` (not `415`). Over 2 MB is `413 REQUEST_REJECTED`, from `@fastify/multipart` limits. `logoUrl` is a signed `/api/files/:key` link (7 days), served by a new public `GET /api/files/:key`. The storage HMAC key is `HKDF(APP_ENCRYPTION_KEY, "openglazier:storage-url")`. The domain routes normalise what is typed instead of using the contract's strict `DomainSchema`. `DnsLookup` and its `node:dns` adapter live in `domain-name.ts`. `SERVER_PUBLIC_IPS` is in `Config.serverPublicIps`. The audit test is in Task 15's commit.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(account): company/instance settings, domain normalisation, TLS ask endpoint"
```

---

### Task 15: Audit helper and `/readyz`

**Files:**

- Create: `apps/api/src/shared/audit.ts`
- Modify: `apps/api/src/health.routes.ts`
- Test: `apps/api/src/shared/audit.test.ts`, `apps/api/src/health.test.ts`

**Interfaces:**

- Produces:

```ts
export type AuditAction =
  | 'settings.company.update'
  | 'settings.domain.update'
  | 'auth.password.change'
  | 'auth.totp.change'; // later phases add quote.send, invoice.issue, payment.record, po.send, pricebook.commit
export function audit(
  tx: Tx,
  e: { action: AuditAction; entity: string; entityId: string; diff?: unknown; ip?: string },
): Promise<void>;
// GET /readyz → 200 { db:'ok', storage:'ok' } or 503 with 'error' values (Phase 5 adds pdf)
```

- [ ] **Step 1: Write the failing tests**

```ts
it('audit rows roll back with their transaction', async () => {
  await expect(
    db.prisma.$transaction(async (tx) => {
      await audit(tx, {
        action: 'settings.company.update',
        entity: 'company_profile',
        entityId: '1',
      });
      throw new Error('x');
    }),
  ).rejects.toThrow();
  expect(await db.prisma.auditLog.count()).toBe(0);
});
it('/readyz → 503 with storage:error when the files root is read-only', async () => {
  const r = await appWith({ storageRoot: readOnlyDir }).inject('/readyz');
  expect([r.statusCode, r.json()]).toEqual([503, { db: 'ok', storage: 'error' }]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run apps/api/src/shared/audit.test.ts apps/api/src/health.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `db` check: `SELECT 1`. `storage` check: write and delete a probe file.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the same command as Step 2. Expected: PASS.

> Note (p1b): `audit()` also takes `actorId`, and `diff` is a JSON object. It is called for company, logo, domain, password (CLI included, with `actorId: null`) and TOTP changes. `/readyz` returns `{ db, storage, pdf }` per contract v1.2+, with `pdf: 'ok'` (a `shortcut:` until Phase 5). `apps/api/src/contract.test.ts` runs the contract's zod schemas against every route.

- [ ] **Step 5: Commit**

```bash
git add apps/api && git commit -m "feat(api): money/document audit helper and /readyz"
```

---

### Task 16: Web shell

**Files:**

- Create: `apps/web/index.html`, `apps/web/vite.config.ts`, `apps/web/src/main.tsx`, `apps/web/src/router.tsx`, `apps/web/src/api/client.ts`, `apps/web/src/routes/{setup,login,dashboard}.tsx`, `apps/web/src/ErrorBoundary.tsx`
- Test: `apps/web/src/api/client.test.ts`

**Interfaces:**

- Consumes: `@openglazier/contracts` auth-setup schemas, the problem+json shape.
- Produces:

```ts
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Readonly<Record<string, string>>;
}
export function api<T>(
  path: string,
  init?: { method?: string; body?: unknown; schema?: z.ZodType<T> },
): Promise<T>;
// adds x-csrf-token from the og_csrf cookie on non-GET; throws ApiError on problem+json
```

- [ ] **Step 1: Write the failing test**

```ts
it('maps problem+json errors[] to fieldErrors by path', async () => {
  fetchMock.mockResolvedValue(
    problem(400, 'VALIDATION', [
      { path: 'owner.password', message: 'Too short', code: 'too_small' },
    ]),
  );
  await expect(api('/api/setup', { method: 'POST', body: {} })).rejects.toMatchObject({
    status: 400,
    fieldErrors: { 'owner.password': 'Too short' },
  });
});
it('sends x-csrf-token on POST and not on GET', async () => {
  /* document.cookie = 'og_csrf=abc' … */
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run apps/web/src/api/client.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- Routes: `/setup` while `GET /api/setup/status` says unconfigured; `/login` on 401; `/` is a dashboard placeholder.
- Mantine forms bind `fieldErrors`. Wrap every route in an error boundary.
- The vitest project for `apps/web` uses `environment: 'jsdom'`.

- [ ] **Step 4: Run the test to verify it passes**

Run: the same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web && git commit -m "feat(web): SPA shell with setup, login, dashboard placeholder and problem+json client"
```

---

### Task 17: Dev stack and the Phase 1 e2e

**Files:**

- Create: `e2e/phase1.spec.ts`, `playwright.config.ts`, `infra/scripts/smoke.sh`
- Modify: `apps/web/vite.config.ts` (proxy), `apps/api/package.json` (`dev` script)
- Test: `e2e/phase1.spec.ts`

**Interfaces:**

- Consumes: everything above.
- Produces:
  - `infra/compose/docker-compose.yml` already holds only the dev `postgres` (on `127.0.0.1:${POSTGRES_PORT:-5432}`); no change. The production image is Phase 13 (ADR-012).
  - `pnpm --filter @openglazier/api dev` runs `prisma migrate deploy && tsx watch src/main.ts`.
  - `pnpm --filter @openglazier/web preview` serves the SPA on `0.0.0.0:8640` and proxies `/api`, `/healthz` and `/readyz` to `127.0.0.1:3000`, with `xfwd: true`.
  - `smoke.sh <base-url>` checks `/readyz` and `/`.

- [ ] **Step 1: Write the failing e2e**

```ts
test('setup → logout → login over the tailnet URL → me 200', async ({ page }) => {
  const token = await readSetupToken(); // from the app's log file, or `pnpm --filter @openglazier/api exec openglazier setup-token`
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  /* fill the wizard, submit, land on the dashboard placeholder, log out, log in */
  expect((await page.request.get('/api/auth/me')).status()).toBe(200);
});
test('SPA deep link falls back to index.html', async ({ request }) => {
  expect((await request.get('/some/deep/link')).status()).toBe(200);
});
```

`baseURL` is `E2E_BASE_URL`, the dev box's LAN/tailnet URL (default `http://127.0.0.1:8640`).

- [ ] **Step 2: Run it to verify it fails**

Run: `docker compose -p og-phase1 -f infra/compose/docker-compose.yml --env-file infra/compose/.env up -d postgres && pnpm exec playwright test e2e/phase1.spec.ts`
Expected: FAIL (nothing listening on :8640).

- [ ] **Step 3: Implement**

Add the `dev` and `preview` scripts, the Vite proxy (`server.proxy` and `preview.proxy`) and `smoke.sh`.

- [ ] **Step 4: Run it to verify it passes**

Start `pnpm --filter @openglazier/api dev` and `pnpm --filter @openglazier/web build && pnpm --filter @openglazier/web preview` in the background. Then run the Step 2 command and `infra/scripts/smoke.sh http://127.0.0.1:8640`.
Expected: Playwright `2 passed`, and smoke exits 0.

- [ ] **Step 5: Clean up and commit**

```bash
docker compose -p og-phase1 -f infra/compose/docker-compose.yml down -v   # and stop the dev/preview processes
git add infra/scripts apps/api/package.json apps/web/vite.config.ts e2e playwright.config.ts && git commit -m "feat(dev): Vite proxy, dev scripts, smoke script, Phase 1 e2e"
```

> Note (p1c): Built differently from the steps above. `pnpm dev` (`infra/scripts/dev.sh`) starts the compose Postgres under `-p og-dev-<folder>`, runs migrations, the api under `tsx watch` and Vite on `:8640` with the existing proxy, and prints a setup token from the CLI; `pnpm dev:down` removes it all. The e2e is `apps/web/e2e-real/phase1.spec.ts` (Playwright is a web dependency), run by `pnpm e2e:real` (`infra/scripts/e2e-real.sh` + `infra/compose/e2e-real.yml`): a tmpfs Postgres, the built api, and `caddy:2.10-alpine` with `infra/caddy/Caddyfile` sharing the api's network namespace as in the all-in-one image, then Playwright on the same docker network. It covers setup with the CLI token, logout/login, TOTP on (codes computed from the enroll secret), TOTP login, company save, PNG logo, SVG refused, the 6th-attempt lockout with `Retry-After`, Caddy's security headers, the SPA fallback, and that `/internal/tls-allowed` and the app port are unreachable through or around Caddy. It runs as its own CI job. `smoke.sh` was dropped: the e2e checks the same things. The MSW mock follows contract v1.3. The service is not named `app`: that is an HSTS-preloaded TLD, so Chromium forces HTTPS.

---

## Phase exit

Run the gate, plus the build and the e2e:

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w depcheck && pnpm -w build
```

Expected: exit 0. Then check the roadmap's Phase 1 exit criteria one by one and push the branch.
