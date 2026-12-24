import {
  findConflicts,
  zonedDayRange,
  zonedParts,
  type BlockSlot,
  type Conflict,
  type UnscheduledWorkOrder,
  type Visit,
  type VisitCreate,
  type VisitListQuery,
  type VisitSlot,
  type VisitStatus,
  type VisitUpdate,
  type WorkOrderKind,
  type WorkOrderStatus,
} from '@openglazier/contracts';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import {
  IllegalTransitionError,
  transition,
  type Transitions,
} from '../../shared/domain/state-machine.js';
import { ConflictError, DomainError, NotFoundError, fieldError } from '../../shared/errors.js';
import type { JobQueue } from '../../shared/jobs/job-queue.js';
import { addEntry } from '../diary/index.js';
import { jobProgress, syncScheduledFor } from '../sales/index.js';
import type { LatLng, RoutingService } from './routing.js';
import { companyZone, readSchedulingSettings } from './service.js';
import { seedVisitTasks } from './visit-tasks.js';

export type VisitEvent = 'confirm' | 'request-change' | 'reschedule' | 'cancel' | 'complete';
const LIVE_FLOW = {
  confirm: 'CONFIRMED',
  'request-change': 'CHANGE_REQUESTED',
  reschedule: 'SCHEDULED',
  cancel: 'CANCELLED',
  complete: 'DONE',
} as const;
export const VISIT_FLOW: Transitions<VisitStatus, VisitEvent> = {
  SCHEDULED: LIVE_FLOW,
  CONFIRMED: LIVE_FLOW,
  CHANGE_REQUESTED: LIVE_FLOW,
  CANCELLED: {},
  DONE: {},
};

const SCHEDULABLE: readonly string[] = ['DRAFT', 'ISSUED'] satisfies WorkOrderStatus[];
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export const VISIT_INCLUDE = {
  workOrder: { include: { job: { include: { customer: true, site: true } } } },
  tasks: { select: { outcome: true } },
} satisfies Prisma.VisitInclude;
export type VisitRow = Prisma.VisitGetPayload<{ include: typeof VISIT_INCLUDE }>;

export const notSchedulable = () =>
  new DomainError('WO_NOT_SCHEDULABLE', 'Only a draft or issued work order can be scheduled.');
const stale = () => new ConflictError('This visit was changed elsewhere; reload it.');

/** `YYYY-MM-DD HH:MM` in the company zone, for diary lines. */
export const localText = (d: Date, tz: string): string => {
  const p = zonedParts(d, tz);
  return `${p.date} ${p.time}`;
};

const coordsOf = (r: VisitRow): LatLng | null => {
  const s = r.workOrder.job.site;
  return s && s.lat !== null && s.lng !== null ? { lat: s.lat, lng: s.lng } : null;
};
export const addressOf = (r: VisitRow): string | null =>
  r.workOrder.job.site?.address ?? r.workOrder.job.location ?? null;

function directionsUrl(r: VisitRow): string | null {
  const c = coordsOf(r);
  const address = addressOf(r);
  const to = c ? `${String(c.lat)},${String(c.lng)}` : address && encodeURIComponent(address);
  return to ? `https://www.google.com/maps/dir/?api=1&destination=${to}` : null;
}

export function toVisit(r: VisitRow, conflicts: Conflict[]): Visit {
  const { workOrder: wo } = r;
  return {
    id: r.id,
    version: r.version,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    arrivalWindowMinutes: r.arrivalWindowMinutes,
    crewMemberIds: r.crewMemberIds,
    highlight: r.highlight,
    notes: r.notes,
    workOrderId: wo.id,
    workOrderNumber: wo.number,
    workOrderStatus: wo.status as WorkOrderStatus,
    kind: wo.kind as WorkOrderKind,
    status: r.status as VisitStatus,
    jobId: wo.job.id,
    jobNumber: wo.job.number,
    jobTitle: wo.job.title,
    customerName: wo.job.customer.name,
    siteAddress: addressOf(r),
    directionsUrl: directionsUrl(r),
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    changeRequest:
      r.changeRequest !== null && r.changeRequestedAt !== null
        ? { message: r.changeRequest, at: r.changeRequestedAt.toISOString() }
        : null,
    conflicts,
    doneAt: r.doneAt?.toISOString() ?? null,
    tasks: {
      total: r.tasks.length,
      open: r.tasks.filter((t) => t.outcome === 'pending').length,
    },
    signedBy: r.signedBy,
  };
}

