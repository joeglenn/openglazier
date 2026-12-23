import {
  jobStatus,
  type Job,
  type JobProgress,
  type PurchaseOrder,
  type Quote,
} from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import type { PrismaClient } from '@prisma/client';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { DESIGN_BODY, first, ownerClient, seedCustomer } from '../sales/sales.test-support.js';

export { codeOf, DESIGN_BODY, first } from '../sales/sales.test-support.js';

export const TICKED = {
  drawingsConfirmed: true,
  noApproximateMeasures: true,
  quantitiesChecked: true,
} as const;

/** The shower module's inline door + panel template (2 glass panels and hinges, clamps, a pull). */
export const SHOWER_BODY = {
  moduleId: 'shower',
  name: 'Door + panel',
  input: first(DESIGN_MODULES.shower.templates().filter((x) => x.id === 'door-panel')).input,
} as const;

/**
 * One app on one database per test file, the owner signed in and the SAMPLE catalogue seeded.
 * The test file wires `start`/`stop` into its own hooks (support files may not import vitest).
 */
export function procurementApp() {
  const ctx = {} as {
    db: TestDb;
    t: DbTestApp;
    auth: Auth;
    api: ReturnType<typeof ownerClient>;
    supplier: (name: 'Prairie' | 'Northline') => Promise<string>;
    start: () => Promise<void>;
    stop: () => Promise<void>;
  };
  ctx.start = async () => {
    ctx.db = await startTestDb();
    ctx.t = await buildDbTestApp(ctx.db);
    ctx.auth = await completeSetup(ctx.t);
    ctx.api = ownerClient(ctx.t, ctx.auth);
    await seedSampleCatalog(ctx.db.prisma);
  };
  ctx.supplier = async (name) =>
    (await ctx.db.prisma.supplier.findFirstOrThrow({ where: { name: { contains: name } } })).id;
  ctx.stop = async () => {
    await ctx.t.close();
    await ctx.db.stop();
  };
  return ctx;
}

type Api = ReturnType<typeof ownerClient>;

/** A SYNTHETIC job with one item per design body (or a plain item for `null`). */
export async function seedJob(
  api: Api,
  prisma: PrismaClient,
  bodies: readonly (object | null)[] = [DESIGN_BODY],
) {
  const c = await seedCustomer(prisma);
  const job = await api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
  const items: { id: string; designId: string | null }[] = [];
  for (const body of bodies) {
    const designId =
      body === null ? null : (await api.post<{ id: string }>('/api/designs', body)).id;
    items.push(
      await api.post(`/api/jobs/${job.id}/items`, {
        description: designId === null ? 'Site visit' : 'Glass',
        designId,
      }),
    );
  }
  return { job, items };
}

/** Quotes `itemIds` and records the customer's acceptance of option A. */
export async function acceptQuote(
  api: Api,
  prisma: PrismaClient,
  jobId: string,
  itemIds: readonly string[],
): Promise<Quote> {
  let q = await api.post<Quote>(`/api/jobs/${jobId}/quotes`);
  for (const jobItemId of itemIds) {
    q = await api.post<Quote>(`/api/quote-options/${first(q.revision.options).id}/lines`, {
      version: q.version,
      line: { kind: 'item', jobItemId },
    });
  }
  const { quote } = await api.post<{ quote: Quote }>(`/api/quotes/${q.id}/send`, {
    version: q.version,
  });
  await prisma.acceptance.create({
    data: {
      quoteRevisionId: quote.revision.id,
      optionId: first(quote.revision.options).id,
      name: 'Jo Smith',
      ip: '192.0.2.1',
      userAgent: 'test',
      acceptedAt: new Date(),
    },
  });
  await prisma.quote.update({ where: { id: q.id }, data: { status: 'ACCEPTED' } });
  return quote;
}

/** The job's derived status, read from `v_job_progress` (sales' repo is not ours to import). */
export async function autoStatus(prisma: PrismaClient, jobId: string): Promise<string> {
  const [row] = await prisma.$queryRaw<Record<string, Date | null>[]>`
    SELECT created_at AS "createdAt", closed_at AS "closedAt", quote_sent_at AS "quoteSentAt",
      accepted_at AS "acceptedAt", measured_at AS "measuredAt", ordered_at AS "orderedAt",
      all_acknowledged_at AS "allAcknowledgedAt", materials_ready_at AS "materialsReadyAt",
      installed_at AS "installedAt", invoiced_at AS "invoicedAt", paid_at AS "paidAt",
      invoice_overdue_since AS "invoiceOverdueSince"
    FROM v_job_progress WHERE job_id = ${jobId}::uuid`;
  if (row === undefined) throw new Error(`no progress for job ${jobId}`);
  const p = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.toISOString() ?? null]));
  return jobStatus(p as unknown as JobProgress).status;
}

/** A job with `bodies`, its PO to Prairie ticked and sent. */
export async function sentPo(
  api: Api,
  prisma: PrismaClient,
  supplierId: string,
  bodies: readonly (object | null)[] = [DESIGN_BODY],
) {
  const { job, items } = await seedJob(api, prisma, bodies);
  const draft = await api.post<PurchaseOrder>(`/api/jobs/${job.id}/purchase-orders`, {
    supplierId,
  });
  const ticked = await api.put<PurchaseOrder>(`/api/purchase-orders/${draft.id}/self-check`, {
    version: draft.version,
    ...TICKED,
  });
  const { po } = await api.post<{ po: PurchaseOrder }>(`/api/purchase-orders/${draft.id}/send`, {
    version: ticked.version,
  });
  return { job, items, po };
}

export const linesOf = (po: PurchaseOrder, kind: string) => po.lines.filter((l) => l.kind === kind);
