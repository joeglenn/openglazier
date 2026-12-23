import {
  zonedParts,
  type WorkOrder,
  type WorkOrderInput,
  type WorkOrderKind,
  type WorkOrderStatus,
  type GlassRow,
  type PickingRow,
} from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import type { UnitSystem } from '@openglazier/core/units';
import { formatCut } from '@openglazier/core/units';
import { installSheetHtml, workOrderHtml } from '@openglazier/documents';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../../shared/audit.js';
import type { CpuPool } from '../../../shared/cpu/cpu-pool.js';
import { dateColumn, ymdOf, type Tx } from '../../../shared/db/prisma.js';
import { transition } from '../../../shared/domain/state-machine.js';
import { ConflictError, NotFoundError, fieldError } from '../../../shared/errors.js';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { next } from '../../account/numbering.js';
import type { DesignService } from '../../design/index.js';
import { addEntry } from '../../diary/index.js';
import { WO_FLOW, woLocked, type WorkOrderEvent } from '../domain/work-order.js';
import { companyBranding } from './links.js';

type Row = Prisma.WorkOrderGetPayload<object>;

const woDto = (w: Row): WorkOrder => ({
  id: w.id,
  version: w.version,
  jobId: w.jobId,
  number: w.number,
  kind: w.kind as WorkOrderKind,
  status: w.status as WorkOrderStatus,
  jobItemIds: w.jobItemIds,
  scheduledFor: ymdOf(w.scheduledFor),
  notes: w.notes,
  issuedAt: w.issuedAt?.toISOString() ?? null,
  completedAt: w.completedAt?.toISOString() ?? null,
});

/** scheduling.md: `scheduledFor` follows the earliest live visit's local date; a change bumps `version`. */
export async function syncScheduledFor(
  tx: Tx,
  workOrderId: string,
  timeZone: string,
): Promise<void> {
  const first = await tx.visit.findFirst({
    where: { workOrderId, status: { not: 'CANCELLED' } },
    orderBy: { startsAt: 'asc' },
    select: { startsAt: true },
  });
  const date = first === null ? null : zonedParts(first.startsAt, timeZone).date;
  const wo = await tx.workOrder.findUniqueOrThrow({ where: { id: workOrderId } });
  if (ymdOf(wo.scheduledFor) === date) return;
  await tx.workOrder.update({
    where: { id: workOrderId },
    data: { scheduledFor: dateColumn(date), version: { increment: 1 } },
  });
}

export async function listWorkOrders(db: Tx | PrismaClient, jobId: string): Promise<WorkOrder[]> {
  const rows = await db.workOrder.findMany({ where: { jobId }, orderBy: { number: 'asc' } });
  return rows.map(woDto);
}

/** Hardware summed by SKU and cut length, × each item's qty, in first-seen order. */
export function pickingList(
  designs: readonly { result: Pick<DesignResult, 'hardware'>; qty: number }[],
): { sku: string; qty: number; lengthTicks: number | null }[] {
  const rows = new Map<string, { sku: string; qty: number; lengthTicks: number | null }>();
  for (const { result, qty } of designs) {
    for (const h of result.hardware) {
      const lengthTicks = h.lengthTicks ?? null;
      const sku = h.finish === undefined ? h.sku : `${h.sku} ${h.finish}`;
      const key = `${sku}\u0000${String(lengthTicks)}`;
      const row = rows.get(key) ?? { sku, qty: 0, lengthTicks };
      row.qty += h.qty * qty;
      rows.set(key, row);
    }
  }
  return [...rows.values()];
}

/** The installation report's data: the WO PDF prints it and the field app shows it. */
export interface WorkOrderSheet {
  readonly job: {
    number: string;
    title: string;
    customer: string;
    site: string | null;
    access: string;
  };
  readonly glass: GlassRow[];
  readonly picking: PickingRow[];
  readonly views: { item: string; plan: string; elevation: string }[];
  readonly designs: { designId: string; item: string }[];
}

