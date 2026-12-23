import type { PoLineKind, PurchaseOrderSummary } from '@openglazier/contracts';
import { Badge, Button, Card, Checkbox, Group, Select, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { RouterAnchor } from '../../RouterAnchor.js';
import { suppliersQuery } from '../catalog/api.js';
import { formatMoney } from '../catalog/format.js';
import { procurementApi } from '../procurement/api.js';

/** The job's POs, and "New PO" from its accepted quote (or every item on an ad-hoc job). */
export function PurchaseOrdersPanel({
  jobId,
  purchaseOrders,
}: {
  jobId: string;
  purchaseOrders: readonly PurchaseOrderSummary[];
}) {
  const navigate = useNavigate();
  const { data: suppliers = [] } = useQuery(suppliersQuery);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [kinds, setKinds] = useState<string[]>(['glass', 'hardware']);
  const [error, setError] = useState<string | undefined>();
  const create = useMutation({
    mutationFn: () =>
      procurementApi.createFromJob(jobId, {
        supplierId: supplierId ?? '',
        kinds: kinds.filter((k): k is PoLineKind => k === 'glass' || k === 'hardware'),
      }),
    onSuccess: (po) => navigate({ to: '/purchase-orders/$id', params: { id: po.id } }),
  });
  return (
    <Card withBorder component="section" aria-label="Purchase orders">
      <Title order={3} mb="xs">
        Purchase orders
      </Title>
      <Stack gap="xs" mb="xs">
        {purchaseOrders.length === 0 && <Text c="dimmed">Nothing ordered yet.</Text>}
        {purchaseOrders.map((p) => (
          <Group key={p.id} justify="space-between">
            <RouterAnchor to="/purchase-orders/$id" params={{ id: p.id }}>
              {`${p.number} · ${p.supplierName}`}
            </RouterAnchor>
            <Group gap={4}>
              <Badge variant="light">{p.status.toLowerCase()}</Badge>
              {p.overdue && <Badge color="red">Overdue</Badge>}
            </Group>
            <Text>{formatMoney(p.total)}</Text>
          </Group>
        ))}
      </Stack>
      <Group align="end">
        <Select
          label="Supplier"
          searchable
          data={suppliers.map((s) => ({ value: s.id, label: s.name }))}
          value={supplierId}
          error={error}
          onChange={setSupplierId}
          style={{ flex: 1, minWidth: 200 }}
        />
        <Checkbox.Group aria-label="Lines" value={kinds} onChange={setKinds}>
          <Group gap="xs" mb={8}>
            <Checkbox value="glass" label="Glass" />
            <Checkbox value="hardware" label="Hardware" />
          </Group>
        </Checkbox.Group>
        <Button
          loading={create.isPending}
          onClick={() => {
            setError(supplierId === null ? 'Pick a supplier' : undefined);
            if (supplierId !== null) create.mutate();
          }}
        >
          New PO
        </Button>
      </Group>
    </Card>
  );
}
