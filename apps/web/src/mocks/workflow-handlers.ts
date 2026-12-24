import {
  CustomStatusInputSchema,
  DASHBOARD_CARDS,
  DashboardSettingsSchema,
  TaskInputSchema,
  VersionSchema,
  WorkOrderInputSchema,
  type Dashboard,
  type DashboardCardId,
  type DashboardItem,
  type JobAutoStatus,
  type TaskInput,
  type WorkOrder,
} from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler } from 'msw';
import type { z } from 'zod';
import { savedCatalog } from './catalog-db.js';
import { problem } from './catalog-handlers.js';
import { created, noContent, notFound, now, parseBody, stale, withWork } from './crm-handlers.js';
import { poSummary, today } from './procurement-handlers.js';
import { quoteSummary } from './sales-handlers.js';
import { jobProgress, jobStatusOf, taskView, type WorkDb } from './work-db.js';

/**
 * Stateful MSW mock of docs/contracts/sales.md v1.1 (custom statuses, tasks, work orders) and
 * reporting.md v1 (the dashboard). Mock-only: the installation-report PDF answers 503.
 */

const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const illegal = (what: string, status: string, ev: string) =>
  problem(409, 'ILLEGAL_TRANSITION', `A ${status.toLowerCase()} ${what} cannot ${ev}.`);
const StatusWriteSchema = CustomStatusInputSchema.extend(VersionSchema.shape);
const TaskWriteSchema = TaskInputSchema.extend(VersionSchema.shape);
const WorkOrderWriteSchema = WorkOrderInputSchema.extend(VersionSchema.shape);

/** Body (DELETE: `?version=`), parsed like the api: 400 with the first issue's path. */
async function bodyOf<S extends z.ZodType>(request: Request, schema: S) {
  if (request.method !== 'DELETE') return parseBody(request, schema);
  const version = Number(new URL(request.url).searchParams.get('version') ?? 'missing');
  const r = schema.safeParse({ version });
  return r.success
    ? { ok: true as const, data: r.data }
    : { ok: false as const, res: invalid('version', 'A version is needed') };
}

export function diary(db: WorkDb, jobId: string, body: string) {
  db.diary.push({
    id: crypto.randomUUID(),
    jobId,
    kind: 'system',
    body,
    pinned: false,
    tags: [],
    createdAt: now(),
    attachments: [],
  });
}