export interface WorkOrderService {
  create(jobId: string, input: WorkOrderInput, actorId: string): Promise<WorkOrder>;
  get(id: string): Promise<WorkOrder>;
  update(id: string, version: number, input: WorkOrderInput): Promise<WorkOrder>;
  move(id: string, version: number, ev: WorkOrderEvent, actor: Actor): Promise<WorkOrder>;
  sheet(id: string): Promise<WorkOrderSheet>;
  pdf(id: string): Promise<{ bytes: Uint8Array; filename: string }>;
  /** One design's install sheet, with the job it was last added to. */
  installSheet(designId: string): Promise<{ bytes: Uint8Array; filename: string }>;
}

const stale = () =>
  new ConflictError('This work order was changed on another device. Reload it to see the latest.');
const PAST = { issue: 'issued', complete: 'completed', cancel: 'cancelled' } as const;
const AUDITED = { issue: 'wo.issue', complete: 'wo.complete' } as const;

/** A move's diary line and audit row, and the columns it sets; the caller writes them. */
async function moved(tx: Tx, w: Row, ev: WorkOrderEvent, actor: Actor, now: Date) {
  const status = transition(WO_FLOW, w.status as WorkOrderStatus, ev);
  await addEntry(tx, {
    jobId: w.jobId,
    kind: 'system',
    body: `Work order ${w.number} ${PAST[ev]}`,
  });
  if (ev !== 'cancel') {
    await audit(tx, { action: AUDITED[ev], entity: 'work_order', entityId: w.id, ...actor });
  }
  return {
    status,
    ...(ev === 'issue' ? { issuedAt: now } : {}),
    ...(ev === 'complete' ? { completedAt: now } : {}),
  };
}

/** WorkOrderService.complete inside the caller's transaction (field Done, field.md). */
export async function completeWorkOrderInTx(
  tx: Tx,
  id: string,
  actor: Actor,
  now: Date,
): Promise<void> {
  const w = await tx.workOrder.findUnique({ where: { id } });
  if (w === null) throw new NotFoundError('Work order', id);
  const data = await moved(tx, w, 'complete', actor, now);
  // Guarded like `write`: an office move racing this one must not complete it twice.
  const { count } = await tx.workOrder.updateMany({
    where: { id, version: w.version },
    data: { ...data, version: { increment: 1 } },
  });
  if (count === 0) throw stale();
}

