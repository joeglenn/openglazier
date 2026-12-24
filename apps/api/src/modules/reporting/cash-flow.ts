import { addDays, zonedToUtc, type CashFlow, type CashFlowQuery } from '@openglazier/contracts';
import { daysBetween, weekStart } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { companyZone } from '../scheduling/index.js';
import { todayIn } from '../../shared/today.js';
import { $, ymd } from './rows.js';

type Item = CashFlow['items'][number];
const cents = (it: Item) => BigInt(it.amount.cents);

/** P5: expected inflows (tax-inclusive) as of `asOf`, in Monday weeks. Outflows are not modelled. */
export function createCashFlowReport({
  prisma,
  clock,
}: {
  prisma: PrismaClient;
  clock: () => Date;
}) {
  return {
    async get(q: CashFlowQuery): Promise<CashFlow> {
      const tz = await companyZone(prisma);
      const asOf = q.asOf ?? todayIn(tz, clock());
      const end = zonedToUtc(addDays(asOf, 1), '00:00', tz);
      const [invoices, accepted] = await Promise.all([
        // Balance as of asOf: payments and refunds (no surcharge) and credit notes issued by then.
        prisma.$queryRaw<
          {
            id: string;
            number: string;
            job_number: string;
            customer_name: string;
            due_on: Date | null;
            balance: bigint;
          }[]
        >`
          SELECT d.id, d.number, d.job_number, d.customer_name, d.due_on,
            (d.total_cents
              - COALESCE((SELECT sum(p.amount_cents) FROM v_billing_payments p
                          WHERE p.invoice_number = d.number AND p."on" <= ${asOf}::date), 0)
              + COALESCE((SELECT sum(c.total_cents) FROM v_billing_documents c
                          WHERE c.credited_number = d.number AND c.issued_on <= ${asOf}::date), 0)
            )::bigint AS balance
          FROM v_billing_documents d
          WHERE d.kind <> 'credit' AND d.issued_on <= ${asOf}::date`,
        // Accepted work not yet invoiced, due the earliest open install date + the customer's terms.
        prisma.$queryRaw<
          {
            job_id: string;
            number: string;
            customer_name: string;
            quote_number: string;
            remainder: bigint;
            scheduled_for: Date | null;
            terms_days: number;
          }[]
        >`
          SELECT r.job_id, r.number, r.customer_name, c.terms_days,
            (r.quoted_total_cents - COALESCE((SELECT sum(i.total_cents) FROM invoices i
               WHERE i.job_id = r.job_id AND i.kind <> 'credit' AND i.issued_at IS NOT NULL
                 AND i.issued_on <= ${asOf}::date), 0))::bigint AS remainder,
            (SELECT q.number FROM acceptances a
               JOIN quote_revisions qr ON qr.id = a.quote_revision_id JOIN quotes q ON q.id = qr.quote_id
               WHERE q.job_id = r.job_id AND q.status = 'ACCEPTED'
               ORDER BY a.accepted_at DESC LIMIT 1) AS quote_number,
            (SELECT min(w.scheduled_for) FROM work_orders w
               WHERE w.job_id = r.job_id AND w.kind = 'install'
                 AND w.status NOT IN ('CANCELLED', 'COMPLETED')) AS scheduled_for
          FROM v_report_jobs r JOIN customers c ON c.id = r.customer_id
          WHERE r.accepted_at < ${end} AND r.closed_at IS NULL`,
      ]);

      const items: Item[] = [
        ...invoices
          .filter((i) => i.balance > 0n)
          .map((i) => {
            const due = i.due_on === null ? null : ymd(i.due_on);
            return {
              kind: 'invoice' as const,
              id: i.id,
              label: i.number,
              jobNumber: i.job_number,
              customerName: i.customer_name,
              expectedOn: due,
              amount: $(i.balance),
              overdue: due !== null && due < asOf,
            };
          }),
        ...accepted
          .filter((a) => a.remainder > 0n)
          .map((a) => {
            const due =
              a.scheduled_for === null ? null : addDays(ymd(a.scheduled_for), a.terms_days);
            return {
              kind: 'accepted' as const,
              id: a.job_id,
              label: a.quote_number,
              jobNumber: a.number,
              customerName: a.customer_name,
              expectedOn: due === null || due > asOf ? due : asOf,
              amount: $(a.remainder),
              overdue: false,
            };
          }),
      ].sort(
        (a, b) =>
          (a.expectedOn ?? '\uffff').localeCompare(b.expectedOn ?? '\uffff') ||
          a.label.localeCompare(b.label),
      );

      const first = weekStart(asOf);
      const weeks = Array.from({ length: q.weeks }, (_, i) => ({
        start: addDays(first, 7 * i),
        invoices: 0n,
        accepted: 0n,
      }));
      let [overdue, later, unscheduled] = [0n, 0n, 0n];
      for (const it of items) {
        if (it.overdue) overdue += cents(it);
        else if (it.expectedOn === null) unscheduled += cents(it);
        else {
          const w = weeks[Math.floor(daysBetween(first, it.expectedOn) / 7)];
          if (w === undefined) later += cents(it);
          else w[it.kind === 'invoice' ? 'invoices' : 'accepted'] += cents(it);
        }
      }
      const total = items.reduce((s, it) => s + cents(it), 0n);

      return {
        asOf,
        overdue: $(overdue),
        weeks: weeks.map((w) => ({
          start: w.start,
          invoices: $(w.invoices),
          accepted: $(w.accepted),
          total: $(w.invoices + w.accepted),
        })),
        later: $(later),
        unscheduled: $(unscheduled),
        total: $(total),
        items,
      };
    },
  };
}
