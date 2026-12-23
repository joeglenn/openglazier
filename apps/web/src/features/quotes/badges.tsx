import type { QuoteFlag, QuoteStatus } from '@openglazier/contracts';
import { Badge, Group } from '@mantine/core';

const COLOR: Readonly<Record<QuoteStatus, string>> = {
  DRAFT: 'gray',
  SENT: 'blue',
  VIEWED: 'cyan',
  ACCEPTED: 'green',
  LOST: 'red',
  EXPIRED: 'orange',
  CANCELLED: 'cancelled',
};
const FLAG: Readonly<Record<QuoteFlag, string>> = {
  'overdue-for-sending': 'Overdue for sending',
  'follow-up-due': 'Follow up',
};

export function QuoteBadges({
  status,
  flags,
}: {
  status: QuoteStatus;
  flags: readonly QuoteFlag[];
}) {
  return (
    <Group gap={4} wrap="nowrap">
      <Badge color={COLOR[status]}>{status.toLowerCase()}</Badge>
      {flags.map((f) => (
        <Badge key={f} color="yellow" variant="light">
          {FLAG[f]}
        </Badge>
      ))}
    </Group>
  );
}
