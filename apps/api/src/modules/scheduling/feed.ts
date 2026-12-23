import {
  crewNameOrder,
  zonedParts,
  type CalendarFeed,
  type CalendarFeedCreated,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../shared/errors.js';
import { baseUrl, findToken, mintToken } from '../sales/index.js';
import { icsCalendar, type IcsEvent } from './ical.js';
import { companyZone } from './service.js';
import { VISIT_INCLUDE, addressOf } from './visits.js';

const DAY_MS = 86_400_000;
// shortcut: a feed token lives 5 years; rotate it in Settings (scheduling.md).
const FEED_DAYS = 5 * 365;
const KIND = { measure: 'Measure', install: 'Install', service: 'Service' } as const;
const kindName = (k: string) => (k in KIND ? KIND[k as keyof typeof KIND] : k);

export interface FeedService {
  status(): Promise<CalendarFeed>;
  /** Revokes every live feed token and mints one for `ownerId`; the URL is shown only now. */
  rotate(origin: string, ownerId: string): Promise<CalendarFeedCreated>;
  revoke(): Promise<void>;
  ics(raw: string, origin: string): Promise<string>;
}

export function createFeedService({
  prisma,
  clock,
}: {
  prisma: PrismaClient;
  clock: () => Date;
}): FeedService {
  const live = (now: Date) => ({
    subjectKind: 'calendar',
    revokedAt: null,
    expiresAt: { gt: now },
  });

  return {
    async status() {
      const t = await prisma.portalToken.findFirst({
        where: live(clock()),
        orderBy: { createdAt: 'desc' },
      });
      return { active: t !== null, createdAt: t?.createdAt.toISOString() ?? null };
    },

    rotate: (origin, ownerId) =>
      prisma.$transaction(async (tx) => {
        const now = clock();
        await tx.portalToken.updateMany({ where: live(now), data: { revokedAt: now } });
        const { token } = await mintToken(
          tx,
          ownerId,
          now,
          'calendar',
          new Date(now.getTime() + FEED_DAYS * DAY_MS),
        );
        const url = `${await baseUrl(tx, origin)}/api/calendar/${token}`;
        return { url, webcalUrl: url.replace(/^https?:/, 'webcal:'), createdAt: now.toISOString() };
      }),

    async revoke() {
      const now = clock();
      await prisma.portalToken.updateMany({ where: live(now), data: { revokedAt: now } });
    },

    async ics(raw, origin) {
      const now = clock();
      if ((await findToken(prisma, raw, now, 'calendar')) === null) {
        throw new NotFoundError('Calendar', 'link');
      }
      const from = new Date(now.getTime() - 30 * DAY_MS);
      const rows = await prisma.visit.findMany({
        where: {
          status: { not: 'CANCELLED' },
          startsAt: { gte: from, lt: new Date(now.getTime() + 365 * DAY_MS) },
          workOrder: {
            status: { not: 'CANCELLED' },
            OR: [{ status: { not: 'COMPLETED' } }, { completedAt: { gte: from } }],
          },
        },
        include: VISIT_INCLUDE,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
      const [tz, crew, base] = await Promise.all([
        companyZone(prisma),
        prisma.crewMember.findMany({ select: { id: true, name: true } }),
        baseUrl(prisma, origin),
      ]);
      const names = new Map(crew.map((c) => [c.id, c.name]));
      const hm = (d: Date) => zonedParts(d, tz).time;
      // Privacy: the customer's name and the site address only; never their phone or email.
      const events = rows.map((v): IcsEvent => {
        const link = `${base}/schedule?visit=${v.id}`;
        const crewNames = v.crewMemberIds
          .map((id) => names.get(id))
          .filter((x) => x !== undefined)
          .sort(crewNameOrder.compare);
        const arrivalTo = new Date(v.startsAt.getTime() + v.arrivalWindowMinutes * 60_000);
        return {
          uid: `${v.id}@openglazier`,
          sequence: v.version,
          start: v.startsAt,
          end: v.endsAt,
          stamp: v.updatedAt,
          summary: [
            kindName(v.workOrder.kind),
            v.workOrder.number,
            v.workOrder.job.customer.name,
            ...(v.status === 'CHANGE_REQUESTED' ? ['CHANGE REQUESTED'] : []),
          ].join(' · '),
          location: addressOf(v),
          description: [
            crewNames.length > 0 ? `Crew: ${crewNames.join(', ')}` : '',
            v.highlight,
            v.notes,
            `Arrive ${hm(v.startsAt)}–${hm(arrivalTo)}`,
            link,
          ]
            .filter(Boolean)
            .join('\n'),
          status: v.status === 'CONFIRMED' ? 'CONFIRMED' : 'TENTATIVE',
          url: link,
        };
      });
      return icsCalendar(events, { name: 'OpenGlazier visits' });
    },
  };
}
