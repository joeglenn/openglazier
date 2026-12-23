import type { JobProgress } from '@openglazier/contracts';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';

type Ts = Date | null;
interface ProgressRow {
  job_id: string;
  created_at: Date;
  closed_at: Ts;
  quote_sent_at: Ts;
  accepted_at: Ts;
  measured_at: Ts;
  ordered_at: Ts;
  all_acknowledged_at: Ts;
  materials_ready_at: Ts;
  installed_at: Ts;
  invoiced_at: Ts;
  paid_at: Ts;
  invoice_overdue_since: Ts;
}

const iso = (d: Ts) => d?.toISOString() ?? null;

/** `v_job_progress` (Prisma does not model views) by job id; every job when `jobIds` is omitted. */
export async function jobProgress(
  db: Tx | PrismaClient,
  jobIds?: readonly string[],
): Promise<Map<string, JobProgress>> {
  const where =
    jobIds === undefined ? Prisma.empty : Prisma.sql`WHERE job_id = ANY(${[...jobIds]}::uuid[])`;
  const rows = await db.$queryRaw<ProgressRow[]>`SELECT * FROM v_job_progress ${where}`;
  return new Map(
    rows.map((r) => [
      r.job_id,
      {
        createdAt: r.created_at.toISOString(),
        closedAt: iso(r.closed_at),
        quoteSentAt: iso(r.quote_sent_at),
        acceptedAt: iso(r.accepted_at),
        measuredAt: iso(r.measured_at),
        orderedAt: iso(r.ordered_at),
        allAcknowledgedAt: iso(r.all_acknowledged_at),
        materialsReadyAt: iso(r.materials_ready_at),
        installedAt: iso(r.installed_at),
        invoicedAt: iso(r.invoiced_at),
        paidAt: iso(r.paid_at),
        invoiceOverdueSince: iso(r.invoice_overdue_since),
      },
    ]),
  );
}
