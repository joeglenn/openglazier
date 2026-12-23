import {
  FIELD_DEFAULTS,
  FieldSettingsSchema,
  addDays,
  zonedParts,
  type FieldMe,
  type FieldSettings,
  type FieldVisit,
  type Units,
  type Visit,
} from '@openglazier/contracts';
import { measureFields } from '@openglazier/core/design-engine';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { NotFoundError } from '../../shared/errors.js';
import type { Principal } from '../../shared/http/auth-hook.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import type { DesignService } from '../design/index.js';
import { taggedEntries } from '../diary/index.js';
import type { WorkOrderService } from '../sales/index.js';
import {
  VISIT_INCLUDE,
  companyZone,
  listTimeLogs,
  listVisitTasks,
  type VisitRow,
  type VisitService,
} from '../scheduling/index.js';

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
}

export function createFieldService(deps: {
  prisma: PrismaClient;
  visits: Pick<VisitService, 'list' | 'get'>;
  workOrders: Pick<WorkOrderService, 'sheet'>;
  designs: Pick<DesignService, 'get'>;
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
