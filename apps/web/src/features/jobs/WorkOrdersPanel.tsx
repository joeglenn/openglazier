import {
  WO_KINDS,
  type JobItem,
  type WorkOrder,
  type WorkOrderKindSchema,
} from '@openglazier/contracts';
import { Badge, Button, Card, Group, MultiSelect, Select, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { z } from 'zod';
import { workOrdersApi } from './api.js';
import { WriteError } from './WriteError.js';

type Kind = z.infer<typeof WorkOrderKindSchema>;
const KIND: Readonly<Record<Kind, string>> = {
  measure: 'Measure',
  install: 'Install',
  service: 'Service',
};
const STATUS_COLOR: Readonly<Record<WorkOrder['status'], string>> = {
  DRAFT: 'gray',
  ISSUED: 'blue',
  COMPLETED: 'green',
  CANCELLED: 'dark',
};
type Move = 'issue' | 'complete' | 'cancel';
const MOVES: Readonly<Record<WorkOrder['status'], readonly Move[]>> = {
  DRAFT: ['issue', 'cancel'],
  ISSUED: ['complete', 'cancel'],
  COMPLETED: [],
  CANCELLED: [],
};
const LABEL: Readonly<Record<Move, string>> = {
  issue: 'Issue',
  complete: 'Complete',
  cancel: 'Cancel',
};

export function WorkOrdersPanel({
  jobId,
  workOrders,
  items,
}: {
  jobId: string;
  workOrders: readonly WorkOrder[];
  items: readonly JobItem[];
}) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>('measure');
  const [itemIds, setItemIds] = useState<string[]>([]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['jobs', jobId] });
  const create = useMutation({
    mutationFn: () => workOrdersApi.create(jobId, { kind, jobItemIds: itemIds }),
    onSuccess: async () => {
      setItemIds([]);
      await refresh();
    },
  });
  const move = useMutation({
    meta: { inlineErrors: true },
    mutationFn: ({ w, to }: { w: WorkOrder; to: Move }) => workOrdersApi[to](w.id, w.version),
    onSuccess: refresh,
  });

  return (
    <Card withBorder component="section" aria-label="Work orders">
      <Title order={3} mb="xs">
        Work orders
      </Title>
      <WriteError
        error={move.error}
        onReload={() => {
          move.reset();
          void refresh();
        }}
      />
      <Stack gap="xs" my="xs">
        {workOrders.length === 0 && <Text c="dimmed">No work orders yet.</Text>}
        {workOrders.map((w) => (
          <Group key={w.id} justify="space-between">
            <Group gap="xs">
              <Text fw={500}>{w.number}</Text>
              <Text>{KIND[w.kind]}</Text>
              <Badge color={STATUS_COLOR[w.status]}>{w.status.toLowerCase()}</Badge>
            </Group>
            <Group gap={4}>
              {MOVES[w.status].map((to) => (
                <Button
                  key={to}
                  size="xs"
                  variant={to === 'cancel' ? 'subtle' : 'light'}
                  color={to === 'cancel' ? 'gray' : undefined}
                  onClick={() => {
                    move.mutate({ w, to });
                  }}
                >
                  {LABEL[to]}
                </Button>
              ))}
              <Button
                size="xs"
                variant="default"
                component="a"
                href={workOrdersApi.pdfUrl(w.id)}
                target="_blank"
                rel="noreferrer"
              >
                Installation report (PDF)
              </Button>
            </Group>
          </Group>
        ))}
      </Stack>
      <Group align="end">
        <Select
          label="Kind"
          allowDeselect={false}
          data={WO_KINDS.map((k) => ({ value: k, label: KIND[k] }))}
          value={kind}
          onChange={(v) => {
            if (v) setKind(v);
          }}
          maw={140}
        />
        <MultiSelect
          label="Items"
          placeholder={itemIds.length === 0 ? 'Every item' : undefined}
          data={items.map((i) => ({ value: i.id, label: i.description }))}
          value={itemIds}
          onChange={setItemIds}
          style={{ flex: 1, minWidth: 160 }}
        />
        <Button
          loading={create.isPending}
          onClick={() => {
            create.mutate();
          }}
        >
          New work order
        </Button>
      </Group>
    </Card>
  );
}
