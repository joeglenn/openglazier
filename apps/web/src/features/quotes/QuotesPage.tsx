import {
  QuoteFlagSchema,
  QuoteStatusSchema,
  type QuoteFlag,
  type QuoteStatus,
} from '@openglazier/contracts';
import { Group, Select, Stack, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterAnchor } from '../../RouterAnchor.js';
import { formatMoney } from '../catalog/format.js';
import { quotesQuery } from './api.js';
import { QuoteBadges } from './badges.js';

export function QuotesPage() {
  const [status, setStatus] = useState<QuoteStatus | null>(null);
  const [flag, setFlag] = useState<QuoteFlag | null>(null);
  const { data: quotes = [] } = useQuery(quotesQuery({ status, flag }));
  return (
    <Stack>
      <Title order={2}>Quotes</Title>
      <Group>
        <Select
          label="Status"
          placeholder="Any"
          clearable
          data={QuoteStatusSchema.options.map((v) => ({ value: v, label: v.toLowerCase() }))}
          value={status}
          onChange={(v) => {
            setStatus(v === null ? null : QuoteStatusSchema.parse(v));
          }}
          w={180}
        />
        <Select
          label="Needs action"
          placeholder="Any"
          clearable
          data={[
            { value: 'overdue-for-sending', label: 'Overdue for sending' },
            { value: 'follow-up-due', label: 'Follow up due' },
          ]}
          value={flag}
          onChange={(v) => {
            setFlag(v === null ? null : QuoteFlagSchema.parse(v));
          }}
          w={220}
        />
      </Group>
      {quotes.length === 0 ? (
        <Text c="dimmed">No quotes. Start one from a job.</Text>
      ) : (
        <Table.ScrollContainer minWidth={560}>
          <Table striped aria-label="Quotes">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Number</Table.Th>
                <Table.Th>Customer</Table.Th>
                <Table.Th>Job</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th ta="right">Total</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {quotes.map((q) => (
                <Table.Tr key={q.id}>
                  <Table.Td>
                    <RouterAnchor to="/quotes/$id" params={{ id: q.id }}>
                      {q.number}
                    </RouterAnchor>
                  </Table.Td>
                  <Table.Td>{q.customerName}</Table.Td>
                  <Table.Td>{q.jobTitle}</Table.Td>
                  <Table.Td>
                    <QuoteBadges status={q.status} flags={q.flags} />
                  </Table.Td>
                  <Table.Td ta="right">{q.total ? formatMoney(q.total) : '—'}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
