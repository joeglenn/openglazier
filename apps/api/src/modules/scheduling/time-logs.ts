import type { ClockIn, ClockOut, TimeLog, TimeLogEdit } from '@openglazier/contracts';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { ConflictError, NotFoundError, fieldError } from '../../shared/errors.js';

const MIN_MS = 60_000;
const MAX_LOG_MS = 16 * 60 * MIN_MS;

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

/** field.md, time: a field `at` is at most 5 min ahead of the server and at most 7 days behind. */
export function checkSkew(at: Date, now: Date): void {
  if (at.getTime() > now.getTime() + 5 * MIN_MS) {
    throw fieldError('at', "That time is in the future: check the phone's clock");
  }
  if (at.getTime() < now.getTime() - 7 * 24 * 60 * MIN_MS) {
    throw fieldError('at', 'That time is over 7 days ago');
  }
}

/** A clock-in for one person (`crewMemberId` null = the owner); a resend with the same id answers that log. */
export async function clockIn(
  tx: Tx,
  visitId: string,
  crewMemberId: string | null,
  c: ClockIn,
  now: Date,
): Promise<TimeLog> {
  const at = new Date(c.at);
  checkSkew(at, now);
  const existing = await tx.timeLog.findUnique({ where: { id: c.id }, include });
  if (existing !== null) {
    const same =
      existing.visitId === visitId &&
      existing.crewMemberId === crewMemberId &&
      existing.clockIn.getTime() === at.getTime();
    if (same) return toTimeLog(existing);
    throw new ConflictError('This clock-in id belongs to another time log.');
  }
  const alreadyIn = () =>
    new ConflictError('Already clocked in on this visit.', undefined, 'ALREADY_CLOCKED_IN');
  if ((await tx.timeLog.count({ where: { visitId, crewMemberId, clockOut: null } })) > 0) {
    throw alreadyIn();
  }
  try {
    return toTimeLog(
      await tx.timeLog.create({
        data: { id: c.id, visitId, crewMemberId, clockIn: at, lat: c.lat, lng: c.lng },
        include,
      }),
    );
  } catch (e) {
    // time_logs_one_open: a concurrent clock-in for the same person won.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw alreadyIn();
    throw e;
  }
}

/** Sets the clock-out once; the same value again answers the log, another value is 409. */
export async function clockOut(
  tx: Tx,
  logId: string,
  crewMemberId: string | null,
  c: ClockOut,
  now: Date,
): Promise<TimeLog> {
  const at = new Date(c.at);
  checkSkew(at, now);
  const log = await tx.timeLog.findUnique({ where: { id: logId } });
  if (log?.crewMemberId !== crewMemberId) throw new NotFoundError('Time log', logId);
  if (at <= log.clockIn) throw fieldError('at', 'Clock out after the clock-in');
  if (at.getTime() - log.clockIn.getTime() > MAX_LOG_MS) {
    throw fieldError('at', 'A time log is at most 16 hours');
  }
  const { count } = await tx.timeLog.updateMany({
    where: { id: logId, clockOut: null },
    data: { clockOut: at, version: { increment: 1 } },
  });
  const row = await tx.timeLog.findUniqueOrThrow({ where: { id: logId }, include });
  if (count === 0 && row.clockOut?.getTime() !== at.getTime()) {
    throw new ConflictError('This time log was closed with another time; reload it.');
  }
  return toTimeLog(row);
}

/** Labour for job costing: closed logs on the job's visits, each rounded down to a whole minute. */
export async function labourMinutes(db: Tx | PrismaClient, jobId: string): Promise<number> {
  const logs = await db.timeLog.findMany({
    where: { clockOut: { not: null }, visit: { workOrder: { jobId } } },
    select: { clockIn: true, clockOut: true },
  });
  return logs.reduce(
    (sum, l) => sum + Math.floor(((l.clockOut?.getTime() ?? 0) - l.clockIn.getTime()) / MIN_MS),
    0,
  );
}

/** GET /jobs/:id/time-logs: every log on the job's visits, by clock-in. */
export async function jobTimeLogs(db: Tx | PrismaClient, jobId: string): Promise<TimeLog[]> {
  if ((await db.job.count({ where: { id: jobId } })) === 0) throw new NotFoundError('Job', jobId);
  return listTimeLogs(db, { visit: { workOrder: { jobId } } });
}

/** The owner's correction (F3): version-guarded, and the log becomes `office`. */
export async function editTimeLog(
  prisma: PrismaClient,
  id: string,
  e: TimeLogEdit,
): Promise<TimeLog> {
  try {
    const { count } = await prisma.timeLog.updateMany({
      where: { id, version: e.version },
      data: {
        clockIn: new Date(e.clockIn),
        clockOut: e.clockOut === null ? null : new Date(e.clockOut),
        source: 'office',
        version: { increment: 1 },
      },
    });
    if (count === 0) {
      if ((await prisma.timeLog.count({ where: { id } })) === 0) {
        throw new NotFoundError('Time log', id);
      }
      throw new ConflictError('This time log was changed elsewhere; reload it.');
    }
  } catch (err) {
    // time_logs_one_open: reopening this log while the same person has another open one.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError('Already clocked in on this visit.', undefined, 'ALREADY_CLOCKED_IN');
    }
    throw err;
  }
  return toTimeLog(await prisma.timeLog.findUniqueOrThrow({ where: { id }, include }));
}
