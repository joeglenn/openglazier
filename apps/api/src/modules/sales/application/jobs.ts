import {
  ItemFieldSchema,
  jobStatus,
  type Job,
  type JobAutoStatus,
  type JobDetail,
  type JobInput,
  type JobItem,
  type JobItemInput,
  type JobProgress,
} from '@openglazier/contracts';
import type { Prisma, PrismaClient } from '@prisma/client';
import { likeText, type Tx } from '../../../shared/db/prisma.js';
import { ConflictError, NotFoundError, fieldError } from '../../../shared/errors.js';
import { next } from '../../account/numbering.js';
import { dbConflicts } from '../../catalog/service.js';
import { addEntry } from '../../diary/index.js';
import { jobProgress } from '../infrastructure/progress.repo.js';
import { listTasks } from './tasks.js';
import { listWorkOrders } from './work-orders.js';

const JOB_INCLUDE = {
  customer: { select: { name: true } },
  site: { select: { address: true } },
  customStatus: { select: { id: true, name: true, color: true } },
} as const;
type JobRow = Prisma.JobGetPayload<{ include: typeof JOB_INCLUDE }>;

const ITEM_INCLUDE = { design: { select: { resultHash: true } } } as const;
type ItemRow = Prisma.JobItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

export const jobDto = (j: JobRow, progress: JobProgress): Job => {
  const { status: auto, since } = jobStatus(progress);
  return {
    id: j.id,
    version: j.version,
    number: j.number,
    customerId: j.customerId,
    customerName: j.customer.name,
    siteId: j.siteId,
    siteAddress: j.site?.address ?? null,
    title: j.title,
    location: j.location,
    createdAt: j.createdAt.toISOString(),
    closedAt: j.closedAt?.toISOString() ?? null,
    status: { auto, since, custom: j.customStatus },
    customStatusId: j.customStatusId,
  };
};

/** Every job of `rows` has a `v_job_progress` row (the view selects from jobs). */
async function withStatus(db: Tx | PrismaClient, rows: readonly JobRow[]) {
  const progress = await jobProgress(
    db,
    rows.map((j) => j.id),
  );
  return rows.map((j) => {
    const p = progress.get(j.id);
    if (p === undefined) throw new NotFoundError('Job', j.id);
    return { job: jobDto(j, p), progress: p };
  });
}

const itemDto = (i: ItemRow): JobItem => ({
  id: i.id,
  version: i.version,
  jobId: i.jobId,
  description: i.description,
  qty: i.qty,
  designId: i.designId,
  categoryId: i.categoryId,
  // Our own column, written from JobItemInput.fields.
  fields: i.fields as JobItem['fields'],
  designHash: i.design?.resultHash ?? null,
});

const staleJob = (entity: string) =>
  new ConflictError(`This ${entity} was changed on another device. Reload it to see the latest.`);

type PartiesInput = Omit<JobInput, 'customStatusId'> & Partial<Pick<JobInput, 'customStatusId'>>;

async function checkParties(tx: Tx, j: PartiesInput): Promise<void> {
  if ((await tx.customer.count({ where: { id: j.customerId } })) === 0) {
    throw new NotFoundError('Customer', j.customerId);
  }
  if (j.siteId !== null) {
    const site = await tx.site.count({ where: { id: j.siteId, customerId: j.customerId } });
    if (site === 0) throw fieldError('siteId', 'Choose a site of this customer');
  }
  const custom = j.customStatusId ?? null;
  if (custom !== null && (await tx.customStatus.count({ where: { id: custom } })) === 0) {
    throw fieldError('customStatusId', 'Choose one of your custom statuses');
  }
}

/** For lead conversion (crm) and `POST /jobs`: runs in the caller's transaction. */
export async function createJob(
  tx: Tx,
  { actorId, ...j }: PartiesInput & { actorId: string | null },
): Promise<{ id: string; number: string }> {
  await checkParties(tx, j);
  const number = await next(tx, 'JOB');
  const { id } = await tx.job.create({
    data: { ...j, number, createdBy: actorId },
    select: { id: true },
  });
  await addEntry(tx, { jobId: id, kind: 'system', body: `Job ${number} created` });
  return { id, number };
}

const fieldMessage = (
  type: 'length' | 'text' | 'number' | undefined,
  v: string | number,
): string | null => {
  switch (type) {
    case undefined:
      return 'Not a field of this category';
    case 'length':
      return Number.isSafeInteger(v) && Number(v) > 0 ? null : 'A length in ticks';
    case 'number':
      return typeof v === 'number' ? null : 'A number';
    case 'text':
      return typeof v === 'string' ? null : 'Text';
  }
};

