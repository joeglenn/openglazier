import {
  CustomStatusSchema,
  type CustomStatus,
  type CustomStatusInput,
} from '@openglazier/contracts';
import { Prisma, type PrismaClient } from '@prisma/client';
import { fieldError } from '../../../shared/errors.js';
import { resource, type Resource } from '../../catalog/service.js';

export type StatusService = Resource<CustomStatusInput, CustomStatus>;

/** sales.md v1.1: a taken name is the caller's input error, not a 409. */
async function nameFree<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw fieldError('name', 'A custom status with this name exists');
    }
    throw err;
  }
}

/** Custom statuses only label a job; deleting one clears it from its jobs (FK `ON DELETE SET NULL`). */
export function createStatusService(prisma: PrismaClient): StatusService {
  return resource('Custom status', (row) => CustomStatusSchema.parse(row), {
    list: () => prisma.customStatus.findMany({ orderBy: [{ sort: 'asc' }, { name: 'asc' }] }),
    find: (id) => prisma.customStatus.findUnique({ where: { id } }),
    create: (data) => nameFree(prisma.customStatus.create({ data })),
    update: (id, version, data) =>
      nameFree(
        prisma.customStatus.updateMany({
          where: { id, version },
          data: { ...data, version: { increment: 1 } },
        }),
      ),
    remove: (id) => prisma.customStatus.deleteMany({ where: { id } }),
  });
}
