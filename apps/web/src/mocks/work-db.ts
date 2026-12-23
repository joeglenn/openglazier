import {
  jobStatus,
  type Acceptance,
  type Contact,
  type CustomStatus,
  type BlockedTime,
  type CrewMember,
  type Customer,
  type DashboardSettings,
  type DiaryEntry,
  type FieldDevice,
  type FieldSettings,
  type ItemCategory,
  type Job,
  type JobItem,
  type JobProgress,
  type JobStatusView,
  type Lead,
  type Line,
  type PoLine,
  type Presentation,
  type PurchaseOrder,
  type QuoteSnapshot,
  type QuoteStatus,
  type QuotingSettings,
  type Rework,
  type SchedulingSettings,
  type Site,
  type Task,
  type TimeLog,
  type Visit,
  type VisitTask,
  type WorkOrder,
} from '@openglazier/contracts';

/**
 * SYNTHETIC crm/sales/diary state for the MSW mock api, in its own localStorage key like
 * catalog-db.ts. Mock-only: portal tokens are stored raw (the api stores only their sha256).
 */
export type StoredLine = Omit<Line, 'amount' | 'stale'>;
export interface StoredRevision {
  id: string;
  revNo: number;
  sentAt: string | null;
  coverNote: string;
  terms: string;
  presentation: Presentation;
  validDays: number;
  options: { id: string; label: string; lines: StoredLine[] }[];
  snapshot: QuoteSnapshot | null;
}
export interface StoredQuote {
  id: string;
  version: number;
  number: string;
  jobId: string;
  status: QuoteStatus;
  sentAt: string | null;
  viewedAt: string | null;
  expiresAt: string | null;
  lostReason: string | null;
  acceptance: Acceptance | null;
  revisions: StoredRevision[];
  createdAt: string;
  updatedAt: string;
}
/**
 * Mock-only: `cut` is the whole pinned Panel, so the DXF draws what was ordered; `lengthTicks` is a
 * hardware line's cut length, as the api's column.
 */
export type StoredPoLine = Omit<PoLine, 'stale'> & { cut: unknown; lengthTicks: number | null };
export type StoredPo = Omit<
  PurchaseOrder,
  'jobNumber' | 'supplierName' | 'supplierEmail' | 'overdue' | 'lines' | 'total'
> & { lines: StoredPoLine[] };
/** A visit's own columns; the rest of `Visit` is derived from its work order on read. */
export type StoredVisit = Pick<
  Visit,
  | 'id'
  | 'version'
  | 'workOrderId'
  | 'status'
  | 'startsAt'
  | 'endsAt'
  | 'arrivalWindowMinutes'
  | 'crewMemberIds'
  | 'highlight'
  | 'notes'
  | 'confirmedAt'
  | 'changeRequest'
> & {
  /** Phase 8; missing on visits stored before it. */
  doneAt?: string | null;
};
/** Mock-only: the device token is stored raw (the api stores its sha256). */
export type StoredDevice = FieldDevice & { token: string; csrf: string };
export interface WorkDb {
  seq: { job: number; quote: number; wo: number; po: number };
  customers: Customer[];
  contacts: Contact[];
  sites: Site[];
  leads: Lead[];
  jobs: Omit<Job, 'customerName' | 'siteAddress' | 'status'>[];
  items: Omit<JobItem, 'designHash'>[];
  quotes: StoredQuote[];
  tokens: { token: string; quoteId: string; expiresAt: string; revoked: boolean }[];
  diary: Omit<DiaryEntry, 'jobNumber'>[];
  settings: QuotingSettings;
  categories: ItemCategory[];
  customStatuses: CustomStatus[];
  tasks: Omit<Task, 'blocked'>[];
  workOrders: WorkOrder[];
  pos: StoredPo[];
  reworks: Rework[];
  dashboard: DashboardSettings | null;
  crew: CrewMember[];
  blocks: BlockedTime[];
  visits: StoredVisit[];
  scheduling: SchedulingSettings | null;
  visitTokens: { token: string; visitId: string; expiresAt: string; revoked: boolean }[];
  feed: { token: string; createdAt: string } | null;
  visitTasks: VisitTask[];
  timeLogs: Omit<TimeLog, 'who'>[];
  devices: StoredDevice[];
  pairTokens: { token: string; crewMemberId: string; expiresAt: string; used: boolean }[];
  /** Stands in for the httpOnly og_field cookie: the paired device's id. */
  fieldDevice: string | null;
  fieldSettings: FieldSettings | null;
  signOffs: Record<string, { name: string; at: string; signatureUrl: string | null }>;
  /** Namespaced key → the request hash and the stored 2xx answer. */
  idempotency: Record<string, { hash: string; status: number; body: unknown }>;
}

export const MOCK_WORK_KEY = 'og-mock-work';

/** SYNTHETIC quoting defaults, the same values the api seeds. TODO(real-data): the owner's. */
export const SYNTHETIC_QUOTING: QuotingSettings = {
  markupBp: '5000',
  minMarginBp: '2500',
  labourRatePerHour: { cents: '8500' },
  validDays: 30,
  followUpDays: 7,
  overdueForSendingDays: 3,
  priceBookStaleMonths: 12,
  defaultTaxCodes: ['GST'],
};