/** The design and category exist, and every field is one the category defines, of its type. */
async function checkItem(prisma: PrismaClient, i: JobItemInput): Promise<void> {
  if (i.designId !== null && (await prisma.design.count({ where: { id: i.designId } })) === 0) {
    throw new NotFoundError('Design', i.designId);
  }
  const category =
    i.categoryId === null
      ? null
      : await prisma.itemCategory.findUnique({ where: { id: i.categoryId } });
  if (i.categoryId !== null && category === null) {
    throw new NotFoundError('Item category', i.categoryId);
  }
  const types = new Map(
    ItemFieldSchema.array()
      .parse(category?.fields ?? [])
      .map((f) => [f.key, f.type]),
  );
  for (const [key, v] of Object.entries(i.fields)) {
    const message = fieldMessage(types.get(key), v);
    if (message !== null) throw fieldError(`fields.${key}`, message);
  }
}

export interface JobService {
  list(f: {
    q?: string | undefined;
    customerId?: string | undefined;
    status?: JobAutoStatus | undefined;
  }): Promise<Job[]>;
  get(id: string): Promise<JobDetail>;
  create(input: JobInput, actorId: string): Promise<Job>;
  update(id: string, version: number, input: JobInput): Promise<Job>;
  addItem(jobId: string, input: JobItemInput): Promise<JobItem>;
  updateItem(id: string, version: number, input: JobItemInput): Promise<JobItem>;
  /** 409 while a quote line uses it. */
  removeItem(id: string): Promise<void>;
}

export function createJobService(
  prisma: PrismaClient,
  quoteSummaries: (jobId: string) => Promise<JobDetail['quotes']>,
  poSummaries: (jobId: string) => Promise<JobDetail['purchaseOrders']>,
): JobService {
  const findJob = async (id: string) => {
    const j = await prisma.job.findUnique({ where: { id }, include: JOB_INCLUDE });
    if (j === null) throw new NotFoundError('Job', id);
    return j;
  };
  const jobWithStatus = async (id: string) => {
    const [found] = await withStatus(prisma, [await findJob(id)]);
    if (found === undefined) throw new NotFoundError('Job', id);
    return found;
  };
  const findItem = async (id: string) => {
    const i = await prisma.jobItem.findUnique({ where: { id }, include: ITEM_INCLUDE });
    if (i === null) throw new NotFoundError('Job item', id);
    return i;
  };
  return {
    async list({ q, customerId, status }) {
      const text = { contains: likeText(q ?? ''), mode: 'insensitive' } as const;
      const rows = await prisma.job.findMany({
        where: {
          ...(customerId === undefined ? {} : { customerId }),
          ...(q ? { OR: [{ title: text }, { number: text }, { customer: { name: text } }] } : {}),
        },
        include: JOB_INCLUDE,
        // Numbers are gapless and zero-padded, so this is creation order.
        orderBy: { number: 'desc' },
      });
      // shortcut: filters in memory, move to SQL when jobs pass a few thousand.
      return (await withStatus(prisma, rows))
        .map((r) => r.job)
        .filter((j) => status === undefined || j.status.auto === status);
    },

    async get(id) {
      const { job, progress } = await jobWithStatus(id);
      const items = await prisma.jobItem.findMany({
        where: { jobId: id },
        include: ITEM_INCLUDE,
        orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
      });
      return {
        ...job,
        progress,
        items: items.map(itemDto),
        quotes: await quoteSummaries(id),
        tasks: await listTasks(prisma, id),
        workOrders: await listWorkOrders(prisma, id),
        purchaseOrders: await poSummaries(id),
      };
    },

    async create(input, actorId) {
      const { id } = await prisma.$transaction((tx) => createJob(tx, { ...input, actorId }));
      return (await jobWithStatus(id)).job;
    },

    async update(id, version, input) {
      const { count } = await prisma.$transaction(async (tx) => {
        await checkParties(tx, input);
        return tx.job.updateMany({
          where: { id, version },
          data: { ...input, version: { increment: 1 } },
        });
      });
      const { job } = await jobWithStatus(id);
      if (count === 0) throw staleJob('job');
      return job;
    },

    async addItem(jobId, input) {
      await findJob(jobId);
      await checkItem(prisma, input);
      return itemDto(
        await prisma.jobItem.create({ data: { ...input, jobId }, include: ITEM_INCLUDE }),
      );
    },

    async updateItem(id, version, input) {
      await checkItem(prisma, input);
      const { count } = await prisma.jobItem.updateMany({
        where: { id, version },
        data: { ...input, version: { increment: 1 } },
      });
      const i = await findItem(id);
      if (count === 0) throw staleJob('item');
      return itemDto(i);
    },

    async removeItem(id) {
      const { count } = await dbConflicts(prisma.jobItem.deleteMany({ where: { id } }));
      if (count === 0) throw new NotFoundError('Job item', id);
    },
  };
}
