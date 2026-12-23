import {
  jobStatus,
  type Acceptance,
  type BillingSettings,
  type Integrations,
  type InvoiceKind,
  type InvoiceLine,
  type InvoiceSnapshot,
  type Message,
  type MessageTemplate,
  type Payment,
  type RemindersSettings,
  type Contact,
  type CustomStatus,
  type BlockedTime,
  type CrewMember,
  type Customer,
  type DocumentTotals,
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
/** Phase 9: an invoice or credit note; amounts and status are derived on read like the api's views. */
export interface StoredInvoice {
  id: string;
  version: number;
  jobId: string;
  kind: InvoiceKind;
  number: string | null;
  issuedOn: string | null;
  dueOn: string | null;
  quoteNumber: string | null;
  creditedInvoiceId: string | null;
  presentation: Presentation;
  terms: string;
  notes: string;
  lines: Omit<InvoiceLine, 'amount'>[];
  /** Both frozen at issue. */
  snapshot: InvoiceSnapshot | null;
  totals: DocumentTotals | null;
  issuedAt: string | null;
  /** The instant the local day after `dueOn` begins. */
  overdueAt: string | null;
  createdAt: string;
}
/** Append-only like the api's rows: refunds are kept on their payment. */
export type StoredPayment = Omit<Payment, 'refunded' | 'refundedSurcharge'> & {
  refunds: { amount: string; surcharge: string }[];
  at: string;
};
/** Mock-only: the device token is stored raw (the api stores its sha256). */
export type StoredDevice = FieldDevice & { token: string; csrf: string };
export interface WorkDb {
  seq: { job: number; quote: number; wo: number; po: number; invoice: number; credit: number };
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
  invoices: StoredInvoice[];
  payments: StoredPayment[];
  invoiceTokens: { token: string; invoiceId: string; expiresAt: string; revoked: boolean }[];
  billing: BillingSettings | null;
  messages: (Message & { jobId: string })[];
  /** The owner's overrides only; defaults live in comms-handlers.ts. */
  templates: Omit<MessageTemplate, 'isDefault'>[];
  reminders: RemindersSettings | null;
  /** Mock-only: what the api reads from its env (SMTP, Stripe, Twilio, LLM). */
  integrations: Integrations;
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
    seq: { job: 0, quote: 0, wo: 0, po: 0, invoice: 0, credit: 0 },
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
    invoices: [],
    payments: [],
    invoiceTokens: [],
    billing: null,
    messages: [],
    templates: [],
    reminders: null,
    // The mock pays with a fake Payment Element (mocks/stripe-mock.ts); the real api has no keys yet.
    integrations: { mail: 'log', stripe: 'test', sms: false, llm: false },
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

const cents = (m: { cents: string }) => BigInt(m.cents);
/** `v_invoice_balance` in signed cents: the frozen total, Σ payments − Σ refunds, Σ |issued credit notes|. */
export function invoiceBalance(db: WorkDb, inv: StoredInvoice) {
  const total = inv.snapshot ? cents(inv.snapshot.total) : 0n;
  const paid = db.payments
    .filter((p) => p.invoiceId === inv.id)
    .reduce((n, p) => p.refunds.reduce((r, x) => r - BigInt(x.amount), n + cents(p.amount)), 0n);
  const credited = db.invoices
    .filter((c) => c.creditedInvoiceId === inv.id && c.snapshot !== null)
    .reduce((n, c) => n - (c.snapshot ? cents(c.snapshot.total) : 0n), 0n);
  return { total, paid, credited, balance: total - paid - credited };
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
    ...billingProgress(db, job.id),
  };
}

/** v_job_progress's billing columns (migration 0010). */
function billingProgress(db: WorkDb, jobId: string) {
  const issued = db.invoices
    .filter((i) => i.jobId === jobId && i.kind !== 'credit' && i.issuedAt !== null)
    .map((i) => ({ i, ...invoiceBalance(db, i) }));
  const owing = issued.reduce((n, b) => n + b.balance, 0n);
  const ids = new Set(issued.map((b) => b.i.id));
  return {
    invoicedAt: earliest(issued.map((b) => b.i.issuedAt)),
    paidAt:
      issued.some((b) => b.i.kind === 'final') && owing <= 0n
        ? latest(db.payments.filter((p) => ids.has(p.invoiceId)).map((p) => p.at))
        : null,
    invoiceOverdueSince: earliest(
      issued
        .filter(
          (b) =>
            b.balance > 0n && b.i.overdueAt !== null && Date.parse(b.i.overdueAt) <= Date.now(),
        )
        .map((b) => b.i.overdueAt),
    ),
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
