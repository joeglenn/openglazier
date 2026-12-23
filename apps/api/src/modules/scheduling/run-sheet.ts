import { addDays, crewNameOrder, zonedDayRange } from '@openglazier/contracts';
import { runSheetHtml, type RunSheetVisit } from '@openglazier/documents';
import type { PrismaClient } from '@prisma/client';
import { fieldError } from '../../shared/errors.js';
import type { PdfRenderer } from '../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { companyBranding } from '../sales/index.js';
import { companyZone } from './service.js';
import { VISIT_INCLUDE, addressOf, isLive } from './visits.js';

export interface RunSheetService {
  /** The day's live visits (F10), optionally one crew member's, printed by the PDF renderer. */
  pdf(date: string, crewMemberId?: string): Promise<{ bytes: Uint8Array; filename: string }>;
}

export function createRunSheetService(deps: {
  prisma: PrismaClient;
  storage: ObjectStorage;
  pdf: PdfRenderer;
}): RunSheetService {
  const { prisma } = deps;
  return {
    async pdf(date, crewMemberId) {
      const member =
        crewMemberId === undefined
          ? null
          : await prisma.crewMember.findUnique({ where: { id: crewMemberId } });
      if (crewMemberId !== undefined && member === null) {
        throw fieldError('crewMemberId', 'Choose one of your crew members');
      }
      const { start, end } = zonedDayRange(date, addDays(date, 1), await companyZone(prisma));
      const rows = await prisma.visit.findMany({
        where: {
          startsAt: { gte: start, lt: end },
          status: { not: 'CANCELLED' },
          ...(crewMemberId === undefined ? {} : { crewMemberIds: { has: crewMemberId } }),
        },
        include: VISIT_INCLUDE,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
      const live = rows.filter(isLive);
      const [crew, items] = await Promise.all([
        prisma.crewMember.findMany({ select: { id: true, name: true } }),
        prisma.jobItem.findMany({
          where: { jobId: { in: live.map((v) => v.workOrder.jobId) } },
          orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        }),
      ]);
      const names = new Map(crew.map((c) => [c.id, c.name]));
      const visits = live.map((v): RunSheetVisit => {
        const wo = v.workOrder;
        return {
          startsAt: v.startsAt.toISOString(),
          endsAt: v.endsAt.toISOString(),
          arrivalTo: new Date(v.startsAt.getTime() + v.arrivalWindowMinutes * 60_000).toISOString(),
          kind: wo.kind as RunSheetVisit['kind'],
          workOrderNumber: wo.number,
          jobNumber: wo.job.number,
          customer: wo.job.customer.name,
          phone: wo.job.customer.phoneE164,
          address: addressOf(v),
          access: wo.job.site?.accessNotes ?? '',
          crew: v.crewMemberIds
            .map((id) => names.get(id))
            .filter((x) => x !== undefined)
            .sort(crewNameOrder.compare),
          highlight: v.highlight,
          notes: v.notes,
          // An empty jobItemIds means every item of the job (sales.md, work orders).
          items: items
            .filter(
              (i) =>
                i.jobId === wo.jobId &&
                (wo.jobItemIds.length === 0 || wo.jobItemIds.includes(i.id)),
            )
            .map((i) => i.description),
          status: v.status as RunSheetVisit['status'],
        };
      });
      const html = runSheetHtml(await companyBranding(prisma, deps.storage), {
        date,
        crew: member?.name ?? null,
        visits,
      });
      return { bytes: await deps.pdf.render(html), filename: `run-sheet-${date}.pdf` };
    },
  };
}
