import {
  PO_STATUSES,
  type CsvColumn,
  type PoStatus,
  type PurchaseOrderSummary,
} from '@openglazier/contracts';
import { Badge, Button, Checkbox, Group, Select, Stack, Table, Text, Title } from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { RouterAnchor } from '../../RouterAnchor.js';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { suppliersQuery } from '../catalog/api.js';
import { formatMoney } from '../catalog/format.js';
import { procurementApi, purchaseOrdersQuery } from './api.js';
import { PO_COLOR } from './PurchaseOrderPage.js';

const CSV: readonly CsvColumn<PurchaseOrderSummary>[] = [
  { header: 'Number', value: (p) => p.number },
  { header: 'Supplier', value: (p) => p.supplierName },
  { header: 'Job', value: (p) => p.jobNumber },
  { header: 'Status', value: (p) => p.status },
  { header: 'Overdue', value: (p) => p.overdue },
  { header: 'Expected', value: (p) => p.expectedAt },
  { header: 'Total', value: (p) => p.total },
];

/** A PO with no job, for shelf stock: its hardware lines take catalogue SKUs. */
function NewStockOrder({ suppliers }: { suppliers: readonly { id: string; name: string }[] }) {
  const navigate = useNavigate();
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (id: string) => procurementApi.create(id),
    onSuccess: (po) => navigate({ to: '/purchase-orders/$id', params: { id: po.id } }),
  });
  return (
    <Group align="end" wrap="wrap">
      <Select
        label="Supplier for a stock order"
        searchable
        data={suppliers.map((s) => ({ value: s.id, label: s.name }))}
        value={supplierId}
        onChange={setSupplierId}
        w={280}
      />
      <Button
        mih={44}
        disabled={supplierId === null}
        loading={create.isPending}
        onClick={() => {
          if (supplierId !== null) create.mutate(supplierId);
        }}
      >
        New stock order
      </Button>
    </Group>
  );
}

export function PurchaseOrdersPage() {
  const [status, setStatus] = useState<PoStatus | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [overdue, setOverdue] = useState(false);
  const { data: suppliers = [] } = useQuery(suppliersQuery);
  const { data: pos = [] } = useQuery(purchaseOrdersQuery({ status, supplierId, overdue }));
  return (
    <Stack>
      <Title order={2}>Purchase orders</Title>
      <NewStockOrder suppliers={suppliers} />
      <Group>
        <Select
          aria-label="Status"
          placeholder="Any status"
          clearable
          data={PO_STATUSES.map((s) => ({ value: s, label: s.toLowerCase() }))}
          value={status}
          onChange={(v) => {
            setStatus(PO_STATUSES.find((s) => s === v) ?? null);
          }}
          maw={180}
        />
        <Select
          aria-label="Supplier"
          placeholder="Any supplier"
          clearable
          searchable
          data={suppliers.map((s) => ({ value: s.id, label: s.name }))}
          value={supplierId}
          onChange={setSupplierId}
          maw={280}
        />
        <Checkbox
          label="Overdue only"
          checked={overdue}
          onChange={(e) => {
            setOverdue(e.currentTarget.checked);
          }}
        />
        <ExportCsvButton filename="purchase-orders.csv" columns={CSV} rows={pos} />
      </Group>
      {pos.length === 0 ? (
        <Text c="dimmed">No purchase orders. Start one from a job, or a stock order above.</Text>
      ) : (
        <Table.ScrollContainer minWidth={560}>
          <Table striped aria-label="Purchase orders">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Number</Table.Th>
                <Table.Th>Supplier</Table.Th>
                <Table.Th>Job</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Expected</Table.Th>
                <Table.Th>Total</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {pos.map((p) => (
                <Table.Tr key={p.id} {...(p.overdue ? { c: 'red' } : {})}>
                  <Table.Td>
                    <RouterAnchor to="/purchase-orders/$id" params={{ id: p.id }}>
                      {p.number}
                    </RouterAnchor>
                  </Table.Td>
                  <Table.Td>{p.supplierName}</Table.Td>
                  <Table.Td>{p.jobNumber ?? '—'}</Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      <Badge color={PO_COLOR[p.status]}>{p.status.toLowerCase()}</Badge>
                      {p.overdue && <Badge color="red">Overdue</Badge>}
                    </Group>
                  </Table.Td>
                  <Table.Td>{p.expectedAt ?? '—'}</Table.Td>
                  <Table.Td>{formatMoney(p.total)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
