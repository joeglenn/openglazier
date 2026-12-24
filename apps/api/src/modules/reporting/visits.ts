import type { ReportPeriod, VisitReport } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { periodOf } from './period.js';
import { localDate } from './rows.js';

interface Row {
  visit_id: string;
  job_id: string;
  job_number: string;
  kind: VisitReport['visits'][number]['kind'];
  starts_at: Date;
  crew: number;
  booked_minutes: number;
  logged_minutes: number;
  reschedule_count: number;
}

/** S10: booked vs logged time and reschedules of the done visits that start in the period. */
export function createVisitReport({ prisma }: { prisma: PrismaClient }) {
  return {
    async get(q: ReportPeriod): Promise<VisitReport> {
      const p = await periodOf(prisma, q.from, q.to);
      const rows = await prisma.$queryRaw<Row[]>`
        SELECT * FROM v_report_visits WHERE starts_at >= ${p.start} AND starts_at < ${p.end}
        ORDER BY starts_at, job_number`;
      const visits = rows.map((r) => ({
        visitId: r.visit_id,
        jobId: r.job_id,
        jobNumber: r.job_number,
        kind: r.kind,
        startsOn: localDate(r.starts_at, p.tz),
        crew: r.crew,
        bookedMinutes: r.booked_minutes,
        loggedMinutes: r.logged_minutes,
        varianceMinutes: r.logged_minutes - r.booked_minutes,
        reschedules: r.reschedule_count,
      }));
      const total = (f: (v: (typeof visits)[number]) => number) =>
        visits.reduce((s, v) => s + f(v), 0);
      return {
        visits,
        totals: {
          visits: visits.length,
          bookedMinutes: total((v) => v.bookedMinutes),
          loggedMinutes: total((v) => v.loggedMinutes),
          varianceMinutes: total((v) => v.varianceMinutes),
          reschedules: total((v) => v.reschedules),
          rescheduledVisits: visits.filter((v) => v.reschedules > 0).length,
        },
      };
    },
  };
}
