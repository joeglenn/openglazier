import {
  ItemFieldSchema,
  type Job,
  type JobDetail,
  type JobInput,
  type JobItem,
  type JobItemInput,
} from '@openglazier/contracts';
import type { Prisma, PrismaClient } from '@prisma/client';
import { likeText, type Tx } from '../../../shared/db/prisma.js';
import { ConflictError, NotFoundError, fieldError } from '../../../shared/errors.js';
import { next } from '../../account/numbering.js';
import { dbConflicts } from '../../catalog/service.js';
import { addEntry } from '../../diary/index.js';

const JOB_INCLUDE = {
  customer: { select: { name: true } },
  site: { select: { address: true } },
} as const;
type JobRow = Prisma.JobGetPayload<{ include: typeof JOB_INCLUDE }>;

const ITEM_INCLUDE = { design: { select: { resultHash: true } } } as const;
type ItemRow = Prisma.JobItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

export const jobDto = (j: JobRow): Job => ({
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
});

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

async function checkParties(tx: Tx, j: JobInput): Promise<void> {
  if ((await tx.customer.count({ where: { id: j.customerId } })) === 0) {
    throw new NotFoundError('Customer', j.customerId);
  }
  if (j.siteId !== null) {
    const site = await tx.site.count({ where: { id: j.siteId, customerId: j.customerId } });
    if (site === 0) throw fieldError('siteId', 'Choose a site of this customer');
  }
}

/** For lead conversion (crm) and `POST /jobs`: runs in the caller's transaction. */
export async function createJob(
  tx: Tx,
  { actorId, ...j }: JobInput & { actorId: string | null },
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
  list(f: { q?: string | undefined; customerId?: string | undefined }): Promise<Job[]>;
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
): JobService {
  const findJob = async (id: string) => {
    const j = await prisma.job.findUnique({ where: { id }, include: JOB_INCLUDE });
    if (j === null) throw new NotFoundError('Job', id);
    return j;
  };
  const findItem = async (id: string) => {
    const i = await prisma.jobItem.findUnique({ where: { id }, include: ITEM_INCLUDE });
    if (i === null) throw new NotFoundError('Job item', id);
    return i;
  };
  return {
    async list({ q, customerId }) {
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
      return rows.map(jobDto);
    },

    async get(id) {
      const j = await findJob(id);
      const items = await prisma.jobItem.findMany({
        where: { jobId: id },
        include: ITEM_INCLUDE,
        orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
      });
      return { ...jobDto(j), items: items.map(itemDto), quotes: await quoteSummaries(id) };
    },

    async create(input, actorId) {
      const { id } = await prisma.$transaction((tx) => createJob(tx, { ...input, actorId }));
      return jobDto(await findJob(id));
    },

    async update(id, version, input) {
      const { count } = await prisma.$transaction(async (tx) => {
        await checkParties(tx, input);
        return tx.job.updateMany({
          where: { id, version },
          data: { ...input, version: { increment: 1 } },
        });
      });
      const j = await findJob(id);
      if (count === 0) throw staleJob('job');
      return jobDto(j);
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