/** `dependsOn`/`jobItemId` of the same job (400), then no cycle through the new edges (422). */
function checkTask(db: WorkDb, jobId: string, id: string, t: TaskInput): Response | undefined {
  const bad = t.dependsOn.findIndex((d) => !db.tasks.some((x) => x.id === d && x.jobId === jobId));
  if (bad >= 0) return invalid(`dependsOn.${String(bad)}`, 'Not a task of this job');
  if (t.jobItemId !== null && !db.items.some((i) => i.id === t.jobItemId && i.jobId === jobId))
    return invalid('jobItemId', 'Not an item of this job');
  const edges = new Map(db.tasks.map((x) => [x.id, x.dependsOn]));
  edges.set(id, t.dependsOn);
  const seen = new Set<string>();
  function reaches(from: string): boolean {
    if (from === id) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (edges.get(from) ?? []).some(reaches);
  }
  if (t.dependsOn.some(reaches))
    return problem(422, 'TASK_CYCLE', 'Those dependencies would make a loop.');
  return undefined;
}
const byDue = (a: { dueOn: string | null }, b: { dueOn: string | null }) =>
  (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999');

/** Task and work-order writes: body, 404, then the row's own version (409 CONFLICT). */
function rowWrite<
  S extends z.ZodObject<{ version: z.ZodInt }>,
  R extends { id: string; version: number },
>(
  schema: S,
  rows: (db: WorkDb) => R[],
  what: string,
  fn: (db: WorkDb, row: R, body: z.output<S>) => Response | undefined,
  view: (db: WorkDb, row: R) => object,
) {
  return withWork(async ({ db, request, id }) => {
    const b = await bodyOf(request, schema);
    if (!b.ok) return b.res;
    const row = rows(db).find((x) => x.id === id);
    if (!row) return notFound(what);
    if (row.version !== b.data.version) return stale(what.toLowerCase());
    const res = fn(db, row, b.data);
    if (res) return res;
    row.version += 1;
    return request.method === 'DELETE' ? noContent() : HttpResponse.json(view(db, row));
  });
}
const tasks = (db: WorkDb) => db.tasks;
const wos = (db: WorkDb) => db.workOrders;
const woView = (_db: WorkDb, w: WorkOrder) => w;

const WO_NEXT: Record<
  'issue' | 'complete' | 'cancel',
  Partial<Record<WorkOrder['status'], WorkOrder['status']>>
> = {
  issue: { DRAFT: 'ISSUED' },
  complete: { ISSUED: 'COMPLETED' },
  cancel: { DRAFT: 'CANCELLED', ISSUED: 'CANCELLED' },
};
const woMove = (ev: keyof typeof WO_NEXT) =>
  rowWrite(
    VersionSchema,
    wos,
    'Work order',
    (db, w) => {
      const to = WO_NEXT[ev][w.status];
      if (to === undefined) return illegal('work order', w.status, ev);
      w.status = to;
      if (ev === 'issue') w.issuedAt = now();
      if (ev === 'complete') w.completedAt = now();
      diary(db, w.jobId, `Work order ${w.number} ${to.toLowerCase()}`);
      return undefined;
    },
    woView,
  );

function checkItems(db: WorkDb, jobId: string, ids: readonly string[]) {
  const bad = ids.findIndex((i) => !db.items.some((x) => x.id === i && x.jobId === jobId));
  return bad < 0 ? undefined : invalid(`jobItemIds.${String(bad)}`, 'Not an item of this job');
}

const TITLES: Record<DashboardCardId, string> = {
  'quotes-follow-up': 'Quotes to follow up',
  'install-ready': 'Ready to install',
  'awaiting-delivery': 'Awaiting delivery',
  'overdue-pos': 'Overdue purchase orders',
  'ready-to-invoice': 'Ready to invoice',
  'overdue-invoices': 'Overdue invoices',
  'tasks-due': 'Tasks due',
  'low-stock': 'Low stock',
};
const settingsOf = (db: WorkDb) => db.dashboard ?? { order: [...DASHBOARD_CARDS], hidden: [] };

function cardItems(db: WorkDb, id: DashboardCardId): DashboardItem[] {
  const jobsIn = (...statuses: JobAutoStatus[]) =>
    db.jobs
      .filter((j) => j.closedAt === null)
      .flatMap((j) => {
        const { status } = jobStatusOf(db, j);
        if (!statuses.includes(status.auto)) return [];
        const p = jobProgress(db, j);
        const since = id === 'awaiting-delivery' ? p.orderedAt : status.since;
        return [
          {
            kind: 'job' as const,
            id: j.id,
            label: `${j.number} · ${j.title}`,
            sub: db.customers.find((c) => c.id === j.customerId)?.name ?? '',
            since,
            href: `/jobs/${j.id}`,
          },
        ];
      });
  switch (id) {
    case 'quotes-follow-up':
      return db.quotes
        .map((q) => ({ q, s: quoteSummary(db, q) }))
        .filter(({ s }) => s.flags.includes('follow-up-due'))
        .map(({ q, s }) => ({
          kind: 'quote',
          id: q.id,
          label: `${q.number} · ${s.customerName}`,
          sub: s.jobTitle,
          since: q.sentAt,
          href: `/quotes/${q.id}`,
        }));
    case 'low-stock':
      // As the api: at or below a set reorder point, fewest-above-reorder first, then SKU.
      return savedCatalog()
        .hardware.filter((h) => h.reorderPoint !== null && h.onHand <= h.reorderPoint)
        .sort(
          (a, b) =>
            a.onHand - (a.reorderPoint ?? 0) - (b.onHand - (b.reorderPoint ?? 0)) ||
            a.sku.localeCompare(b.sku),
        )
        .map((h) => ({
          kind: 'hardware',
          id: h.id,
          label: `${h.sku} · ${h.name}`,
          sub: `On hand ${String(h.onHand)} · reorder at ${String(h.reorderPoint ?? 0)}`,
          since: null,
          href: '/catalog',
        }));
    case 'install-ready':
      return jobsIn('AWAITING_INSTALL');
    case 'awaiting-delivery':
      return jobsIn('ORDERED', 'AWAITING_DELIVERY');
    case 'ready-to-invoice':
      return jobsIn('AWAITING_INVOICE');
    case 'overdue-invoices':
      return jobsIn('INVOICE_OVERDUE');
    case 'overdue-pos':
      return db.pos
        .map((p) => poSummary(db, p))
        .filter((p) => p.overdue)
        .map((p) => ({
          kind: 'po',
          id: p.id,
          label: `${p.number} · ${p.supplierName}`,
          sub: p.jobNumber ?? 'No job',
          since: p.expectedAt,
          href: `/purchase-orders/${p.id}`,
        }));
    case 'tasks-due':
      return db.tasks
        .filter((t) => t.status === 'OPEN' && t.dueOn !== null && t.dueOn <= today())
        .map((t) => ({
          kind: 'task',
          id: t.id,
          label: t.title,
          sub: db.jobs.find((j) => j.id === t.jobId)?.number ?? '',
          since: t.dueOn,
          href: `/jobs/${t.jobId}`,
        }));
  }
}

function bySupplier(db: WorkDb) {
  const counts = new Map<string, number>();
  for (const p of db.pos.map((x) => poSummary(db, x)).filter((x) => x.overdue))
    counts.set(p.supplierName, (counts.get(p.supplierName) ?? 0) + 1);
  return [...counts].map(([label, count]) => ({ label, count }));
}

function dashboard(db: WorkDb): Dashboard {
  const { order, hidden } = settingsOf(db);
  return {
    cards: order
      .filter((id) => !hidden.includes(id))
      .map((id) => {
        const items = cardItems(db, id).sort((a, b) =>
          (a.since ?? '').localeCompare(b.since ?? ''),
        );
        return {
          id,
          title: TITLES[id],
          count: items.length,
          items: items.slice(0, 20),
          ...(id === 'overdue-pos' ? { groups: bySupplier(db) } : {}),
        };
      }),
  };
}

export const workflowHandlers: HttpHandler[] = [
  http.get(
    '/api/custom-statuses',
    withWork(({ db }) =>
      HttpResponse.json(
        db.customStatuses.toSorted((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)),
      ),
    ),
  ),
  http.post(
    '/api/custom-statuses',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, CustomStatusInputSchema);
      if (!b.ok) return b.res;
      if (db.customStatuses.some((s) => s.name === b.data.name))
        return invalid('name', 'That name is taken');
      const s = { ...b.data, id: crypto.randomUUID(), version: 0 };
      db.customStatuses.push(s);
      return created(s);
    }),
  ),
  http.put(
    '/api/custom-statuses/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, StatusWriteSchema);
      if (!b.ok) return b.res;
      const s = db.customStatuses.find((x) => x.id === id);
      if (!s) return notFound('Custom status');
      if (s.version !== b.data.version) return stale('status');
      if (db.customStatuses.some((x) => x.id !== id && x.name === b.data.name))
        return invalid('name', 'That name is taken');
      Object.assign(s, CustomStatusInputSchema.parse(b.data), { version: s.version + 1 });
      return HttpResponse.json(s);
    }),
  ),
  http.delete(
    '/api/custom-statuses/:id',
    withWork(({ db, id }) => {
      if (!db.customStatuses.some((s) => s.id === id)) return notFound('Custom status');
      db.customStatuses = db.customStatuses.filter((s) => s.id !== id);
      for (const j of db.jobs) if (j.customStatusId === id) j.customStatusId = null;
      return noContent();
    }),
  ),

  http.get(
    '/api/jobs/:id/tasks',
    withWork(({ db, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const rows = db.tasks
        .filter((t) => t.jobId === id)
        .toSorted((a, b) => (a.status === b.status ? byDue(a, b) : a.status === 'OPEN' ? -1 : 1));
      return HttpResponse.json(rows.map((t) => taskView(db, t)));
    }),
  ),
  http.post(
    '/api/jobs/:id/tasks',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, TaskInputSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const taskId = crypto.randomUUID();
      const bad = checkTask(db, id, taskId, b.data);
      if (bad) return bad;
      const t = {
        ...b.data,
        id: taskId,
        version: 0,
        jobId: id,
        status: 'OPEN' as const,
        completedAt: null,
      };
      db.tasks.push(t);
      return created(taskView(db, t));
    }),
  ),
  http.put(
    '/api/tasks/:id',
    rowWrite(
      TaskWriteSchema,
      tasks,
      'Task',
      (db, t, b) => {
        const input = TaskInputSchema.parse(b);
        const bad = checkTask(db, t.jobId, t.id, input);
        if (bad) return bad;
        Object.assign(t, input);
        return undefined;
      },
      taskView,
    ),
  ),
  http.post(
    '/api/tasks/:id/complete',
    rowWrite(
      VersionSchema,
      tasks,
      'Task',
      (db, t) => {
        if (t.status !== 'OPEN') return illegal('task', t.status, 'complete');
        if (taskView(db, t).blocked)
          return problem(409, 'TASK_BLOCKED', 'A task it depends on is still open.');
        t.status = 'DONE';
        t.completedAt = now();
        return undefined;
      },
      taskView,
    ),
  ),
  http.post(
    '/api/tasks/:id/reopen',
    rowWrite(
      VersionSchema,
      tasks,
      'Task',
      (_db, t) => {
        if (t.status !== 'DONE') return illegal('task', t.status, 'reopen');
        t.status = 'OPEN';
        t.completedAt = null;
        return undefined;
      },
      taskView,
    ),
  ),
  http.delete(
    '/api/tasks/:id',
    rowWrite(
      VersionSchema,
      tasks,
      'Task',
      (db, t) => {
        if (db.tasks.some((x) => x.dependsOn.includes(t.id)))
          return problem(409, 'TASK_HAS_DEPENDENTS', 'Another task depends on this one.');
        db.tasks = db.tasks.filter((x) => x !== t);
        return undefined;
      },
      taskView,
    ),
  ),
  http.get(
    '/api/tasks',
    withWork(({ db, request }) => {
      const due = new URL(request.url).searchParams.get('due');
      const d = today();
      const rows = db.tasks
        .filter((t) => t.status === 'OPEN' && t.dueOn !== null)
        .filter((t) => (due === 'overdue' ? (t.dueOn ?? '') < d : t.dueOn === d))
        .toSorted(byDue);
      return HttpResponse.json(rows.map((t) => taskView(db, t)));
    }),
  ),

  http.post(
    '/api/jobs/:id/work-orders',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, WorkOrderInputSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const bad = checkItems(db, id, b.data.jobItemIds);
      if (bad) return bad;
      db.seq.wo += 1;
      const w: WorkOrder = {
        ...b.data,
        id: crypto.randomUUID(),
        version: 0,
        jobId: id,
        number: `WO-${String(db.seq.wo).padStart(6, '0')}`,
        status: 'DRAFT',
        issuedAt: null,
        completedAt: null,
      };
      db.workOrders.push(w);
      return created(w);
    }),
  ),
  http.get(
    '/api/work-orders/:id',
    withWork(({ db, id }) => {
      const w = db.workOrders.find((x) => x.id === id);
      return w ? HttpResponse.json(w) : notFound('Work order');
    }),
  ),
  http.put(
    '/api/work-orders/:id',
    rowWrite(
      WorkOrderWriteSchema,
      wos,
      'Work order',
      (db, w, b) => {
        const input = WorkOrderInputSchema.parse(b);
        if (w.status !== 'DRAFT')
          return problem(409, 'WO_LOCKED', 'Only a draft work order can be edited.');
        const bad = checkItems(db, w.jobId, input.jobItemIds);
        if (bad) return bad;
        Object.assign(w, input);
        return undefined;
      },
      woView,
    ),
  ),
  http.post('/api/work-orders/:id/issue', woMove('issue')),
  http.post('/api/work-orders/:id/complete', woMove('complete')),
  http.post('/api/work-orders/:id/cancel', woMove('cancel')),
  http.get(
    '/api/work-orders/:id/pdf',
    withWork(() =>
      problem(503, 'EXTERNAL_SERVICE_ERROR', 'The mock api renders no PDF; run the real api.'),
    ),
  ),

  http.get(
    '/api/dashboard',
    withWork(({ db }) => HttpResponse.json(dashboard(db))),
  ),
  http.get(
    '/api/settings/dashboard',
    withWork(({ db }) => HttpResponse.json(settingsOf(db))),
  ),
  http.put(
    '/api/settings/dashboard',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, DashboardSettingsSchema);
      if (!b.ok) return b.res;
      db.dashboard = b.data;
      return HttpResponse.json(b.data);
    }),
  ),
];
