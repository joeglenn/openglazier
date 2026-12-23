import {
  FIELD_DEFAULTS,
  FieldSettingsSchema,
  addDays,
  zonedParts,
  type AttachmentTag,
  type ClockIn,
  type ClockOut,
  type DesignUpdate,
  type DiaryEntry,
  type FieldDesign,
  type FieldMe,
  type FieldMeasuresWrite,
  type FieldSettings,
  type FieldVisit,
  type TimeLog,
  type Units,
  type Visit,
  type VisitDone,
  type VisitTask,
  type VisitTaskOutcome,
} from '@openglazier/contracts';
import { MeasurePathError, measureFields, withMeasures } from '@openglazier/core/design-engine';
import { formatMeasured } from '@openglazier/core/units';
import type { PrismaClient } from '@prisma/client';
import type { Actor } from '../../shared/audit.js';
import type { Tx } from '../../shared/db/prisma.js';
import { IllegalTransitionError } from '../../shared/domain/state-machine.js';
import { NotFoundError, fieldError } from '../../shared/errors.js';
import type { Principal } from '../../shared/http/auth-hook.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import type { DesignService } from '../design/index.js';
import { addEntry, readEntry, taggedEntries } from '../diary/index.js';
import { completeWorkOrderInTx, type WorkOrderService } from '../sales/index.js';
import {
  VISIT_INCLUDE,
  clockIn,
  clockOut,
  companyZone,
  listTimeLogs,
  listVisitTasks,
  markDone,
  setOutcome,
  toVisit,
  type VisitRow,
  type VisitService,
} from '../scheduling/index.js';

/** A file already stored (content-addressed) before the write's transaction. */
export interface StoredFile {
  readonly key: string;
  readonly mime: string;
  readonly bytes: number;
}

const OUTCOME_ORDER = ['complete', 'partial', 'unsuccessful'] as const;

/** instance_settings.field over the defaults (an empty object until the owner saves). */
export async function readFieldSettings(db: Tx | PrismaClient): Promise<FieldSettings> {
  const row = await db.instanceSettings.findFirst({ select: { field: true } });
  return FieldSettingsSchema.parse({ ...FIELD_DEFAULTS, ...(row?.field as object | undefined) });
}

export interface FieldService {
  me(p: Principal): Promise<FieldMe>;
  /** Visits starting on the company-local `date`, not cancelled; a device sees only its own. */
  visits(p: Principal, date: string): Promise<Visit[]>;
  /** The offline bundle: everything the crew need on site, and no money. */
  visit(p: Principal, id: string): Promise<FieldVisit>;
  /**
   * The one scope check: the visit exists and, for a device, lists its crew member and starts
   * from yesterday through today + 7 in the company zone. Anything else is the same 404.
   */
  visible(p: Principal, visitId: string, db?: Tx): Promise<VisitRow>;

  // Writes run inside idempotent()'s transaction (routes.ts), so a resend replays them.
  note(tx: Tx, p: Principal, visitId: string, body: string): Promise<DiaryEntry>;
  photo(
    tx: Tx,
    p: Principal,
    visitId: string,
    f: { file: StoredFile; body: string; attachmentTags: readonly AttachmentTag[] },
  ): Promise<DiaryEntry>;
  clockIn(tx: Tx, p: Principal, visitId: string, c: ClockIn): Promise<TimeLog>;
  clockOut(tx: Tx, p: Principal, logId: string, c: ClockOut): Promise<TimeLog>;
  outcome(tx: Tx, p: Principal, taskId: string, o: VisitTaskOutcome): Promise<VisitTask>;
  done(
    tx: Tx,
    p: Principal,
    visitId: string,
    d: VisitDone,
    signature: StoredFile | null,
    ip: string,
  ): Promise<Visit>;
  /** Site measures: idempotent by state, and written through the design's own update (field.md). */
  measures(tx: Tx, p: Principal, designId: string, w: FieldMeasuresWrite): Promise<FieldDesign>;
}

