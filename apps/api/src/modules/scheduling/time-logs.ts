import type { TimeLog } from '@openglazier/contracts';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';

const include = { crewMember: { select: { name: true } } } as const;
type Row = Prisma.TimeLogGetPayload<{ include: typeof include }>;

export const toTimeLog = (r: Row): TimeLog => ({
  id: r.id,
  visitId: r.visitId,
  crewMemberId: r.crewMemberId,
  who: r.crewMember?.name ?? 'Owner',
  clockIn: r.clockIn.toISOString(),
  clockOut: r.clockOut?.toISOString() ?? null,
  lat: r.lat,
  lng: r.lng,
  source: r.source as TimeLog['source'],
  version: r.version,
});

/** Everyone's logs on the visits matched, by clock-in. */
export async function listTimeLogs(
  db: Tx | PrismaClient,
  where: Prisma.TimeLogWhereInput,
): Promise<TimeLog[]> {
  const rows = await db.timeLog.findMany({
    where,
    include,
    orderBy: [{ clockIn: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toTimeLog);
}
