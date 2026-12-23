import type {
  AppointmentChange,
  AppointmentConfirm,
  AppointmentLink,
  PortalAppointment,
  VisitStatus,
  WorkOrderKind,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { IllegalTransitionError, transition } from '../../shared/domain/state-machine.js';
import { DomainError, NotFoundError } from '../../shared/errors.js';
import type { JobQueue } from '../../shared/jobs/job-queue.js';
import { addEntry } from '../diary/index.js';
import { baseUrl, findToken, mintToken } from '../sales/index.js';
import { companyZone } from './service.js';
import {
  VISIT_FLOW,
  VISIT_INCLUDE,
  addressOf,
  isLive,
  localText,
  type VisitEvent,
  type VisitRow,
} from './visits.js';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** The customer confirmed a start the owner has since moved; nothing changed. */
export class AppointmentChangedError extends DomainError {
  override readonly status = 409;

  constructor() {
    super(
      'APPOINTMENT_CHANGED',
      'This appointment has moved. Reload the page to see the new time.',
    );
  }
}

/** One answer for every bad link, so a guess learns nothing (spec §6 item 5). */
const badLink = () => new NotFoundError('Appointment', 'link');

export interface AppointmentService {
  link(visitId: string, origin: string): Promise<AppointmentLink>;
  view(raw: string): Promise<PortalAppointment>;
  confirm(raw: string, body: AppointmentConfirm): Promise<PortalAppointment>;
  requestChange(raw: string, body: AppointmentChange): Promise<PortalAppointment>;
}

export function createAppointmentService(deps: {
  prisma: PrismaClient;
  jobs: JobQueue;
  clock: () => Date;
}): AppointmentService {
  const { prisma, jobs, clock } = deps;

  async function page(db: Tx | PrismaClient, v: VisitRow): Promise<PortalAppointment> {
    const p = await db.companyProfile.findFirst();
    return {
      company: { name: p?.name ?? null, phone: p?.phone ?? null, email: p?.email ?? null },
      kind: v.workOrder.kind as WorkOrderKind,
      status: v.status as VisitStatus,
      timeZone: p?.timezone ?? 'America/Edmonton',
      startsAt: v.startsAt.toISOString(),
      endsAt: v.endsAt.toISOString(),
      arrivalFrom: v.startsAt.toISOString(),
      arrivalTo: new Date(v.startsAt.getTime() + v.arrivalWindowMinutes * MINUTE_MS).toISOString(),
      siteAddress: addressOf(v),
      workOrderNumber: v.workOrder.number,
      confirmedAt: v.confirmedAt?.toISOString() ?? null,
      changeRequestedAt: v.changeRequestedAt?.toISOString() ?? null,
    };
  }

  /** Opens the link inside `tx` with the visit row locked, so racing answers run one by one. */
  async function opened(tx: Tx, raw: string, ev: VisitEvent) {
    const tok = await findToken(tx, raw, clock(), 'visit');
    if (tok === null) throw badLink();
    await tx.$queryRaw`SELECT 1 FROM visits WHERE id = ${tok.subjectId}::uuid FOR UPDATE`;
    const v = await tx.visit.findUnique({ where: { id: tok.subjectId }, include: VISIT_INCLUDE });
    if (v === null) throw badLink();
    const next = transition(VISIT_FLOW, v.status as VisitStatus, ev);
    // A completed or cancelled work order takes no answers either.
    if (!isLive(v)) throw new IllegalTransitionError(v.status, ev);
    return { v, next };
  }

  const reload = (tx: Tx, id: string) =>
    tx.visit.findUniqueOrThrow({ where: { id }, include: VISIT_INCLUDE });

  return {
    link: (visitId, origin) =>
      prisma.$transaction(async (tx) => {
        const v = await tx.visit.findUnique({ where: { id: visitId } });
        if (v === null) throw new NotFoundError('Visit', visitId);
        if (v.status === 'CANCELLED') throw new IllegalTransitionError(v.status, 'link');
        const { token, expiresAt } = await mintToken(
          tx,
          visitId,
          clock(),
          'visit',
          new Date(v.endsAt.getTime() + 30 * DAY_MS),
        );
        await jobs.send(tx, 'email.send', { template: 'visit.appointment', visitId });
        return {
          url: `${await baseUrl(tx, origin)}/a/${token}`,
          expiresAt: expiresAt.toISOString(),
        };
      }),

    async view(raw) {
      const tok = await findToken(prisma, raw, clock(), 'visit');
      const v =
        tok &&
        (await prisma.visit.findUnique({ where: { id: tok.subjectId }, include: VISIT_INCLUDE }));
      if (!v) throw badLink();
      return page(prisma, v);
    },

    confirm: (raw, body) =>
      prisma.$transaction(async (tx) => {
        const { v, next } = await opened(tx, raw, 'confirm');
        if (Date.parse(body.startsAt) !== v.startsAt.getTime()) throw new AppointmentChangedError();
        if (v.status === next) return page(tx, v); // a replay changes nothing
        await tx.visit.update({
          where: { id: v.id },
          data: { status: next, confirmedAt: clock(), version: { increment: 1 } },
        });
        const when = localText(v.startsAt, await companyZone(tx));
        await addEntry(tx, {
          jobId: v.workOrder.jobId,
          kind: 'system',
          body: `Customer confirmed the ${v.workOrder.kind} on ${when}`,
        });
        await jobs.send(tx, 'email.send', { template: 'visit.confirmed', visitId: v.id });
        return page(tx, await reload(tx, v.id));
      }),

    requestChange: (raw, { message }) =>
      prisma.$transaction(async (tx) => {
        const { v, next } = await opened(tx, raw, 'request-change');
        await tx.visit.update({
          where: { id: v.id },
          data: {
            status: next,
            changeRequest: message,
            changeRequestedAt: clock(),
            version: { increment: 1 },
          },
        });
        // Pinned, so it stays on top of the job until the owner deals with it (G2).
        await addEntry(tx, {
          jobId: v.workOrder.jobId,
          kind: 'note',
          body: `Customer asked to change the ${v.workOrder.kind}: ${message}`,
          pinned: true,
          tags: ['customer-question'],
        });
        await jobs.send(tx, 'email.send', { template: 'visit.change-requested', visitId: v.id });
        return page(tx, await reload(tx, v.id));
      }),
  };
}