export function createFieldService(deps: {
  prisma: PrismaClient;
  visits: Pick<VisitService, 'list' | 'get'>;
  workOrders: Pick<WorkOrderService, 'sheet'>;
  designs: Pick<DesignService, 'get' | 'update'>;
  storage: ObjectStorage;
  clock: () => Date;
}): FieldService {
  const { prisma, clock } = deps;
  /** Yesterday .. today + 7, as company-local dates. */
  const window = async (db: Tx | PrismaClient) => {
    const tz = await companyZone(db);
    const today = zonedParts(clock(), tz).date;
    return { tz, first: addDays(today, -1), last: addDays(today, 7) };
  };
  const gone = (id: string) => new NotFoundError('Visit', id);
  /** An unseen visit's log or task is the same 404 as an unknown id, naming nothing else. */
  const hidden = <T>(seen: Promise<T>, entity: string, id: string) =>
    seen.catch((e: unknown) => {
      throw e instanceof NotFoundError ? new NotFoundError(entity, id) : e;
    });
  const who = (p: Principal) => (p.kind === 'owner' ? 'Owner' : p.name);
  const person = (p: Principal) => (p.kind === 'owner' ? null : p.crewMemberId);
  const tags = (visitId: string) => ['field', `visit:${visitId}`];
  const said = (p: Principal, body: string) => (body === '' ? who(p) : `${who(p)}: ${body}`);

  /** The visit whose sheet carries the design, the first one the principal can see. */
  async function designVisit(p: Principal, designId: string, tx: Tx) {
    const items = await tx.jobItem.findMany({ where: { designId } });
    for (const item of items) {
      const visits = await tx.visit.findMany({
        where: {
          workOrder: {
            jobId: item.jobId,
            OR: [{ jobItemIds: { isEmpty: true } }, { jobItemIds: { has: item.id } }],
          },
        },
        orderBy: { startsAt: 'asc' },
        select: { id: true },
      });
      for (const v of visits) {
        const seen = await visible(p, v.id, tx).catch((e: unknown) => {
          if (e instanceof NotFoundError) return null;
          throw e;
        });
        if (seen !== null) return { visit: seen, item };
      }
    }
    throw new NotFoundError('Design', designId);
  }

  const fieldDesign = (
    d: Awaited<ReturnType<DesignService['get']>>,
    item: string,
  ): FieldDesign => ({
    designId: d.id,
    version: d.version,
    name: d.name,
    item,
    moduleId: d.moduleId,
    measures: measureFields(d.input).map((m) => ({ ...m, label: m.path })),
  });

  async function visible(p: Principal, visitId: string, db: Tx | PrismaClient = prisma) {
    const r = await db.visit.findUnique({ where: { id: visitId }, include: VISIT_INCLUDE });
    if (r === null) throw gone(visitId);
    if (p.kind === 'owner') return r;
    const { tz, first, last } = await window(db);
    const day = zonedParts(r.startsAt, tz).date;
    if (!r.crewMemberIds.includes(p.crewMemberId) || day < first || day > last) throw gone(visitId);
    return r;
  }

  return {
    async me(p) {
      const [profile, settings] = await Promise.all([
        prisma.companyProfile.findFirst({ select: { timezone: true, units: true } }),
        readFieldSettings(prisma),
      ]);
      return {
        kind: p.kind,
        name: p.kind === 'owner' ? 'Owner' : p.name,
        crewMemberId: p.kind === 'owner' ? null : p.crewMemberId,
        timeZone: profile?.timezone ?? 'America/Edmonton',
        units: (profile?.units ?? 'imperial') as Units,
        stampLocation: settings.stampLocation,
      };
    },

    async visits(p, date) {
      if (p.kind === 'crew') {
        const { first, last } = await window(prisma);
        if (date < first || date > last) throw new NotFoundError('Day', date);
      }
      return deps.visits.list({
        from: date,
        to: addDays(date, 1),
        ...(p.kind === 'crew' ? { crewMemberId: p.crewMemberId } : {}),
      });
    },

    visible,

    async note(tx, p, visitId, body) {
      const r = await visible(p, visitId, tx);
      const id = await addEntry(tx, {
        jobId: r.workOrder.jobId,
        kind: 'note',
        body: said(p, body),
        tags: tags(visitId),
      });
      return readEntry(tx, deps.storage, id);
    },

    async photo(tx, p, visitId, { file, body, attachmentTags }) {
      const r = await visible(p, visitId, tx);
      const id = await addEntry(tx, {
        jobId: r.workOrder.jobId,
        kind: 'photo',
        body: said(p, body),
        tags: tags(visitId),
        attachments: [{ ...file, tags: attachmentTags }],
      });
      return readEntry(tx, deps.storage, id);
    },

    async clockIn(tx, p, visitId, c) {
      await visible(p, visitId, tx);
      const { stampLocation } = await readFieldSettings(tx);
      const where = stampLocation ? c : { ...c, lat: null, lng: null };
      return clockIn(tx, visitId, person(p), where, clock());
    },

    async clockOut(tx, p, logId, c) {
      const log = await tx.timeLog.findUnique({ where: { id: logId } });
      if (log === null) throw new NotFoundError('Time log', logId);
      await hidden(visible(p, log.visitId, tx), 'Time log', logId);
      return clockOut(tx, logId, person(p), c, clock());
    },

    async outcome(tx, p, taskId, o) {
      const task = await tx.visitTask.findUnique({ where: { id: taskId } });
      if (task === null) throw new NotFoundError('Visit task', taskId);
      const r = await hidden(visible(p, task.visitId, tx), 'Visit task', taskId);
      const saved = await setOutcome(tx, taskId, o);
      if (o.outcome !== 'complete') {
        await addEntry(tx, {
          jobId: r.workOrder.jobId,
          kind: 'system',
          body: `${who(p)}: ${task.title} — ${o.outcome}: ${o.note}`,
          tags: tags(task.visitId),
        });
      }
      return saved;
    },

    async done(tx, p, visitId, d, signature, ip) {
      const r = await visible(p, visitId, tx);
      const at = new Date(d.at);
      const result = await markDone(tx, visitId, {
        at,
        signedBy: d.signedBy,
        signatureKey: signature?.key ?? null,
      });
      if (result === 'done') {
        const wo = r.workOrder;
        if (d.completeWorkOrder) {
          if (wo.status !== 'ISSUED') {
            const why = 'Only an issued work order can be finished.';
            throw new IllegalTransitionError(wo.status, 'complete', why);
          }
          const actor: Actor = { actorId: p.kind === 'owner' ? p.userId : null, ip };
          await completeWorkOrderInTx(tx, wo.id, actor, clock());
        }
        if (d.signedBy !== null) {
          await addEntry(tx, {
            jobId: wo.jobId,
            kind: 'acceptance',
            body: `Work signed off by ${d.signedBy} (${wo.number})`,
            tags: tags(visitId),
            attachments: signature === null ? [] : [signature],
          });
        } else {
          const outcomes = await listVisitTasks(tx, visitId);
          const counts = OUTCOME_ORDER.flatMap((o) => {
            const n = outcomes.filter((t) => t.outcome === o).length;
            return n === 0 ? [] : [`${String(n)} ${o}`];
          });
          await addEntry(tx, {
            jobId: wo.jobId,
            kind: 'system',
            body: `Visit done: ${counts.join(', ')} (${wo.number})`,
            tags: tags(visitId),
          });
        }
      }
      // A done visit is history: the answer carries no conflicts (the calendar recomputes them).
      return toVisit(await visible(p, visitId, tx), []);
    },

    async measures(tx, p, designId, w) {
      const { visit, item } = await designVisit(p, designId, tx);
      const d = await deps.designs.get(designId);
      const current = new Map(measureFields(d.input).map((m) => [m.path, m]));
      const unchanged = w.measures.every((m) => {
        const c = current.get(m.path);
        return c?.valueTicks === m.valueTicks && c.accuracy === m.accuracy;
      });
      if (unchanged) return fieldDesign(d, item.description);
      let input: unknown;
      try {
        input = withMeasures(d.input, w.measures);
      } catch (e) {
        if (!(e instanceof MeasurePathError)) throw e;
        const i = w.measures.findIndex((m) => m.path === e.path);
        throw fieldError(`measures.${String(i)}.path`, 'No such measure on this design');
      }
      const updated = await deps.designs.update(
        designId,
        { version: w.version, input: input as DesignUpdate['input'] },
        p.kind === 'owner' ? p.userId : null,
      );
      const profile = await tx.companyProfile.findFirst({ select: { units: true } });
      const units = (profile?.units ?? 'imperial') as Units;
      const lines = w.measures.map(
        (m) =>
          `${m.path} ${formatMeasured(m.valueTicks, 16, units)}${m.accuracy === 'approximate' ? ' (approximate)' : ''}`,
      );
      await addEntry(tx, {
        jobId: visit.workOrder.jobId,
        kind: 'note',
        body: `${who(p)}: Site measures for ${d.name}: ${lines.join(', ')}`,
        tags: tags(visit.id),
      });
      return fieldDesign(updated, item.description);
    },

    async visit(p, id) {
      const r = await visible(p, id);
      const { job } = r.workOrder;
      const [visit, sheet, tasks, timeLogs, entries] = await Promise.all([
        deps.visits.get(id),
        deps.workOrders.sheet(r.workOrderId),
        listVisitTasks(prisma, id),
        listTimeLogs(prisma, { visitId: id }),
        taggedEntries(prisma, deps.storage, `visit:${id}`),
      ]);
      const designs = await Promise.all(
        sheet.designs.map(async ({ designId, item }) => {
          const d = await deps.designs.get(designId);
          return {
            designId,
            version: d.version,
            name: d.name,
            item,
            moduleId: d.moduleId,
            measures: measureFields(d.input).map((m) => ({ ...m, label: m.path })),
          };
        }),
      );
      return {
        visit,
        customerPhone: job.customer.phoneE164,
        accessNotes: job.site?.accessNotes ?? '',
        workOrderNotes: r.workOrder.notes,
        glass: sheet.glass,
        picking: sheet.picking,
        drawings: sheet.views,
        tasks,
        timeLogs,
        entries,
        designs,
        fetchedAt: clock().toISOString(),
      };
    },
  };
}
