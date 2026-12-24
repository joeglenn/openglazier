import {
  addDays,
  type LeadSource,
  type QuoteReport,
  type QuoteStatus,
  type ReportPeriod,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { daysBetween, lowerMedian, ratioBp } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { periodOf } from './period.js';
import { $, bp, byLabel, groupBy, localDate, SOURCE_LABELS, ymd } from './rows.js';

interface Row {
  quote_id: string;
  number: string;
  job_id: string;
  job_number: string;
  customer_name: string;
  status: QuoteStatus;
  sent_at: Date;
  lost_reason: string | null;
  job_type: string;
  source: LeadSource | 'none';
  enquiry_at: Date;
  accepted_at: Date | null;
  first_for_job: boolean;
  value_cents: bigint;
}

type Bucket = 'won' | 'lost' | 'expired' | 'cancelled' | 'open';
// A sent quote back in DRAFT is being revised: still open.
const BUCKET: Record<QuoteStatus, Bucket> = {
  DRAFT: 'open',
  SENT: 'open',
  VIEWED: 'open',
  ACCEPTED: 'won',
  LOST: 'lost',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
};

const sum = (cs: readonly bigint[]) => cs.reduce((a, c) => a + c, 0n);
const month = (date: string) => date.slice(0, 7);
const maxZero = (c: bigint) => (c > 0n ? c : 0n);

/** Q16 win/loss and turnaround, P4 forecast and seasonality, for quotes sent in the period. */
export function createQuoteReport({ prisma }: { prisma: PrismaClient }) {
  return {
    async get(q: ReportPeriod): Promise<QuoteReport> {
      const p = await periodOf(prisma, q.from, q.to);
      const [rows, accepted, documents, payments, jobs, pipeline] = await Promise.all([
        prisma.$queryRaw<Row[]>`
          SELECT * FROM v_report_quotes WHERE sent_at >= ${p.start} AND sent_at < ${p.end}
          ORDER BY sent_at, number`,
        prisma.$queryRaw<{ accepted_at: Date; value_cents: bigint }[]>`
          SELECT accepted_at, value_cents FROM v_report_quotes
          WHERE status = 'ACCEPTED' AND accepted_at >= ${p.start} AND accepted_at < ${p.end}`,
        prisma.$queryRaw<{ issued_on: Date; subtotal_cents: bigint }[]>`
          SELECT issued_on, subtotal_cents FROM v_billing_documents
          WHERE issued_on BETWEEN ${q.from}::date AND ${q.to}::date`,
        prisma.$queryRaw<{ on: Date; amount_cents: bigint; surcharge_cents: bigint }[]>`
          SELECT "on", amount_cents, surcharge_cents FROM v_billing_payments
          WHERE "on" BETWEEN ${q.from}::date AND ${q.to}::date`,
        // shortcut: backlog and pipeline use today's billing and statuses cut at the period's end, so a
        // past period's forecast moves once its jobs are invoiced or its quotes settle; exact for a
        // period ending today (the default). Upgrade with as-of subqueries if past forecasts matter.
        prisma.$queryRaw<{ quoted_sell_cents: bigint; billed_subtotal_cents: bigint }[]>`
          SELECT quoted_sell_cents, billed_subtotal_cents FROM v_report_jobs
          WHERE accepted_at < ${p.end} AND closed_at IS NULL`,
        prisma.$queryRaw<{ value_cents: bigint }[]>`
          SELECT value_cents FROM v_report_quotes
          WHERE status IN ('SENT', 'VIEWED') AND sent_at < ${p.end}
            AND (expires_at IS NULL OR expires_at >= ${p.end})`,
      ]);

      const quotes = rows.map((r) => {
        const sentOn = localDate(r.sent_at, p.tz);
        const acceptedOn = r.accepted_at === null ? null : localDate(r.accepted_at, p.tz);
        return {
          quoteId: r.quote_id,
          number: r.number,
          jobId: r.job_id,
          jobNumber: r.job_number,
          customerName: r.customer_name,
          jobType: r.job_type,
          source: r.source,
          status: r.status,
          sentOn,
          acceptedOn,
          value: $(r.value_cents),
          lostReason: r.lost_reason,
          enquiryToSentDays: r.first_for_job
            ? daysBetween(localDate(r.enquiry_at, p.tz), sentOn)
            : null,
          sentToAcceptedDays: acceptedOn === null ? null : daysBetween(sentOn, acceptedOn),
        };
      });

      const outcome = (key: string, label: string, rs: readonly Row[]) => {
        const of = (...bs: Bucket[]) => rs.filter((r) => bs.includes(BUCKET[r.status]));
        const value = (...bs: Bucket[]) => $(sum(of(...bs).map((r) => r.value_cents)));
        const [won, lost, expired] = [of('won').length, of('lost').length, of('expired').length];
        return {
          key,
          label,
          sent: rs.length,
          won,
          lost,
          expired,
          cancelled: of('cancelled').length,
          open: of('open').length,
          wonValue: value('won'),
          lostValue: value('lost', 'expired'),
          openValue: value('open'),
          winRateBp: bp(ratioBp(won, won + lost + expired)),
        };
      };
      const groups = (key: (r: Row) => string, label: (r: Row) => string) =>
        [...groupBy(rows, key, label)].map(([k, g]) => outcome(k, g.head, g.rows)).sort(byLabel);
      const summary = outcome('total', 'Total', rows);

      const months: string[] = [];
      for (let d = `${month(q.from)}-01`; d <= q.to; d = `${month(addDays(d, 32))}-01`) {
        months.push(month(d));
      }
      const inMonth = <T>(xs: readonly T[], m: string, date: (x: T) => string) =>
        xs.filter((x) => month(date(x)) === m);

      const backlog = Money.cents(
        sum(jobs.map((j) => maxZero(j.quoted_sell_cents - j.billed_subtotal_cents))),
      );
      const open = Money.cents(sum(pipeline.map((r) => r.value_cents)));
      const weighted =
        summary.winRateBp === null ? Money.zero() : open.mulBp(BigInt(summary.winRateBp));

      return {
        quotes,
        summary: {
          ...summary,
          medianEnquiryToSentDays: lowerMedian(
            quotes.flatMap((x) => (x.enquiryToSentDays === null ? [] : [x.enquiryToSentDays])),
          ),
          medianSentToAcceptedDays: lowerMedian(
            quotes.flatMap((x) => (x.sentToAcceptedDays === null ? [] : [x.sentToAcceptedDays])),
          ),
        },
        byType: groups(
          (r) => r.job_type,
          (r) => r.job_type,
        ),
        bySource: groups(
          (r) => r.source,
          (r) => SOURCE_LABELS[r.source],
        ),
        months: months.map((m) => {
          const sent = inMonth(quotes, m, (x) => x.sentOn);
          const won = inMonth(accepted, m, (x) => localDate(x.accepted_at, p.tz));
          const paid = inMonth(payments, m, (x) => ymd(x.on));
          return {
            month: m,
            quotesSent: sent.length,
            quotedValue: $(sum(sent.map((x) => BigInt(x.value.cents)))),
            won: won.length,
            wonValue: $(sum(won.map((x) => x.value_cents))),
            invoiced: $(
              sum(inMonth(documents, m, (x) => ymd(x.issued_on)).map((x) => x.subtotal_cents)),
            ),
            received: $(sum(paid.map((x) => x.amount_cents))),
            surcharges: $(sum(paid.map((x) => x.surcharge_cents))),
          };
        }),
        forecast: {
          asOf: q.to,
          backlog: $(backlog),
          openPipeline: $(open),
          winRateBp: summary.winRateBp,
          weightedPipeline: $(weighted),
          total: $(backlog.add(weighted)),
        },
      };
    },
  };
}
