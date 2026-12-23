import { Card, Table, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { formatMoney, formatPct } from '../catalog/format.js';
import { jobCostingQuery } from '../procurement/api.js';

/** Quoted against ordered and received cost (O6). */
export function CostingPanel({ jobId }: { jobId: string }) {
  const { data: c } = useQuery(jobCostingQuery(jobId));
  if (!c) return null;
  const rows: [string, string][] = [
    ['Quoted (sell)', c.quoted ? formatMoney(c.quoted.sell) : '—'],
    ['Quoted cost', c.quoted ? formatMoney(c.quoted.cost) : '—'],
    ['Ordered', formatMoney(c.ordered)],
    ['Actual', formatMoney(c.actual)],
    ['Actual margin', c.actualMarginBp === null ? '—' : formatPct(c.actualMarginBp)],
  ];
  return (
    <Card withBorder component="section" aria-label="Costing">
      <Title order={3} mb="xs">
        Costing
      </Title>
      <Table aria-label="Costing">
        <Table.Tbody>
          {rows.map(([k, v]) => (
            <Table.Tr key={k}>
              <Table.Th>{k}</Table.Th>
              <Table.Td>{v}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Card>
  );
}
