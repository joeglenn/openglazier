import type { QuoteSnapshot } from '@openglazier/contracts';
import { formatCut } from '@openglazier/core/units';
import { Card, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { formatMoney } from '../catalog/format.js';

type Option = QuoteSnapshot['options'][number];

/** The customer-facing quote, from the frozen snapshot only; every value is a text node. */
export function QuoteDocument({
  quote,
  footer,
}: {
  quote: QuoteSnapshot;
  /** Per option, e.g. the portal's "Accepted" badge. */
  footer?: (o: Option) => ReactNode;
}) {
  const { presentation: p, units } = quote;
  const dims = (l: Option['lines'][number]) =>
    l.dimensions
      .map((d) => `${formatCut(d.widthTicks, 16, units)} × ${formatCut(d.heightTicks, 16, units)}`)
      .join(', ');
  return (
    <Stack>
      {quote.coverNote !== '' && <Text style={{ whiteSpace: 'pre-wrap' }}>{quote.coverNote}</Text>}
      <SimpleGrid cols={{ base: 1, md: Math.min(quote.options.length, 3) }}>
        {quote.options.map((o) => (
          <Card key={o.id} withBorder>
            <Title order={3} size="h4" mb="xs">
              {o.label}
            </Title>
            <Table aria-label={`${o.label} lines`}>
              <Table.Tbody>
                {o.lines.map((l, i) => (
                  <Table.Tr key={i}>
                    <Table.Td>
                      <Text>{l.description}</Text>
                      {p.showDimensions && l.dimensions.length > 0 && (
                        <Text size="xs" c="dimmed">
                          {dims(l)}
                        </Text>
                      )}
                    </Table.Td>
                    {p.mode === 'itemised' && (
                      <>
                        <Table.Td ta="right">{`${l.qty} × ${formatMoney(l.unitPrice)}`}</Table.Td>
                        <Table.Td ta="right">{formatMoney(l.amount)}</Table.Td>
                      </>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Table aria-label={`${o.label} totals`} mt="xs">
              <Table.Tbody>
                <Table.Tr>
                  <Table.Td>Subtotal</Table.Td>
                  <Table.Td ta="right">{formatMoney(o.subtotal)}</Table.Td>
                </Table.Tr>
                {o.taxes.map((t) => (
                  <Table.Tr key={t.code}>
                    <Table.Td>{t.name}</Table.Td>
                    <Table.Td ta="right">{formatMoney(t.amount)}</Table.Td>
                  </Table.Tr>
                ))}
                <Table.Tr fw={700}>
                  <Table.Td>Total</Table.Td>
                  <Table.Td ta="right">{formatMoney(o.total)}</Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
            {footer?.(o)}
          </Card>
        ))}
      </SimpleGrid>
      {p.showTerms && quote.terms !== '' && (
        <div>
          <Title order={4}>Terms</Title>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {quote.terms}
          </Text>
        </div>
      )}
    </Stack>
  );
}
