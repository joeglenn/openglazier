import type {
  VisitFieldReport,
  VisitTask,
  VisitTaskOutcome,
  WorkOrderKind,
} from '@openglazier/contracts';
import type { PrismaClient, VisitTask as VisitTaskRow } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { IllegalTransitionError } from '../../shared/domain/state-machine.js';
import { NotFoundError } from '../../shared/errors.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { listTimeLogs } from './time-logs.js';

const SIGNED_SECONDS = 3600;

const KIND_TITLE: Record<WorkOrderKind, string> = {
  measure: 'Measure',
  install: 'Install',
  service: 'Service call',
};

export const toVisitTask = (t: VisitTaskRow): VisitTask => ({
  id: t.id,
  visitId: t.visitId,
  jobItemId: t.jobItemId,
  title: t.title,
  outcome: t.outcome as VisitTask['outcome'],
  outcomeNote: t.outcomeNote,
  version: t.version,
});

/**
 * One pending task per work-order item (its `jobItemIds`, or every item of the job when empty),
 * titled with the item's description; one task named after the WO kind when there are no items.
 * shortcut: no ad-hoc tasks; add a POST route if the crew ask for their own checklist lines.
 */
export async function seedVisitTasks(
  tx: Tx,
  visitId: string,
  wo: { kind: WorkOrderKind; jobId: string; jobItemIds: readonly string[] },
): Promise<void> {
  const items = await tx.jobItem.findMany({
    where: {
      jobId: wo.jobId,
      ...(wo.jobItemIds.length > 0 ? { id: { in: [...wo.jobItemIds] } } : {}),
    },
    orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
  });
  await tx.visitTask.createMany({
    data:
      items.length === 0
        ? [{ visitId, title: KIND_TITLE[wo.kind], sort: 0 }]
        : items.map((i, sort) => ({ visitId, jobItemId: i.id, title: i.description, sort })),
  });
}

export async function listVisitTasks(db: Tx | PrismaClient, visitId: string): Promise<VisitTask[]> {
  const rows = await db.visitTask.findMany({
    where: { visitId },
    orderBy: [{ sort: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toVisitTask);
}

/** The server wins: a done or cancelled visit takes no outcome (field.md, conflicts). */
export async function setOutcome(tx: Tx, taskId: string, o: VisitTaskOutcome): Promise<VisitTask> {
  const task = await tx.visitTask.findUnique({ where: { id: taskId } });
  if (task === null) throw new NotFoundError('Visit task', taskId);
  // Locks the visit, so Done cannot slip between this check and the write.
  const [visit] = await tx.$queryRaw<{ status: string }[]>`
    SELECT status FROM visits WHERE id = ${task.visitId}::uuid FOR UPDATE`;
  if (visit === undefined) throw new NotFoundError('Visit task', taskId);
  // The field app shows the detail when it drops a queued outcome.
  if (visit.status === 'DONE')
    throw new IllegalTransitionError('DONE', 'outcome', 'This visit is already done.');
  if (visit.status === 'CANCELLED') {
    throw new IllegalTransitionError('CANCELLED', 'outcome', 'The office cancelled this visit.');
  }
  return toVisitTask(
    await tx.visitTask.update({
      where: { id: taskId },
      data: { outcome: o.outcome, outcomeNote: o.note, version: { increment: 1 } },
    }),
  );
}

/** GET /visits/:id/field: the office visit dialog's outcomes, time and sign-off. */
export async function visitFieldReport(
  db: Tx | PrismaClient,
  storage: ObjectStorage,
  visitId: string,
): Promise<VisitFieldReport> {
  const v = await db.visit.findUnique({ where: { id: visitId } });
  if (v === null) throw new NotFoundError('Visit', visitId);
  const [tasks, timeLogs] = await Promise.all([
    listVisitTasks(db, visitId),
    listTimeLogs(db, { visitId }),
  ]);
  const signedAt = v.signedAt ?? v.doneAt;
  return {
    tasks,
    timeLogs,
    signOff:
      v.signedBy === null || signedAt === null
        ? null
        : {
            name: v.signedBy,
            at: signedAt.toISOString(),
            signatureUrl:
              v.signatureKey === null ? null : storage.signedUrl(v.signatureKey, SIGNED_SECONDS),
          },
  };
}