function freshWork(): WorkDb {
  return {
    seq: { job: 0, quote: 0, wo: 0, po: 0 },
    customers: [],
    contacts: [],
    sites: [],
    leads: [],
    jobs: [],
    items: [],
    quotes: [],
    tokens: [],
    diary: [],
    settings: SYNTHETIC_QUOTING,
    customStatuses: [],
    tasks: [],
    workOrders: [],
    pos: [],
    reworks: [],
    dashboard: null,
    crew: [],
    blocks: [],
    visits: [],
    scheduling: null,
    visitTokens: [],
    feed: null,
    visitTasks: [],
    timeLogs: [],
    devices: [],
    pairTokens: [],
    fieldDevice: null,
    fieldSettings: null,
    signOffs: {},
    idempotency: {},
    categories: [
      {
        id: crypto.randomUUID(),
        version: 0,
        name: 'Framed shower (SYNTHETIC)',
        fields: [
          { key: 'width', label: 'Width', type: 'length' },
          { key: 'height', label: 'Height', type: 'length' },
          { key: 'finish', label: 'Finish', type: 'text' },
        ],
        imageUrl: null,
      },
    ],
  };
}

export function loadWork(): WorkDb {
  const raw = localStorage.getItem(MOCK_WORK_KEY);
  const fresh = freshWork();
  if (raw === null) return fresh;
  const stored = JSON.parse(raw) as Partial<WorkDb>;
  return { ...fresh, ...stored, seq: { ...fresh.seq, ...stored.seq } };
}

export function saveWork(db: WorkDb): void {
  localStorage.setItem(MOCK_WORK_KEY, JSON.stringify(db));
}

const latest = (ts: readonly (string | null)[]) =>
  ts.reduce<string | null>((a, t) => (t !== null && (a === null || t > a) ? t : a), null);
const earliest = (ts: readonly (string | null)[]) =>
  ts.reduce<string | null>((a, t) => (t !== null && (a === null || t < a) ? t : a), null);

/** `v_job_progress` (migration 0007) over the mock state: drafts and cancelled POs never count. */
export function jobProgress(db: WorkDb, job: WorkDb['jobs'][number]): JobProgress {
  const quotes = db.quotes.filter((q) => q.jobId === job.id);
  const wos = (kind: WorkOrder['kind']) =>
    db.workOrders
      .filter((w) => w.jobId === job.id && w.kind === kind && w.status === 'COMPLETED')
      .map((w) => w.completedAt);
  const live = db.pos.filter(
    (p) => p.jobId === job.id && p.status !== 'DRAFT' && p.status !== 'CANCELLED',
  );
  const every = (ok: (p: StoredPo) => boolean, at: (p: StoredPo) => string | null) =>
    live.length > 0 && live.every(ok) ? latest(live.map(at)) : null;
  return {
    createdAt: job.createdAt,
    closedAt: job.closedAt,
    quoteSentAt: earliest(quotes.map((q) => q.sentAt)),
    acceptedAt: latest(
      quotes.filter((q) => q.status === 'ACCEPTED').map((q) => q.acceptance?.acceptedAt ?? null),
    ),
    measuredAt: latest(wos('measure')),
    orderedAt: earliest(live.map((p) => p.sentAt)),
    allAcknowledgedAt: every(
      (p) => p.acknowledgedAt !== null,
      (p) => p.acknowledgedAt,
    ),
    materialsReadyAt: every(
      (p) => p.status === 'RECEIVED',
      (p) => p.receivedAt,
    ),
    installedAt: latest(wos('install')),
    invoicedAt: null,
    paidAt: null,
    invoiceOverdueSince: null,
  };
}

/** The job's `status` and `customStatusId`, derived with the shared `jobStatus`. */
export function jobStatusOf(
  db: WorkDb,
  job: WorkDb['jobs'][number],
): { status: JobStatusView; customStatusId: string | null } {
  const { status, since } = jobStatus(jobProgress(db, job));
  const c = db.customStatuses.find((s) => s.id === job.customStatusId);
  return {
    status: { auto: status, since, custom: c ? { id: c.id, name: c.name, color: c.color } : null },
    customStatusId: c?.id ?? null,
  };
}

/** A task's `blocked`: some task it depends on is still open. */
export const taskView = (db: WorkDb, t: WorkDb['tasks'][number]): Task => ({
  ...t,
  blocked: t.dependsOn.some((d) => db.tasks.find((x) => x.id === d)?.status === 'OPEN'),
});

const KIND_TASK: Readonly<Record<WorkOrder['kind'], string>> = {
  measure: 'Measure',
  install: 'Install',
  service: 'Service call',
};

/** A visit's tasks, seeded on first sight like the api's booking and the 0009 backfill. */
export function visitTasksOf(db: WorkDb, v: StoredVisit): VisitTask[] {
  const have = db.visitTasks.filter((t) => t.visitId === v.id);
  if (have.length > 0) return have;
  const w = db.workOrders.find((x) => x.id === v.workOrderId);
  if (!w) return [];
  const items = db.items.filter(
    (i) => i.jobId === w.jobId && (w.jobItemIds.length === 0 || w.jobItemIds.includes(i.id)),
  );
  const seeded = (
    items.length > 0
      ? items.map((i) => ({ jobItemId: i.id, title: i.description }))
      : [{ jobItemId: null, title: KIND_TASK[w.kind] }]
  ).map((t) => ({
    ...t,
    id: crypto.randomUUID(),
    visitId: v.id,
    outcome: 'pending' as const,
    outcomeNote: '',
    version: 0,
  }));
  db.visitTasks.push(...seeded);
  return seeded;
}

/** Closed logs on the job's visits, each rounded down to a whole minute (procurement v1.3). */
export function labourMinutes(db: WorkDb, jobId: string): number {
  const visits = new Set(
    db.visits
      .filter((v) => db.workOrders.some((w) => w.id === v.workOrderId && w.jobId === jobId))
      .map((v) => v.id),
  );
  return db.timeLogs.reduce(
    (n, l) =>
      visits.has(l.visitId) && l.clockOut !== null
        ? n + Math.floor((Date.parse(l.clockOut) - Date.parse(l.clockIn)) / 60_000)
        : n,
    0,
  );
}
