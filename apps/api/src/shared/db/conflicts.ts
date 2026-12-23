import { Prisma } from '@prisma/client';
import { ConflictError } from '../errors.js';

/** A unique clash or a foreign key in the way is the caller's conflict, not a 500. */
export async function dbConflicts<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') {
        throw new ConflictError('That value is already used by another record.', {
          fields: err.meta?.['target'] ?? null,
        });
      }
      if (err.code === 'P2003') {
        throw new ConflictError('A linked record is missing, or other records still use this one.');
      }
    }
    throw err;
  }
}
