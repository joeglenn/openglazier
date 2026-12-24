import { addDays, zonedToUtc } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { companyZone } from '../scheduling/index.js';

export interface Period {
  readonly from: string;
  readonly to: string;
  readonly start: Date;
  readonly end: Date;
  readonly tz: string;
}

/** Company-local [from, to] as the instant range [start, end); SQL compares instants only. */
export async function periodOf(db: Tx | PrismaClient, from: string, to: string): Promise<Period> {
  const tz = await companyZone(db);
  return {
    from,
    to,
    tz,
    start: zonedToUtc(from, '00:00', tz),
    end: zonedToUtc(addDays(to, 1), '00:00', tz),
  };
}
