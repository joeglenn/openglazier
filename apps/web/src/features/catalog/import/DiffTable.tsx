import type { PriceDiffDto } from '@openglazier/contracts';
import { Badge, Stack, Table, Text, Title } from '@mantine/core';
import { formatMoney, formatPct, lineLabel, priceLabel } from '../format.js';

const label = (key: string) => {
  const [kind = '', ...rest] = key.split(':');
  return kind === 'glass' || kind === 'hardware' || kind === 'process' || kind === 'labour'
    ? lineLabel(kind, rest.join(':'))
    : key;
};

/** The preview's price changes; suspicious rows say so in words, not only in colour. */
export function DiffTable({ diff }: { diff: PriceDiffDto }) {
  const suspicious = diff.changed.filter((c) => c.suspicious).length;
  return (
    <Stack>
      <Title order={3}>Changes against the active price book</Title>
      <Text>
        {diff.changed.length} changed ({suspicious} suspicious), {diff.added.length} new,{' '}
        {diff.removed.length} no longer on the sheet, {diff.unchanged} unchanged.
      </Text>
      {diff.changed.length > 0 && (
        <Table.ScrollContainer minWidth={560}>
          <Table striped aria-label="Changed prices">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th>Was</Table.Th>
                <Table.Th>Now</Table.Th>
                <Table.Th>Change</Table.Th>
                <Table.Th>Check</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {diff.changed.map((c) => (
                <Table.Tr
                  key={c.key}
                  {...(c.suspicious && { bg: 'var(--mantine-color-red-light)' })}
                >
                  <Table.Td>{label(c.key)}</Table.Td>
                  <Table.Td>{formatMoney(c.from)}</Table.Td>
                  <Table.Td>{formatMoney(c.to)}</Table.Td>
                  <Table.Td>{formatPct(c.pctBp)}</Table.Td>
                  <Table.Td>
                    {c.suspicious && (
                      <Badge color="red" variant="filled">
                        Suspicious change
                      </Badge>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {(
        [
          ['New lines', diff.added],
          ['Lines no longer on the sheet', diff.removed],
        ] as const
      ).map(
        ([title, lines]) =>
          lines.length > 0 && (
            <Table key={title} aria-label={title} captionSide="top">
              <Table.Caption>{title}</Table.Caption>
              <Table.Tbody>
                {lines.map((l) => (
                  <Table.Tr key={`${l.targetKind}:${l.targetKey}`}>
                    <Table.Td>{lineLabel(l.targetKind, l.targetKey)}</Table.Td>
                    <Table.Td>{priceLabel(l)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          ),
      )}
    </Stack>
  );
}