export function createWorkOrderService(deps: {
  prisma: PrismaClient;
  designs: Pick<DesignService, 'get'>;
  cpu: CpuPool;
  storage: ObjectStorage;
  pdf: PdfRenderer;
  units: () => Promise<UnitSystem>;
  clock: () => Date;
}): WorkOrderService {
  const { prisma, clock } = deps;
  const find = async (db: Tx | PrismaClient, id: string) => {
    const w = await db.workOrder.findUnique({ where: { id } });
    if (w === null) throw new NotFoundError('Work order', id);
    return w;
  };
  async function checkItems(tx: Tx, jobId: string, ids: readonly string[]) {
    const found = await tx.jobItem.findMany({ where: { id: { in: [...ids] }, jobId } });
    const bad = ids.findIndex((i) => !found.some((f) => f.id === i));
    if (bad >= 0) throw fieldError(`jobItemIds.${String(bad)}`, 'Choose an item of this job');
  }
  const columns = (i: WorkOrderInput) => ({ ...i, scheduledFor: dateColumn(i.scheduledFor) });

  /** A version-guarded write of one work order, with its checks, in one transaction. */
  const write = (
    id: string,
    version: number,
    change: (tx: Tx, w: Row) => Promise<Prisma.WorkOrderUncheckedUpdateManyInput>,
  ) =>
    prisma.$transaction(async (tx) => {
      const w = await find(tx, id);
      if (w.version !== version) throw stale();
      const data = await change(tx, w);
      const { count } = await tx.workOrder.updateMany({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      return woDto(await find(tx, id));
    });

  /** The installation report's data, plus what the PDF header needs. */
  async function build(id: string) {
    const w = await find(prisma, id);
    const job = await prisma.job.findUniqueOrThrow({
      where: { id: w.jobId },
      include: {
        customer: { select: { name: true } },
        site: { select: { address: true, accessNotes: true } },
      },
    });
    const items = await prisma.jobItem.findMany({
      where: { jobId: w.jobId, ...(w.jobItemIds.length > 0 ? { id: { in: w.jobItemIds } } : {}) },
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    });
    const units = await deps.units();
    const cut = (t: number) => formatCut(t, 16, units);
    const designed = await Promise.all(
      items.flatMap((i) =>
        i.designId === null
          ? []
          : [
              deps.designs
                .get(i.designId)
                .then((d) => ({ designId: d.id, item: i, result: d.result })),
            ],
      ),
    );
    const views = await Promise.all(
      designed.map(async ({ item, result }) => ({
        item: item.description,
        ...(await deps.cpu.run('svg.views', { result, units })),
      })),
    );
    const sheet: WorkOrderSheet = {
      job: {
        number: job.number,
        title: job.title,
        customer: job.customer.name,
        site: job.site?.address ?? null,
        access: job.site?.accessNotes ?? '',
      },
      glass: designed.flatMap(({ item, result }) =>
        result.panels.map((p) => ({
          item: item.description,
          panelId: p.id,
          widthTicks: p.cutSize.widthTicks,
          heightTicks: p.cutSize.heightTicks,
          glass: `${p.glass.type} ${cut(p.glass.thicknessTicks)}`,
        })),
      ),
      picking: pickingList(designed.map(({ item, result }) => ({ result, qty: item.qty }))),
      views,
      designs: designed.map(({ designId, item }) => ({ designId, item: item.description })),
    };
    return { w, units, sheet };
  }

  return {
    create: (jobId, input, actorId) =>
      prisma.$transaction(async (tx) => {
        if ((await tx.job.count({ where: { id: jobId } })) === 0) {
          throw new NotFoundError('Job', jobId);
        }
        await checkItems(tx, jobId, input.jobItemIds);
        const w = await tx.workOrder.create({
          data: { ...columns(input), jobId, number: await next(tx, 'WO'), createdBy: actorId },
        });
        return woDto(w);
      }),

    get: async (id) => woDto(await find(prisma, id)),

    update: (id, version, input) =>
      write(id, version, async (tx, w) => {
        if (w.status !== 'DRAFT') throw woLocked();
        await checkItems(tx, w.jobId, input.jobItemIds);
        return columns(input);
      }),

    move: (id, version, ev, actor) =>
      write(id, version, (tx, w) => moved(tx, w, ev, actor, clock())),

    sheet: async (id) => (await build(id)).sheet,

    async pdf(id) {
      const { w, units, sheet } = await build(id);
      const { job, glass, picking, views } = sheet;
      const html = workOrderHtml(woDto(w), await companyBranding(prisma, deps.storage), {
        job,
        units,
        glass,
        picking,
        views,
      });
      return { bytes: await deps.pdf.render(html), filename: `${w.number}.pdf` };
    },

    async installSheet(designId) {
      const d = await deps.designs.get(designId);
      const item = await prisma.jobItem.findFirst({
        where: { designId },
        orderBy: { createdAt: 'desc' },
        include: {
          job: {
            include: {
              customer: { select: { name: true } },
              site: { select: { address: true, accessNotes: true } },
            },
          },
        },
      });
      const units = await deps.units();
      const job = item?.job;
      const html = installSheetHtml(await companyBranding(prisma, deps.storage), {
        name: d.name,
        installNotes: d.installNotes,
        job: job
          ? {
              number: job.number,
              title: job.title,
              customer: job.customer.name,
              site: job.site?.address ?? null,
              access: job.site?.accessNotes ?? '',
            }
          : null,
        units,
        result: d.result,
        views: await deps.cpu.run('svg.views', { result: d.result, units }),
      });
      return { bytes: await deps.pdf.render(html), filename: `install-sheet-${d.id}.pdf` };
    },
  };
}
