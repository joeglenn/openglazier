import {
  BlockedTimeSchema,
  CrewMemberSchema,
  SCHEDULING_DEFAULTS,
  SchedulingSettingsSchema,
  compareCrew,
  zonedDayRange,
  type BlockedTime,
  type BlockedTimeInput,
  type CrewMember,
  type CrewMemberInput,
  type SchedulingSettings,
  type VisitListQuery,
} from '@openglazier/contracts';
import { Prisma, type BlockedTime as BlockRow, type PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { ConflictError, NotFoundError, fieldError } from '../../shared/errors.js';

/** The company's timezone: every local date in scheduling is in it. */
export async function companyZone(db: Tx | PrismaClient): Promise<string> {
  const p = await db.companyProfile.findFirst({ select: { timezone: true } });
  return p?.timezone ?? 'America/Edmonton';
}

export async function readSchedulingSettings(db: Tx | PrismaClient): Promise<SchedulingSettings> {
  const row = await db.instanceSettings.findFirst({ select: { scheduling: true } });
  return SchedulingSettingsSchema.parse({
    ...SCHEDULING_DEFAULTS,
    ...(row?.scheduling as object | null),
  });
}

/** A unique clash on `name` is the caller's input error (as custom statuses), not a 409. */
async function nameFree<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw fieldError('name', 'A crew member with this name exists');
    }
    throw err;
  }
}

const stale = (what: string) => new ConflictError(`${what} was changed elsewhere; reload it.`);

const blockDto = (b: BlockRow): BlockedTime =>
  BlockedTimeSchema.parse({
    ...b,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
  });

export interface SchedulingService {
  crew: {
    list(): Promise<CrewMember[]>;
    create(input: CrewMemberInput): Promise<CrewMember>;
    update(id: string, version: number, input: CrewMemberInput): Promise<CrewMember>;
  };
  blocks: {
    list(q: VisitListQuery): Promise<BlockedTime[]>;
    create(input: BlockedTimeInput): Promise<BlockedTime>;
    update(id: string, version: number, input: BlockedTimeInput): Promise<BlockedTime>;
    remove(id: string): Promise<void>;
  };
  settings(): Promise<SchedulingSettings>;
  updateSettings(s: SchedulingSettings): Promise<SchedulingSettings>;
}

export function createSchedulingService({ prisma }: { prisma: PrismaClient }): SchedulingService {
  const crewOf = (id: string) =>
    prisma.crewMember.findUnique({ where: { id } }).then((c) => {
      if (c === null) throw new NotFoundError('Crew member', id);
      return CrewMemberSchema.parse(c);
    });
  const checkCrew = async (id: string | null) => {
    if (id !== null && (await prisma.crewMember.count({ where: { id } })) === 0) {
      throw fieldError('crewMemberId', 'Choose one of your crew members');
    }
  };
  const blockOf = async (id: string) => {
    const b = await prisma.blockedTime.findUnique({ where: { id } });
    if (b === null) throw new NotFoundError('Blocked time', id);
    return b;
  };

  return {
    crew: {
      // Sorted here, not in SQL: Postgres collation depends on the server's locale.
      list: async () =>
        (await prisma.crewMember.findMany())
          .map((c) => CrewMemberSchema.parse(c))
          .sort(compareCrew),
      create: async (input) =>
        CrewMemberSchema.parse(await nameFree(prisma.crewMember.create({ data: input }))),
      async update(id, version, input) {
        const { count } = await nameFree(
          prisma.crewMember.updateMany({
            where: { id, version },
            data: { ...input, version: { increment: 1 } },
          }),
        );
        const c = await crewOf(id);
        if (count === 0) throw stale('This crew member');
        return c;
      },
    },
    blocks: {
      async list(q) {
        const { start, end } = zonedDayRange(q.from, q.to, await companyZone(prisma));
        const rows = await prisma.blockedTime.findMany({
          where: {
            startsAt: { lt: end },
            endsAt: { gt: start },
            ...(q.crewMemberId === undefined
              ? {}
              : { OR: [{ crewMemberId: q.crewMemberId }, { crewMemberId: null }] }),
          },
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        });
        return rows.map(blockDto);
      },
      async create(input) {
        await checkCrew(input.crewMemberId);
        return blockDto(await prisma.blockedTime.create({ data: input }));
      },
      async update(id, version, input) {
        await blockOf(id);
        await checkCrew(input.crewMemberId);
        const { count } = await prisma.blockedTime.updateMany({
          where: { id, version },
          data: { ...input, version: { increment: 1 } },
        });
        if (count === 0) throw stale('This blocked time');
        return blockDto(await blockOf(id));
      },
      async remove(id) {
        const { count } = await prisma.blockedTime.deleteMany({ where: { id } });
        if (count === 0) throw new NotFoundError('Blocked time', id);
      },
    },
    settings: () => readSchedulingSettings(prisma),
    async updateSettings(s) {
      const { id } = await prisma.instanceSettings.findFirstOrThrow({ select: { id: true } });
      await prisma.instanceSettings.update({ where: { id }, data: { scheduling: s } });
      return readSchedulingSettings(prisma);
    },
  };
}
