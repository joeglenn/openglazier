import {
  REWORK_FAULTS,
  type JobCosting,
  type PoStatus,
  type Rework,
  type ReworkFault,
  type ReworkInput,
  type ReworkList,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { marginBp } from '@openglazier/pricing';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Actor } from '../../../shared/audit.js';
import { IllegalTransitionError } from '../../../shared/domain/state-machine.js';
import { NotFoundError, fieldError } from '../../../shared/errors.js';
import { next } from '../../account/numbering.js';
import { addEntry } from '../../diary/index.js';
import { acceptedOption } from '../../sales/application/accepted.js';
import { readQuotingSettings } from '../../sales/index.js';
import { labourMinutes } from '../../scheduling/index.js';
import { ORDERED_STATUSES } from '../domain/purchase-order.js';
import { lineTotal } from '../infrastructure/po.repo.js';

export interface ReworkService {
  rework(lineId: string, body: ReworkInput, actor: Actor): Promise<Rework>;
  list(fault: ReworkFault | undefined): Promise<ReworkList>;
  costing(jobId: string): Promise<JobCosting>;
}

const reworkDto = (r: {
  id: string;
  poLineId: string;
  fault: ReworkFault;
  reason: string;
  qty: number;
  replacementPoId: string | null;
  createdAt: Date;
}): Rework => ({ ...r, createdAt: r.createdAt.toISOString() });

const ordered = { in: [...ORDERED_STATUSES] };

export function createReworkService(prisma: PrismaClient): ReworkService {
  return {
    async rework(lineId, { fault, reason, qty }, actor) {
      const l = await prisma.poLine.findUnique({ where: { id: lineId }, include: { po: true } });
      if (l === null) throw new NotFoundError('PO line', lineId);
      if (!ORDERED_STATUSES.includes(l.po.status as PoStatus)) {
        throw new IllegalTransitionError(l.po.status, 'rework');
      }
      if (qty > l.qty) throw fieldError('qty', 'A rework cannot be more than the line ordered');
      return prisma.$transaction(async (tx) => {
        const po = await tx.purchaseOrder.create({
          data: {
            jobId: l.po.jobId,
            supplierId: l.po.supplierId,
            number: await next(tx, 'PO'),
            createdBy: actor.actorId,
            lines: {
              create: {
                kind: l.kind,
                description: `REWORK: ${l.description}`.slice(0, 500),
                qty,
                unitCostCents: l.unitCostCents,
                jobItemId: l.jobItemId,
                sku: l.sku,
                lengthTicks: l.lengthTicks,
                panel: l.panel === null ? Prisma.DbNull : (l.panel as Prisma.InputJsonValue),
                designId: l.designId,
                designResultHash: l.designResultHash,
                createdBy: actor.actorId,
              },
            },
          },
        });
        const r = await tx.rework.create({
          data: {
            poLineId: lineId,
            fault,
            reason,
            qty,
            replacementPoId: po.id,
            createdBy: actor.actorId,
          },
        });
        if (l.po.jobId !== null) {
          await addEntry(tx, {
            jobId: l.po.jobId,
            kind: 'system',
            body: `Rework of ${l.description} (fault: ${fault}): ${reason}`,
          });
        }
        return reworkDto(r);
      });
    },

    // shortcut: every rework in one list; page it when a shop has thousands.
    async list(fault) {
      const rows = await prisma.rework.findMany({
        where: fault ? { fault } : {},
        orderBy: { createdAt: 'desc' },
      });
      const counts = await prisma.rework.groupBy({ by: ['fault'], _count: { _all: true } });
      const byFault = Object.fromEntries(
        REWORK_FAULTS.map((f) => [f, counts.find((c) => c.fault === f)?._count._all ?? 0]),
      ) as ReworkList['byFault'];
      return { reworks: rows.map(reworkDto), byFault };
    },

    async costing(jobId) {
      if ((await prisma.job.count({ where: { id: jobId } })) === 0) {
        throw new NotFoundError('Job', jobId);
      }
      const accepted = await acceptedOption(prisma, jobId);
      const lines = await prisma.poLine.findMany({ where: { po: { jobId, status: ordered } } });
      const sum = (f: (l: (typeof lines)[number]) => Money) =>
        lines.reduce((s, l) => s.add(f(l)), Money.zero());
      const actual = sum((l) => lineTotal(l.receivedQty, l.actualUnitCostCents ?? l.unitCostCents));
      const minutes = await labourMinutes(prisma, jobId);
      const rate = Money.fromJSON((await readQuotingSettings(prisma)).labourRatePerHour);
      // shortcut: one rate for everyone (owner question 9); add a per-person rate if asked.
      const labour = rate.mulFrac(BigInt(minutes), 60n);
      return {
        quoted: accepted && { sell: accepted.sell.toJSON(), cost: accepted.cost.toJSON() },
        ordered: sum((l) => lineTotal(l.qty, l.unitCostCents)).toJSON(),
        actual: actual.toJSON(),
        // No margin until something is received or logged: a $0 cost would read as +100%.
        actualMarginBp:
          accepted && (lines.some((l) => l.receivedQty > 0) || minutes > 0)
            ? String(marginBp(actual.add(labour), accepted.sell))
            : null,
        labour: { minutes, cost: labour.toJSON() },
      };
    },
  };
}
