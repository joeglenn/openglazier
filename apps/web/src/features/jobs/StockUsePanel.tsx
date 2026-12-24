import { Button, Card, Group, NumberInput, Select, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { NetworkError, errorMessage } from '../../api/client.js';
import { hardwareQuery } from '../catalog/api.js';
import { uuid } from '../field/uuid.js';
import { procurementApi } from '../procurement/api.js';

/** Takes catalogue hardware off stock for this job ("Put back" returns it); the diary records each. */
export function StockUsePanel({ jobId }: { jobId: string }) {
  const queryClient = useQueryClient();
  const { data: hardware = [] } = useQuery(hardwareQuery);
  const [itemId, setItemId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(1);
  // One key per submit, kept until it settles: a double click replays instead of using twice.
  const key = useRef<string | null>(null);
  const use = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (n: number) =>
      procurementApi.stockUse(
        jobId,
        { hardwareItemId: itemId ?? '', qty: n },
        (key.current ??= uuid()),
      ),
    onSettled: async (_item, err) => {
      // No answer (offline) may still have committed: the next press resends the same key.
      if (!(err instanceof NetworkError)) key.current = null;
      await Promise.all(
        [['diary'], ['catalog'], ['dashboard']].map((k) =>
          queryClient.invalidateQueries({ queryKey: k }),
        ),
      );
    },
  });
  const submit = (sign: 1 | -1) => {
    const n = Number(qty);
    if (itemId !== null && Number.isInteger(n) && n > 0) use.mutate(sign * n);
  };
  return (
    <Card withBorder component="section" aria-label="Use from stock">
      <Title order={3} mb="xs">
        Use from stock
      </Title>
      <Group align="end" wrap="wrap">
        <Select
          label="Item"
          searchable
          data={hardware.map((h) => ({
            value: h.id,
            label: `${h.sku} · ${h.name} (on hand ${String(h.onHand)})`,
          }))}
          value={itemId}
          onChange={setItemId}
          style={{ flex: '1 1 260px' }}
        />
        <NumberInput
          label="Quantity"
          min={1}
          allowDecimal={false}
          value={qty}
          onChange={setQty}
          w={100}
        />
        <Button
          mih={44}
          disabled={itemId === null}
          loading={use.isPending}
          onClick={() => {
            submit(1);
          }}
        >
          Use
        </Button>
        <Button
          mih={44}
          variant="default"
          disabled={itemId === null || use.isPending}
          onClick={() => {
            submit(-1);
          }}
        >
          Put back
        </Button>
      </Group>
      {use.error && (
        <Text c="red" size="sm" mt="xs" role="alert">
          {errorMessage(use.error)}
        </Text>
      )}
    </Card>
  );
}
