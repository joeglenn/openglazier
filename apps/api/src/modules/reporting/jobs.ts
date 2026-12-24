import {
  jobStatus,
  type JobReport,
  type JobReportQuery,
  type LeadSource,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { labourCost, marginBp, pnlGroup, type PnlInput } from '@openglazier/pricing';
import { Prisma, type PrismaClient } from '@prisma/client';
import { jobProgress, readQuotingSettings } from '../sales/index.js';
import { periodOf } from './period.js';
import { $, bp, byLabel, groupBy, localDate, SOURCE_LABELS } from './rows.js';

interface Row {
  job_id: string;
  number: string;
  title: string;
  customer_id: string;
  customer_name: string;
  job_type: string;
  source: LeadSource | 'none';
  milestone: Date;
  quoted_sell_cents: bigint | null;
  quoted_cost_cents: bigint | null;
  quoted_glass_cents: bigint;
  quoted_hardware_cents: bigint;
  quoted_labour_cents: bigint;
  quoted_minutes: number;
  invoiced_cents: bigint;
  actual_glass_cents: bigint;
  actual_hardware_cents: bigint;
  actual_other_cents: bigint;
  received_any: boolean;
  labour_minutes: number;
}

/** `dateBy` → its v_job_progress column (a fixed list, so safe to splice into SQL). */
const MILESTONE = {
  accepted: 'accepted_at',
  installed: 'installed_at',
  invoiced: 'invoiced_at',
  paid: 'paid_at',
} as const;

const split = (glass: Money, hardware: Money, labour: Money, other: Money) => ({
  glass: $(glass),
  hardware: $(hardware),
  labour: $(labour),
  other: $(other),
  total: $(glass.add(hardware).add(labour).add(other)),
});
const marginOrNull = (cost: Money, sell: Money) => (sell.cents > 0n ? marginBp(cost, sell) : null);

/** P1 / Q16 / P8: job profit, quoted vs actual, for jobs whose `dateBy` milestone is in the period. */
export function createJobReport({ prisma }: { prisma: PrismaClient }) {
  return {
    async get(q: JobReportQuery): Promise<JobReport> {
      const p = await periodOf(prisma, q.from, q.to);
      const col = Prisma.raw(`p."${MILESTONE[q.dateBy]}"`);
      const rows = await prisma.$queryRaw<Row[]>`
        SELECT r.*, ${col} AS milestone
        FROM v_report_jobs r JOIN v_job_progress p ON p.job_id = r.job_id
        WHERE ${col} >= ${p.start} AND ${col} < ${p.end}
        ORDER BY r.number`;
      const progress = await jobProgress(
        prisma,
        rows.map((r) => r.job_id),
      );
      const rate = Money.fromJSON((await readQuotingSettings(prisma)).labourRatePerHour);

      const jobs = rows.map((r) => {
        const pr = progress.get(r.job_id);
        if (pr === undefined) throw new Error(`no progress for job ${r.job_id}`);
        const sell = Money.cents(r.quoted_sell_cents ?? 0n);
        const cost = Money.cents(r.quoted_cost_cents ?? 0n);
        const qGlass = Money.cents(r.quoted_glass_cents);
        const qHardware = Money.cents(r.quoted_hardware_cents);
        const qLabour = Money.cents(r.quoted_labour_cents);
        const invoiced = Money.cents(r.invoiced_cents);
        const aLabour = labourCost(r.labour_minutes, rate);
        const aGlass = Money.cents(r.actual_glass_cents);
        const aHardware = Money.cents(r.actual_hardware_cents);
        const aOther = Money.cents(r.actual_other_cents);
        const actualCost = aGlass.add(aHardware).add(aLabour).add(aOther);
        // Costing's rule: no actual margin until something is received or time is logged.
        const actualMargin =
          r.received_any || r.labour_minutes > 0 ? marginOrNull(actualCost, invoiced) : null;
        const pnl: PnlInput = {
          quotedSell: sell,
          quotedCost: cost,
          invoiced,
          actualCost,
          hasActual: actualMargin !== null,
          quotedMinutes: r.quoted_minutes,
          actualMinutes: r.labour_minutes,
        };
        const dto = {
          jobId: r.job_id,
          number: r.number,
          title: r.title,
          customerId: r.customer_id,
          customerName: r.customer_name,
          jobType: r.job_type,
          source: r.source,
          status: jobStatus(pr).status,
          on: localDate(r.milestone, p.tz),
          quoted: {
            sell: $(sell),
            cost: split(qGlass, qHardware, qLabour, cost.sub(qGlass).sub(qHardware).sub(qLabour)),
            minutes: r.quoted_minutes,
            marginBp: bp(marginOrNull(cost, sell)),
          },
          invoiced: $(invoiced),
          actual: {
            cost: split(aGlass, aHardware, aLabour, aOther),
            minutes: r.labour_minutes,
            marginBp: bp(actualMargin),
          },
        };
        return { r, pnl, dto };
      });

      const group = (key: string, label: string, js: typeof jobs) => {
        const g = pnlGroup(js.map((j) => j.pnl));
        return {
          key,
          label,
          jobs: g.jobs,
          marginJobs: g.marginJobs,
          quotedSell: $(g.quotedSell),
          quotedCost: $(g.quotedCost),
          quotedMarginBp: bp(g.quotedMarginBp),
          invoiced: $(g.invoiced),
          actualCost: $(g.actualCost),
          actualMarginBp: bp(g.actualMarginBp),
          quotedMinutes: g.quotedMinutes,
          actualMinutes: g.actualMinutes,
        };
      };
      const groups = (key: (r: Row) => string, label: (r: Row) => string) =>
        [
          ...groupBy(
            jobs,
            (j) => key(j.r),
            (j) => label(j.r),
          ),
        ]
          .map(([k, g]) => group(k, g.label, g.rows))
          .sort(byLabel);

      return {
        jobs: jobs.map((j) => j.dto),
        byType: groups(
          (r) => r.job_type,
          (r) => r.job_type,
        ),
        byCustomer: groups(
          (r) => r.customer_id,
          (r) => r.customer_name,
        ),
        bySource: groups(
          (r) => r.source,
          (r) => SOURCE_LABELS[r.source],
        ),
        totals: group('total', 'Total', jobs),
      };
    },
  };
}