/**
 * Done (field.md): every task has an outcome, then status DONE and the optional sign-off.
 * A visit that is already DONE answers 'already-done' and changes nothing.
 */
export async function markDone(
  tx: Tx,
  visitId: string,
  o: { at: Date; signedBy: string | null; signatureKey: string | null },
): Promise<'done' | 'already-done'> {
  await tx.$queryRaw`SELECT 1 FROM visits WHERE id = ${visitId}::uuid FOR UPDATE`;
  const v = await tx.visit.findUnique({ where: { id: visitId } });
  if (v === null) throw new NotFoundError('Visit', visitId);
  if (v.status === 'DONE') return 'already-done';
  if (v.status === 'CANCELLED') {
    throw new IllegalTransitionError('CANCELLED', 'complete', 'The office cancelled this visit.');
  }
  const status = transition(VISIT_FLOW, v.status as VisitStatus, 'complete');
  if ((await tx.visitTask.count({ where: { visitId, outcome: 'pending' } })) > 0) {
    throw new DomainError('VISIT_TASKS_PENDING', 'Give every task an outcome first.');
  }
  await tx.visit.update({
    where: { id: visitId },
    data: {
      status,
      doneAt: o.at,
      signedBy: o.signedBy,
      signatureKey: o.signatureKey,
      signedAt: o.signedBy === null ? null : o.at,
      version: { increment: 1 },
    },
  });
  return 'done';
}

/** Live: not cancelled and its work order still schedulable (scheduling.md). */
export const isLive = (r: { status: string; workOrder: { status: string } }): boolean =>
  r.status !== 'CANCELLED' && SCHEDULABLE.includes(r.workOrder.status);

/** Queue (or not) the reminder for this visit's current start; call inside the write's transaction. */
export async function queueReminder(
  tx: Tx,
  jobs: JobQueue,
  v: { id: string; startsAt: Date },
  hoursBefore: number,
  now: Date,
): Promise<void> {
  if (hoursBefore === 0 || v.startsAt <= now) return;
  const startsAt = v.startsAt.toISOString();
  // shortcut: email.send is a standard-policy queue, where pg-boss does not enforce singletonKey, so
  // moving a visit away and back to the same start before its reminder fires sends it twice; switch
  // to an upsert by key if that ever matters. The worker's re-check drops every other stale job.
  await jobs.send(
    tx,
    'email.send',
    { template: 'visit.reminder', visitId: v.id, startsAt },
    {
      startAfter: new Date(Math.max(now.getTime(), v.startsAt.getTime() - hoursBefore * HOUR_MS)),
      singletonKey: `visit.reminder:${v.id}:${startsAt}`,
    },
  );
}

/** The worker's check: true only if the visit still starts at `startsAt` and is live. */
export async function visitReminderDue(
  db: PrismaClient,
  data: { visitId: string; startsAt: string },
): Promise<boolean> {
  const v = await db.visit.findUnique({
    where: { id: data.visitId },
    include: { workOrder: true },
  });
  return v !== null && isLive(v) && v.startsAt.getTime() === Date.parse(data.startsAt);
}

export interface VisitService {
  list(q: VisitListQuery): Promise<Visit[]>;
  forWorkOrder(woId: string): Promise<Visit[]>;
  unscheduled(): Promise<UnscheduledWorkOrder[]>;
  get(id: string): Promise<Visit>;
  create(woId: string, input: VisitCreate): Promise<Visit>;
  update(id: string, input: VisitUpdate): Promise<Visit>;
  cancel(id: string, version: number): Promise<Visit>;
}

export interface VisitDeps {
  readonly prisma: PrismaClient;
  readonly routing: RoutingService;
  readonly jobs: JobQueue;
  readonly clock: () => Date;
}

