import type { JobAutoStatus, JobStatusView } from '@openglazier/contracts';
import { Badge } from '@mantine/core';

export const AUTO_LABEL: Readonly<Record<JobAutoStatus, string>> = {
  NEW: 'New',
  QUOTED: 'Quoted',
  ACCEPTED: 'Accepted',
  MEASURED: 'Measured',
  ORDERED: 'Ordered',
  AWAITING_DELIVERY: 'Awaiting delivery',
  AWAITING_INSTALL: 'Awaiting install',
  AWAITING_INVOICE: 'Awaiting invoice',
  INVOICED: 'Invoiced',
  PAID: 'Paid',
  INVOICE_OVERDUE: 'Invoice overdue',
  CLOSED: 'Closed',
};

export const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

/** The owner's custom status (name and colour) when set, else the automatic one; the title says since when. */
export function StatusBadge({ status }: { status: JobStatusView }) {
  const since = `since ${day(status.since)}`;
  return status.custom ? (
    <Badge color={status.custom.color} title={`${AUTO_LABEL[status.auto]} ${since}`}>
      {status.custom.name}
    </Badge>
  ) : (
    <Badge variant="light" title={since}>
      {AUTO_LABEL[status.auto]}
    </Badge>
  );
}
