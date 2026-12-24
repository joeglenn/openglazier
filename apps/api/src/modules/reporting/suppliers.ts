import type { ReportPeriod, SupplierReport } from '@openglazier/contracts';
import { daysBetween, lowerMedian, ratioBp } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { todayIn } from '../../shared/today.js';
import { periodOf } from './period.js';
import { $, bp, groupBy, localDate, ymd } from './rows.js';

interface Row {
  supplier_id: string;
  supplier_name: string;
  supplier_kind: SupplierReport['suppliers'][number]['kind'];
  lead_days: number;
  status: string;
  sent_at: Date;
  expected_at: Date | null;
  received_at: Date | null;
  ordered_cents: bigint;
  received_cents: bigint;
  variance_cents: bigint;
  reworks_supplier: number;
  reworks_me: number;
  reworks_site: number;
}

const cents = (rs: readonly Row[], f: (r: Row) => bigint) => $(rs.reduce((s, r) => s + f(r), 0n));
const count = (rs: readonly Row[], f: (r: Row) => number) => rs.reduce((s, r) => s + f(r), 0);

/** O8 / P6: supplier performance for POs sent in the period. */
export function createSupplierReport({
  prisma,
  clock,
}: {
  prisma: PrismaClient;
  clock: () => Date;
}) {
  return {
    async get(q: ReportPeriod): Promise<SupplierReport> {
      const p = await periodOf(prisma, q.from, q.to);
      const today = todayIn(p.tz, clock());
      const rows = await prisma.$queryRaw<Row[]>`
        SELECT * FROM v_report_pos WHERE sent_at >= ${p.start} AND sent_at < ${p.end}`;

      const suppliers = [
        ...groupBy(
          rows,
          (r) => r.supplier_id,
          (r) => r,
        ),
      ].map(([supplierId, { head, rows: pos }]) => {
        const received = pos.flatMap((r) =>
          r.status === 'RECEIVED' && r.received_at !== null
            ? [{ r, on: localDate(r.received_at, p.tz) }]
            : [],
        );
        const open = pos.filter((r) => r.status !== 'RECEIVED');
        // No expected date: neither on time nor late.
        const judged = received.filter(({ r }) => r.expected_at !== null);
        const onTime = judged.filter(
          ({ r, on }) => r.expected_at !== null && on <= ymd(r.expected_at),
        );
        return {
          supplierId,
          name: head.supplier_name,
          kind: head.supplier_kind,
          leadDays: head.lead_days,
          pos: pos.length,
          received: received.length,
          open: open.length,
          overdueOpen: open.filter((r) => r.expected_at !== null && ymd(r.expected_at) < today)
            .length,
          onTime: onTime.length,
          onTimeBp: bp(ratioBp(onTime.length, judged.length)),
          medianLeadDays: lowerMedian(
            received.map(({ r, on }) => daysBetween(localDate(r.sent_at, p.tz), on)),
          ),
          ordered: cents(pos, (r) => r.ordered_cents),
          receivedCost: cents(pos, (r) => r.received_cents),
          variance: cents(pos, (r) => r.variance_cents),
          reworks: {
            supplier: count(pos, (r) => r.reworks_supplier),
            me: count(pos, (r) => r.reworks_me),
            site_condition: count(pos, (r) => r.reworks_site),
          },
        };
      });
      return { suppliers: suppliers.sort((a, b) => a.name.localeCompare(b.name)) };
    },
  };
}
