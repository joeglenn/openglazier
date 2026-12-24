import {
  AGING_BUCKETS,
  INVOICE_KINDS,
  INVOICE_STATUSES,
  type AgingBucket,
  type CsvColumn,
  type Invoice,
  type InvoiceKind,
  type InvoiceStatus,
} from '@openglazier/contracts';
import { agingBucket } from '@openglazier/pricing';
import {
  Button,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterAnchor } from '../../RouterAnchor.js';
import { STICKY_FIRST } from '../../sticky.js';
import { formatMoney } from '../catalog/format.js';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { agingQuery, invoicesQuery } from './api.js';
import { InvoiceBadges, KIND_LABEL, shortDate } from './InvoiceDocument.js';

const BUCKET: Readonly<Record<AgingBucket, string>> = {
  current: 'Current',
  '1-30': '1–30 days',
  '31-60': '31–60 days',
  '61-90': '61–90 days',
  '91+': '91+ days',
};

const CSV: readonly CsvColumn<Invoice>[] = [
  { header: 'Number', value: (i) => i.number },
  { header: 'Kind', value: (i) => i.kind },
  { header: 'Job', value: (i) => i.jobNumber },
  { header: 'Customer', value: (i) => i.customerName },
  { header: 'Status', value: (i) => i.status },
  { header: 'Overdue', value: (i) => i.overdue },
  { header: 'Due', value: (i) => i.dueOn },
  { header: 'Total', value: (i) => i.totals.total },
  { header: 'Balance', value: (i) => (i.kind === 'credit' ? null : i.balance) },
];
const AGING_CSV: readonly CsvColumn<readonly [AgingBucket, { cents: string }]>[] = [
  { header: 'Bucket', value: ([b]) => b },
  { header: 'Total', value: ([, total]) => total },
];

/** Receivables by days past due; a bucket is a toggle that filters the list. */
function AgingSummary({
  value,
  onChange,
}: {
  value: AgingBucket | null;
  onChange: (b: AgingBucket | null) => void;
}) {
  const { data: aging } = useQuery(agingQuery);
  if (!aging) return null;
  return (
    <>
      <Group>
        <ExportCsvButton
          filename={`aging-${aging.asOf}.csv`}
          columns={AGING_CSV}
          rows={AGING_BUCKETS.map((b) => [b, aging.totals[b]] as const)}
          name="Aging"
        />
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="xs" aria-label="Aging">
        {AGING_BUCKETS.map((b) => (
          <UnstyledButton
            key={b}
            aria-pressed={value === b}
            onClick={() => {
              onChange(value === b ? null : b);
            }}
            p="xs"
            mih={44}
            style={{
              border: '1px solid var(--mantine-color-default-border)',
              borderRadius: 'var(--mantine-radius-sm)',
              background: value === b ? 'var(--mantine-color-default-hover)' : undefined,
            }}
          >
            <Text size="sm" c="dimmed">
              {BUCKET[b]}
            </Text>
            <Text fw={700}>{formatMoney(aging.totals[b])}</Text>
          </UnstyledButton>
        ))}
      </SimpleGrid>
    </>
  );
}

const STATUS_LABEL: Readonly<Record<InvoiceStatus, string>> = {
  DRAFT: 'Draft',
  OPEN: 'Open',
  PARTIAL: 'Partial',
  PAID: 'Paid',
  CREDITED: 'Credited',
  ISSUED: 'Issued (credit notes)',
};

export function InvoicesPage() {
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [kind, setKind] = useState<InvoiceKind | ''>('');
  const [bucket, setBucket] = useState<AgingBucket | null>(null);
  const { data: aging } = useQuery(agingQuery);
  const { data: invoices = [] } = useQuery(
    invoicesQuery({ ...(status ? { status } : {}), ...(kind ? { kind } : {}) }),
  );
  const shown =
    bucket === null || !aging
      ? invoices
      : invoices.filter(
          (i) =>
            i.kind !== 'credit' &&
            i.dueOn !== null &&
            BigInt(i.balance.cents) > 0n &&
            agingBucket(i.dueOn, aging.asOf) === bucket,
        );
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Invoices</Title>
        <RouterAnchor
          to="/accountant-export"
          display="inline-flex"
          mih={44}
          style={{ alignItems: 'center' }}
        >
          Accountant export
        </RouterAnchor>
      </Group>
      <AgingSummary value={bucket} onChange={setBucket} />
      <Group grow align="end">
        <NativeSelect
          label="Status"
          value={status}
          data={[
            { value: '', label: 'Any status' },
            ...INVOICE_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
          ]}
          onChange={(e) => {
            setStatus(e.currentTarget.value as InvoiceStatus | '');
          }}
        />
        <NativeSelect
          label="Kind"
          value={kind}
          data={[
            { value: '', label: 'Any kind' },
            ...INVOICE_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })),
          ]}
          onChange={(e) => {
            setKind(e.currentTarget.value as InvoiceKind | '');
          }}
        />
        <ExportCsvButton filename="invoices.csv" columns={CSV} rows={shown} name="Invoices" />
      </Group>
      {bucket !== null && (
        <Button
          variant="subtle"
          size="lg"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setBucket(null);
          }}
        >
          {`Showing ${BUCKET[bucket]} only · show all`}
        </Button>
      )}
      {shown.length === 0 ? (
        <Text c="dimmed">No invoices match.</Text>
      ) : (
        <Table.ScrollContainer minWidth={760} scrollAreaProps={{ type: 'auto' }}>
          <Table aria-label="Invoices list" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th style={STICKY_FIRST}>Number</Table.Th>
                <Table.Th>Customer</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Due</Table.Th>
                <Table.Th ta="right">Total</Table.Th>
                <Table.Th ta="right">Balance</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shown.map((i) => (
                <Table.Tr key={i.id}>
                  <Table.Td style={STICKY_FIRST}>
                    <RouterAnchor to="/invoices/$id" params={{ id: i.id }}>
                      {i.number ?? 'Draft'}
                    </RouterAnchor>
                    <Text size="xs" c="dimmed">
                      {`${KIND_LABEL[i.kind]} · ${i.jobNumber}`}
                    </Text>
                  </Table.Td>
                  <Table.Td>{i.customerName}</Table.Td>
                  <Table.Td>
                    <InvoiceBadges i={i} />
                  </Table.Td>
                  <Table.Td>{i.dueOn ? shortDate(i.dueOn) : '—'}</Table.Td>
                  <Table.Td ta="right">{formatMoney(i.totals.total)}</Table.Td>
                  <Table.Td ta="right">
                    {i.kind === 'credit' ? '—' : formatMoney(i.balance)}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
