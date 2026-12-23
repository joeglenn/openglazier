import type { Task, TaskInput, TaskStatus } from '@openglazier/contracts';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { transition } from '../../../shared/domain/state-machine.js';
import { ConflictError, NotFoundError, fieldError } from '../../../shared/errors.js';
import { assertNoCycle, TASK_FLOW, taskBlocked, taskHasDependents } from '../domain/task.js';

type Row = Prisma.TaskGetPayload<object>;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** A `date` column as Prisma reads it: midnight UTC. */
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Today's date (YYYY-MM-DD) in the company's timezone, for due and overdue checks. */
export async function companyToday(db: Tx | PrismaClient, now: Date): Promise<string> {
  const p = await db.companyProfile.findFirst({ select: { timezone: true } });
  return new Intl.DateTimeFormat('en-CA', { timeZone: p?.timezone ?? 'America/Edmonton' }).format(
    now,
  );
}

/** `open` holds the ids of every OPEN task the rows may depend on. */
const taskDto = (t: Row, open: ReadonlySet<string>): Task => ({
  id: t.id,
  version: t.version,
  jobId: t.jobId,
  jobItemId: t.jobItemId,
  title: t.title,
  notes: t.notes,
  dueOn: t.dueOn && ymd(t.dueOn),
  dependsOn: t.dependsOn,
  status: t.status as TaskStatus,
  completedAt: t.completedAt?.toISOString() ?? null,
  blocked: t.dependsOn.some((d) => open.has(d)),
});

async function openDeps(db: Tx | PrismaClient, rows: readonly Row[]): Promise<Set<string>> {
  const open = await db.task.findMany({
    where: { id: { in: rows.flatMap((t) => t.dependsOn) }, status: 'OPEN' },
    select: { id: true },
  });
  return new Set(open.map((o) => o.id));
}

async function withBlocked(db: Tx | PrismaClient, rows: readonly Row[]): Promise<Task[]> {
  const open = await openDeps(db, rows);
  return rows.map((t) => taskDto(t, open));
}

/** Open first, then by due date (undated last), then creation. */
export async function listTasks(db: Tx | PrismaClient, jobId: string): Promise<Task[]> {
  const rows = await db.task.findMany({
    where: { jobId },
    // 'OPEN' sorts after 'DONE'.
    orderBy: [{ status: 'desc' }, { dueOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
  });
  return withBlocked(db, rows);
}

/** Open tasks due on or before `today`, oldest first (the dashboard's card). */
export async function dueTasks(db: Tx | PrismaClient, today: string): Promise<Task[]> {
  const rows = await db.task.findMany({
    where: { status: 'OPEN', dueOn: { lte: day(today) } },
    orderBy: [{ dueOn: 'asc' }, { createdAt: 'asc' }],
  });
  return withBlocked(db, rows);
}

export interface TaskService {
  list(jobId: string): Promise<Task[]>;
  create(jobId: string, input: TaskInput, actorId: string): Promise<Task>;
  update(id: string, version: number, input: TaskInput): Promise<Task>;
  complete(id: string, version: number): Promise<Task>;
  reopen(id: string, version: number): Promise<Task>;
  remove(id: string, version: number): Promise<void>;
  due(kind: 'today' | 'overdue'): Promise<Task[]>;
}

const stale = () =>
  new ConflictError('This task was changed on another device. Reload it to see the latest.');

export function createTaskService(prisma: PrismaClient, clock: () => Date): TaskService {
  const find = async (db: Tx | PrismaClient, id: string) => {
    const t = await db.task.findUnique({ where: { id } });
    if (t === null) throw new NotFoundError('Task', id);
    return t;
  };
  const one = async (db: Tx | PrismaClient, id: string) => {
    const t = await find(db, id);
    return taskDto(t, await openDeps(db, [t]));
  };

  /** The item and every dependency belong to `jobId`; returns the job's dependency graph. */
  async function checkLinks(tx: Tx, jobId: string, input: TaskInput) {
    if (input.jobItemId !== null) {
      const n = await tx.jobItem.count({ where: { id: input.jobItemId, jobId } });
      if (n === 0) throw fieldError('jobItemId', 'Choose an item of this job');
    }
    const tasks = await tx.task.findMany({
      where: { jobId },
      select: { id: true, dependsOn: true },
    });
    const edges = new Map(tasks.map((t) => [t.id, t.dependsOn]));
    input.dependsOn.forEach((d, i) => {
      if (!edges.has(d)) throw fieldError(`dependsOn.${i}`, 'Choose a task of this job');
    });
    return edges;
  }

  /** Version-guarded write of one task, in a transaction with its checks. */
  async function write(
    id: string,
    version: number,
    change: (tx: Tx, t: Row) => Promise<Prisma.TaskUncheckedUpdateManyInput>,
  ): Promise<Task> {
    return prisma.$transaction(async (tx) => {
      const t = await find(tx, id);
      if (t.version !== version) throw stale();
      const data = await change(tx, t);
      const { count } = await tx.task.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      return one(tx, id);
    });
  }

  const columns = (i: TaskInput) => ({ ...i, dueOn: i.dueOn === null ? null : day(i.dueOn) });

  return {
    async list(jobId) {
      if ((await prisma.job.count({ where: { id: jobId } })) === 0) {
        throw new NotFoundError('Job', jobId);
      }
      return listTasks(prisma, jobId);
    },

    create: (jobId, input, actorId) =>
      prisma.$transaction(async (tx) => {
        if ((await tx.job.count({ where: { id: jobId } })) === 0) {
          throw new NotFoundError('Job', jobId);
        }
        // A new task has no dependents, so it cannot close a loop.
        await checkLinks(tx, jobId, input);
        const { id } = await tx.task.create({
          data: { ...columns(input), jobId, createdBy: actorId },
          select: { id: true },
        });
        return one(tx, id);
      }),

    update: (id, version, input) =>
      write(id, version, async (tx, t) => {
        assertNoCycle(id, input.dependsOn, await checkLinks(tx, t.jobId, input));
        return columns(input);
      }),

    complete: (id, version) =>
      write(id, version, async (tx, t) => {
        const status = transition(TASK_FLOW, t.status as TaskStatus, 'complete');
        const open = await tx.task.count({ where: { id: { in: t.dependsOn }, status: 'OPEN' } });
        if (open > 0) throw taskBlocked();
        return { status, completedAt: clock() };
      }),

    reopen: (id, version) =>
      write(id, version, (_tx, t) =>
        Promise.resolve({
          status: transition(TASK_FLOW, t.status as TaskStatus, 'reopen'),
          completedAt: null,
        }),
      ),

    async remove(id, version) {
      await prisma.$transaction(async (tx) => {
        const t = await find(tx, id);
        if (t.version !== version) throw stale();
        if ((await tx.task.count({ where: { dependsOn: { has: id } } })) > 0) {
          throw taskHasDependents();
        }
        const { count } = await tx.task.deleteMany({ where: { id, version } });
        if (count === 0) throw stale();
      });
    },

    async due(kind) {
      const today = await companyToday(prisma, clock());
      const tasks = await dueTasks(prisma, today);
      return tasks.filter((t) => (kind === 'today' ? t.dueOn === today : t.dueOn !== today));
    },
  };
}
