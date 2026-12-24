import {
  DASHBOARD_CARDS,
  DashboardSettingsSchema,
  jobStatus,
  type Dashboard,
  type DashboardCardId,
  type DashboardItem,
  type DashboardSettings,
  type JobAutoStatus,
  type JobProgress,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { lowStock, overduePurchaseOrders } from '../procurement/index.js';
import { companyToday } from '../../shared/today.js';
import { dueTasks, jobProgress, type QuoteService } from '../sales/index.js';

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
const MAX_ITEMS = 20;

/** Card id → the job statuses it lists and the milestone its `since` shows. */
const JOB_CARDS = {
  'install-ready': { statuses: ['AWAITING_INSTALL'], since: 'materialsReadyAt' },
  'awaiting-delivery': { statuses: ['ORDERED', 'AWAITING_DELIVERY'], since: 'orderedAt' },
  'ready-to-invoice': { statuses: ['AWAITING_INVOICE'], since: 'installedAt' },
  'overdue-invoices': { statuses: ['INVOICE_OVERDUE'], since: 'invoiceOverdueSince' },
} as const satisfies Partial<
  Record<DashboardCardId, { statuses: readonly JobAutoStatus[]; since: keyof JobProgress }>
>;

const isCard = (id: unknown): id is DashboardCardId => DASHBOARD_CARDS.some((c) => c === id);

/** Oldest first (undated last), ties by label so equal dates keep number order. */
const bySince = (a: DashboardItem, b: DashboardItem) =>
  (a.since ?? '\uffff').localeCompare(b.since ?? '\uffff') || a.label.localeCompare(b.label);

export interface DashboardService {
  get(): Promise<Dashboard>;
  settings(): Promise<DashboardSettings>;
  updateSettings(s: DashboardSettings): Promise<DashboardSettings>;
}

export function createDashboardService({
  prisma,
  quotes,
  clock,
}: {
  prisma: PrismaClient;
  quotes: Pick<QuoteService, 'list'>;
  clock: () => Date;
}): DashboardService {
  async function settings(): Promise<DashboardSettings> {
    const row = await prisma.instanceSettings.findFirst({ select: { dashboard: true } });
    // Our own column; ids a later version retired are dropped rather than failing the page.
    const stored = (row?.dashboard ?? {}) as { order?: unknown[]; hidden?: unknown[] };
    return DashboardSettingsSchema.parse({
      order: (stored.order ?? []).filter(isCard),
      hidden: (stored.hidden ?? []).filter(isCard),
    });
  }

  /** Open jobs as dashboard items, for the cards in JOB_CARDS. */
  async function jobCards() {
    const jobs = await prisma.job.findMany({
      where: { closedAt: null },
      include: { customer: { select: { name: true } } },
    });
    const progress = await jobProgress(
      prisma,
      jobs.map((j) => j.id),
    );
    const open = jobs.flatMap((j) => {
      const p = progress.get(j.id);
      return p === undefined ? [] : [{ j, p, status: jobStatus(p).status }];
    });
    return (id: keyof typeof JOB_CARDS): DashboardItem[] => {
      const c = JOB_CARDS[id];
      const statuses: readonly JobAutoStatus[] = c.statuses;
      return open
        .filter((x) => statuses.includes(x.status))
        .map(({ j, p }) => ({
          kind: 'job',
          id: j.id,
          label: `${j.number} · ${j.title}`,
          sub: j.customer.name,
          since: p[c.since],
          href: `/jobs/${j.id}`,
        }));
    };
  }

  async function followUps(): Promise<DashboardItem[]> {
    const due = await quotes.list({ flag: 'follow-up-due' });
    const sent = await prisma.quote.findMany({
      where: { id: { in: due.map((q) => q.id) } },
      select: { id: true, sentAt: true },
    });
    return due.map((q) => ({
      kind: 'quote',
      id: q.id,
      label: `${q.number} · ${q.customerName}`,
      sub: q.jobTitle,
      since: sent.find((s) => s.id === q.id)?.sentAt?.toISOString() ?? null,
      href: `/quotes/${q.id}`,
    }));
  }

  return {
    settings,

    async updateSettings(s) {
      const { id } = await prisma.instanceSettings.findFirstOrThrow({ select: { id: true } });
      await prisma.instanceSettings.update({ where: { id }, data: { dashboard: s } });
      return s;
    },

    async get() {
      const { order, hidden } = await settings();
      const today = await companyToday(prisma, clock());
      const [jobs, quoteItems, pos, tasks, low] = await Promise.all([
        jobCards(),
        followUps(),
        overduePurchaseOrders(prisma, today),
        dueTasks(prisma, today),
        lowStock(prisma),
      ]);
      const jobNumbers = new Map(
        (
          await prisma.job.findMany({
            where: { id: { in: tasks.map((x) => x.jobId) } },
            select: { id: true, number: true },
          })
        ).map((j) => [j.id, j.number]),
      );
      const items: Record<DashboardCardId, DashboardItem[]> = {
        'quotes-follow-up': quoteItems,
        'install-ready': jobs('install-ready'),
        'awaiting-delivery': jobs('awaiting-delivery'),
        'overdue-pos': pos.map((p) => ({
          kind: 'po',
          id: p.id,
          label: `${p.number} · ${p.supplierName}`,
          sub: p.jobNumber ?? 'No job',
          since: p.expectedAt,
          href: `/purchase-orders/${p.id}`,
        })),
        'ready-to-invoice': jobs('ready-to-invoice'),
        'overdue-invoices': jobs('overdue-invoices'),
        'tasks-due': tasks.map((x) => ({
          kind: 'task',
          id: x.id,
          label: x.title,
          sub: jobNumbers.get(x.jobId) ?? '',
          since: x.dueOn,
          href: `/jobs/${x.jobId}`,
        })),
        'low-stock': low.map((h) => ({
          kind: 'hardware',
          id: h.id,
          label: `${h.sku} · ${h.name}`,
          sub: `On hand ${String(h.onHand)} · reorder at ${String(h.reorderPoint ?? 0)}`,
          since: null,
          href: '/catalog',
        })),
      };
      const groups = new Map<string, number>();
      for (const p of pos) groups.set(p.supplierName, (groups.get(p.supplierName) ?? 0) + 1);
      return {
        cards: order
          .filter((id) => !hidden.includes(id))
          .map((id) => ({
            id,
            title: TITLES[id],
            count: items[id].length,
            // Low stock keeps its worst-first order.
            items: (id === 'low-stock' ? items[id] : items[id].toSorted(bySince)).slice(
              0,
              MAX_ITEMS,
            ),
            ...(id === 'overdue-pos'
              ? { groups: [...groups].map(([label, count]) => ({ label, count })) }
              : {}),
          })),
      };
    },
  };
}
