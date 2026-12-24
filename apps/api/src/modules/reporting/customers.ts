import type { CustomerReport, CustomerType } from '@openglazier/contracts';
import { daysBetween, lowerMedian, ratioBp } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import { companyZone } from '../scheduling/index.js';
import { $, bp, groupBy, localDate, ymd } from './rows.js';

interface CustomerRow {
  customer_id: string;
  name: string;
  type: CustomerType;
  jobs: number;
  invoiced_jobs: number;
  first_at: Date | null;
  last_at: Date | null;
  lifetime_cents: bigint;
}
interface InvoiceRow {
  customer_id: string;
  kind: string;
  overdue_at: Date | null;
  total: bigint;
  paid: bigint;
  credited: bigint;
  issued_on: Date;
  due_on: Date | null;
  last_paid_on: Date | null;
}

const kindOf = (invoicedJobs: number): CustomerReport['customers'][number]['kind'] =>
  invoicedJobs >= 2 ? 'repeat' : invoicedJobs === 1 ? 'one-off' : 'prospect';

/** P2: every customer, lifetime: value (pre-tax), cash (tax-inclusive, net of refunds) and payment habits. */
export function createCustomerReport({
  prisma,
  clock,
}: {
  prisma: PrismaClient;
  clock: () => Date;
}) {
  return {
    async get(): Promise<CustomerReport> {
      const tz = await companyZone(prisma);
      const now = clock();
      const [customers, invoices] = await Promise.all([
        prisma.$queryRaw<CustomerRow[]>`
          SELECT c.id AS customer_id, c.name, c.type::text AS type, count(r.job_id)::int AS jobs,
            (count(r.job_id) FILTER (WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.job_id = r.job_id
               AND i.kind <> 'credit' AND i.issued_at IS NOT NULL)))::int AS invoiced_jobs,
            min(r.created_at) AS first_at, max(r.created_at) AS last_at,
            COALESCE(sum(r.invoiced_cents), 0)::bigint AS lifetime_cents
          FROM customers c LEFT JOIN v_report_jobs r ON r.customer_id = c.id
          GROUP BY c.id ORDER BY c.name, c.id`,
        prisma.$queryRaw<InvoiceRow[]>`
          SELECT b.customer_id, b.kind, b.overdue_at, b.total_cents::bigint AS total,
            b.paid_cents::bigint AS paid, b.credited_cents::bigint AS credited, i.issued_on, i.due_on,
            (SELECT max(p.received_on) FROM payments p WHERE p.invoice_id = b.invoice_id) AS last_paid_on
          FROM v_invoice_balance b JOIN invoices i ON i.id = b.invoice_id
          WHERE b.issued_at IS NOT NULL`,
      ]);

      const byCustomer = groupBy(
        invoices,
        (i) => i.customer_id,
        () => null,
      );
      const rows = customers.map((c) => {
        const mine = byCustomer.get(c.customer_id)?.rows ?? [];
        const bills = mine.filter((i) => i.kind !== 'credit');
        const balanceOf = (i: InvoiceRow) => i.total - i.paid - i.credited;
        const overdue = bills.filter(
          (i) => i.overdue_at !== null && i.overdue_at <= now && balanceOf(i) > 0n,
        );
        // Settled by a payment; one cleared by credit notes alone has no payment date to judge.
        const settled = bills.flatMap((i) =>
          balanceOf(i) <= 0n && i.last_paid_on !== null ? [{ i, last: ymd(i.last_paid_on) }] : [],
        );
        const onTime = settled.filter(({ i, last }) => i.due_on !== null && last <= ymd(i.due_on));
        const invoiced = mine.reduce((s, i) => s + i.total, 0n);
        const paid = mine.reduce((s, i) => s + i.paid, 0n);
        return {
          customerId: c.customer_id,
          name: c.name,
          type: c.type,
          jobs: c.jobs,
          invoicedJobs: c.invoiced_jobs,
          kind: kindOf(c.invoiced_jobs),
          firstJobOn: c.first_at === null ? null : localDate(c.first_at, tz),
          lastJobOn: c.last_at === null ? null : localDate(c.last_at, tz),
          lifetimeValue: $(c.lifetime_cents),
          invoiced: $(invoiced),
          paid: $(paid),
          balance: $(invoiced - paid),
          overdue: $(overdue.reduce((s, i) => s + balanceOf(i), 0n)),
          paidInvoices: settled.length,
          paidOnTime: onTime.length,
          onTimeBp: bp(ratioBp(onTime.length, settled.length)),
          medianDaysToPay: lowerMedian(
            settled.map(({ i, last }) => daysBetween(ymd(i.issued_on), last)),
          ),
        };
      });
      const count = (k: string) => rows.filter((r) => r.kind === k).length;
      return {
        customers: rows,
        summary: {
          repeat: count('repeat'),
          oneOff: count('one-off'),
          prospects: count('prospect'),
        },
      };
    },
  };
}