export function createVisitService(deps: VisitDeps): VisitService {
  const { prisma, routing } = deps;

  /** DTOs with their conflicts against the live visits and blocks within a day either side. */
  async function withConflicts(rows: readonly VisitRow[]): Promise<Visit[]> {
    if (rows.length === 0) return [];
    const [tz, settings, crew] = await Promise.all([
      companyZone(prisma),
      readSchedulingSettings(prisma),
      prisma.crewMember.findMany({ select: { id: true, name: true } }),
    ]);
    const from = new Date(Math.min(...rows.map((r) => r.startsAt.getTime())) - DAY_MS);
    const to = new Date(Math.max(...rows.map((r) => r.endsAt.getTime())) + DAY_MS);
    const window = { startsAt: { lt: to }, endsAt: { gt: from } };
    const [nearby, blocks, progress] = await Promise.all([
      prisma.visit.findMany({
        where: { ...window, status: { not: 'CANCELLED' } },
        include: VISIT_INCLUDE,
      }),
      prisma.blockedTime.findMany({ where: window }),
      jobProgress(prisma, [...new Set(rows.map((r) => r.workOrder.jobId))]),
    ]);
    const coords = new Map<string, LatLng>();
    for (const r of [...rows, ...nearby]) {
      const c = coordsOf(r);
      if (c && r.workOrder.job.siteId) coords.set(r.workOrder.job.siteId, c);
    }
    const slot = (r: VisitRow): VisitSlot => ({
      id: r.id,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      crewMemberIds: r.crewMemberIds,
      siteId: r.workOrder.job.siteId,
      kind: r.workOrder.kind as WorkOrderKind,
      materialsReady: (progress.get(r.workOrder.jobId)?.materialsReadyAt ?? null) !== null,
      live: isLive(r),
    });
    const others = nearby.map(slot);
    const blockSlots: BlockSlot[] = blocks.map((b) => ({
      crewMemberId: b.crewMemberId,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      reason: b.reason,
    }));
    const targets = rows.map((r) => ({ r, v: slot(r) }));
    const base = {
      bufferMinutes: settings.travelBufferMinutes,
      crewNames: new Map(crew.map((c) => [c.id, c.name])),
      time: (iso: string) => zonedParts(iso, tz).time,
    };
    // A dry run learns which site pairs are adjacent, so routing is asked once per pair.
    const pairs = new Map<string, { a: LatLng; b: LatLng; at: Date }>();
    for (const { v } of targets) {
      findConflicts(v, others, blockSlots, {
        ...base,
        drive: (a, b) => {
          const pa = coords.get(a);
          const pb = coords.get(b);
          if (pa && pb) pairs.set(`${a}|${b}`, { a: pa, b: pb, at: new Date(v.startsAt) });
          return 0;
        },
      });
    }
    const minutes = new Map<string, number>();
    for (const [key, p] of pairs) minutes.set(key, (await routing.minutes(p.a, p.b, p.at)).minutes);
    const drive = (a: string, b: string) => minutes.get(`${a}|${b}`) ?? null;
    return targets.map(({ r, v }) =>
      toVisit(r, findConflicts(v, others, blockSlots, { ...base, drive })),
    );
  }

  const one = async (id: string) => {
    const r = await prisma.visit.findUnique({ where: { id }, include: VISIT_INCLUDE });
    if (r === null) throw new NotFoundError('Visit', id);
    const [v] = await withConflicts([r]);
    if (v === undefined) throw new NotFoundError('Visit', id);
    return v;
  };

  async function checkCrew(tx: Tx, ids: readonly string[]) {
    const ok = await tx.crewMember.findMany({
      where: { id: { in: [...ids] }, active: true },
      select: { id: true },
    });
    const bad = ids.findIndex((id) => !ok.some((c) => c.id === id));
    if (bad >= 0) throw fieldError(`crewMemberIds.${String(bad)}`, 'Choose an active crew member');
  }

  /** The visit row locked for this transaction, so a concurrent write waits. */
  async function locked(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT 1 FROM visits WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await tx.visit.findUnique({ where: { id }, include: { workOrder: true } });
    if (v === null) throw new NotFoundError('Visit', id);
    return v;
  }

  const reminder = async (tx: Tx, v: { id: string; startsAt: Date }) =>
    queueReminder(
      tx,
      deps.jobs,
      v,
      (await readSchedulingSettings(tx)).reminderHoursBefore,
      deps.clock(),
    );
  const diary = (tx: Tx, jobId: string, body: string) =>
    addEntry(tx, { jobId, kind: 'system', body });
  const line = (what: string, wo: { kind: string; number: string }, at: Date, tz: string) =>
    `${what}: ${wo.kind} ${localText(at, tz)} (${wo.number})`;

  return {
    async list(q) {
      const { start, end } = zonedDayRange(q.from, q.to, await companyZone(prisma));
      const rows = await prisma.visit.findMany({
        where: {
          startsAt: { gte: start, lt: end },
          status: { not: 'CANCELLED' },
          ...(q.crewMemberId === undefined ? {} : { crewMemberIds: { has: q.crewMemberId } }),
        },
        include: VISIT_INCLUDE,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
      return withConflicts(rows);
    },

    async forWorkOrder(woId) {
      if ((await prisma.workOrder.count({ where: { id: woId } })) === 0) {
        throw new NotFoundError('Work order', woId);
      }
      return withConflicts(
        await prisma.visit.findMany({
          where: { workOrderId: woId },
          include: VISIT_INCLUDE,
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        }),
      );
    },

    async unscheduled() {
      const rows = await prisma.workOrder.findMany({
        where: {
          status: { in: [...SCHEDULABLE] },
          visits: { none: { status: { not: 'CANCELLED' } } },
        },
        include: { job: { include: { customer: true } } },
        orderBy: { number: 'asc' },
      });
      return rows.map((w) => ({
        id: w.id,
        number: w.number,
        kind: w.kind as WorkOrderKind,
        status: w.status as WorkOrderStatus,
        jobId: w.jobId,
        jobNumber: w.job.number,
        customerName: w.job.customer.name,
      }));
    },

    get: one,

    async create(woId, input) {
      const id = await prisma.$transaction(async (tx) => {
        const wo = await tx.workOrder.findUnique({ where: { id: woId } });
        if (wo === null) throw new NotFoundError('Work order', woId);
        if (!SCHEDULABLE.includes(wo.status)) throw notSchedulable();
        await checkCrew(tx, input.crewMemberIds);
        const v = await tx.visit.create({
          data: {
            ...input,
            workOrderId: woId,
            startsAt: new Date(input.startsAt),
            endsAt: new Date(input.endsAt),
          },
        });
        await seedVisitTasks(tx, v.id, { ...wo, kind: wo.kind as WorkOrderKind });
        const tz = await companyZone(tx);
        await syncScheduledFor(tx, woId, tz);
        await diary(tx, wo.jobId, line('Visit booked', wo, v.startsAt, tz));
        await reminder(tx, v);
        return v.id;
      });
      return one(id);
    },

    async update(id, { version, ...input }) {
      await prisma.$transaction(async (tx) => {
        const v = await locked(tx, id);
        if (v.version !== version) throw stale();
        const status = transition(VISIT_FLOW, v.status as VisitStatus, 'reschedule');
        if (!SCHEDULABLE.includes(v.workOrder.status)) throw notSchedulable();
        await checkCrew(tx, input.crewMemberIds);
        const startsAt = new Date(input.startsAt);
        const endsAt = new Date(input.endsAt);
        const moved =
          startsAt.getTime() !== v.startsAt.getTime() ||
          endsAt.getTime() !== v.endsAt.getTime() ||
          input.arrivalWindowMinutes !== v.arrivalWindowMinutes;
        await tx.visit.update({
          where: { id },
          data: {
            ...input,
            startsAt,
            endsAt,
            version: { increment: 1 },
            ...(startsAt.getTime() !== v.startsAt.getTime() && {
              rescheduleCount: { increment: 1 },
            }),
            // A new time asks the customer again (scheduling.md, VisitStatus).
            ...(moved
              ? { status, confirmedAt: null, changeRequest: null, changeRequestedAt: null }
              : {}),
          },
        });
        if (!moved) return;
        const tz = await companyZone(tx);
        await syncScheduledFor(tx, v.workOrderId, tz);
        await diary(tx, v.workOrder.jobId, line('Visit moved', v.workOrder, startsAt, tz));
        // Only a new start needs a new reminder: the queued one still matches otherwise.
        if (startsAt.getTime() !== v.startsAt.getTime()) await reminder(tx, { id, startsAt });
        // S7: a customer who was sent an appointment link hears about every new start.
        const linked = await tx.portalToken.count({
          where: { subjectKind: 'visit', subjectId: id, revokedAt: null },
        });
        if (linked > 0 && startsAt.getTime() !== v.startsAt.getTime()) {
          await deps.jobs.send(
            tx,
            'email.send',
            { template: 'visit.changed', visitId: id },
            { singletonKey: `visit.changed:${id}:${startsAt.toISOString()}` },
          );
        }
      });
      return one(id);
    },

    async cancel(id, version) {
      await prisma.$transaction(async (tx) => {
        const v = await locked(tx, id);
        if (v.version !== version) throw stale();
        const status = transition(VISIT_FLOW, v.status as VisitStatus, 'cancel');
        await tx.visit.update({
          where: { id },
          data: { status, cancelledAt: deps.clock(), version: { increment: 1 } },
        });
        const tz = await companyZone(tx);
        await syncScheduledFor(tx, v.workOrderId, tz);
        await diary(tx, v.workOrder.jobId, line('Visit cancelled', v.workOrder, v.startsAt, tz));
      });
      return one(id);
    },
  };
}
