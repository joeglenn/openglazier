import { HardwareItemInputSchema, type HardwareItem } from '@openglazier/contracts';
import { Button, Group, Modal, NumberInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, apiFetch, applyFieldErrors, errorMessage } from '../../api/client.js';
import { catalogApi, hardwareQuery } from './api.js';
import { RowsTable, useCatalogMutation } from './RowsTable.js';

const PATH = '/catalog/hardware';
const STALE = 'Changed on another device (stock was received or used). Reload and try again.';

/** On hand and reorder point, saved with the row's version: a receive or use since then is a 409. */
function StockDialog({ item, onClose }: { item: HardwareItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [onHand, setOnHand] = useState<number | string>(item.onHand);
  const [reorder, setReorder] = useState<number | string>(item.reorderPoint ?? '');
  const refetch = () => queryClient.invalidateQueries({ queryKey: ['catalog'] });
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => {
      const { id, ...row } = item;
      return apiFetch(`${PATH}/${id}`, {
        method: 'PUT',
        body: {
          ...row,
          onHand: Number(onHand),
          reorderPoint: reorder === '' ? null : Number(reorder),
        },
      });
    },
    onSuccess: async () => {
      await refetch();
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (e) => (e instanceof ApiError && e.status === 409 ? refetch() : undefined),
  });
  const stale = save.error instanceof ApiError && save.error.status === 409;
  return (
    <Modal opened onClose={onClose} title={`Stock of ${item.sku}`}>
      <Stack>
        <NumberInput label="On hand" allowDecimal={false} value={onHand} onChange={setOnHand} />
        <NumberInput
          label="Reorder at"
          description="Blank: never on the Low stock card"
          min={0}
          allowDecimal={false}
          value={reorder}
          onChange={setReorder}
        />
        {save.error && (
          <Text c="red" size="sm" role="alert">
            {stale ? STALE : errorMessage(save.error)}
          </Text>
        )}
        <Group justify="flex-end">
          {stale ? (
            <Button mih={44} variant="default" onClick={onClose}>
              Reload
            </Button>
          ) : (
            <Button
              mih={44}
              loading={save.isPending}
              onClick={() => {
                save.mutate();
              }}
            >
              Save stock
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

export function HardwarePage() {
  const { data: hardware } = useSuspenseQuery(hardwareQuery);
  const [editing, setEditing] = useState<HardwareItem | null>(null);
  const form = useForm({
    initialValues: { sku: '', name: '', finish: '' },
    validate: schemaResolver(HardwareItemInputSchema, { sync: true }),
  });
  const add = useCatalogMutation((v: typeof form.values) => catalogApi.create(PATH, v), form.reset);
  return (
    <Stack>
      <RowsTable
        label="Hardware"
        path={PATH}
        rows={hardware}
        columns={[
          ['SKU', (h) => h.sku],
          ['Name', (h) => h.name],
          ['Finish', (h) => h.finish],
          ['On hand', (h) => h.onHand],
          ['Reorder at', (h) => h.reorderPoint],
          [
            'Stock',
            (h) => (
              <Button
                variant="light"
                mih={44}
                aria-label={`Stock of ${h.sku}`}
                onClick={() => {
                  setEditing(h);
                }}
              >
                Stock
              </Button>
            ),
          ],
        ]}
      />
      {editing && (
        <StockDialog
          item={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <form
        noValidate
        onSubmit={form.onSubmit((v) => {
          add.mutate(v, { onError: (e) => applyFieldErrors(form, e) });
        })}
      >
        <Title order={3}>Add hardware</Title>
        <Group align="end">
          <TextInput label="SKU" {...form.getInputProps('sku')} />
          <TextInput label="Name" {...form.getInputProps('name')} />
          <TextInput label="Finish" {...form.getInputProps('finish')} />
          <Button type="submit" loading={add.isPending}>
            Add hardware
          </Button>
        </Group>
      </form>
    </Stack>
  );
}
