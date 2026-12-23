import type { CustomStatus } from '@openglazier/contracts';
import { Button, ColorInput, Group, NumberInput, Stack, Text, TextInput } from '@mantine/core';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { customStatusesQuery, statusesApi } from './api.js';

/** One status: edit and save, or a blank row that adds one. */
function StatusRow({ status }: { status?: CustomStatus }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(status?.name ?? '');
  const [color, setColor] = useState(status?.color ?? '#1c7ed6');
  const [sort, setSort] = useState<number | string>(status?.sort ?? 0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const done = async () => {
    if (!status) setName('');
    await queryClient.invalidateQueries({ queryKey: customStatusesQuery.queryKey });
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), color: color.toLowerCase(), sort: Number(sort) || 0 };
      return status
        ? statusesApi.update(status.id, { ...body, version: status.version })
        : statusesApi.create(body);
    },
    onSuccess: done,
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const remove = useMutation({
    mutationFn: () => statusesApi.remove(status?.id ?? ''),
    onSuccess: async () => {
      await done();
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
  const label = status ? `${status.name}: ` : 'New status: ';
  return (
    <Group align="start" wrap="wrap">
      <TextInput
        label="Name"
        aria-label={`${label}name`}
        value={name}
        error={errors['name']}
        onChange={(e) => {
          setName(e.currentTarget.value);
        }}
      />
      <ColorInput
        label="Colour"
        aria-label={`${label}colour`}
        format="hex"
        value={color}
        error={errors['color']}
        onChange={setColor}
        w={130}
      />
      <NumberInput
        label="Order"
        aria-label={`${label}order`}
        min={0}
        allowDecimal={false}
        value={sort}
        onChange={setSort}
        w={80}
      />
      <Group gap={4} mt={25}>
        <Button
          loading={save.isPending}
          onClick={() => {
            if (name.trim() === '') setErrors({ name: 'Required' });
            else save.mutate();
          }}
        >
          {status ? 'Save' : 'Add status'}
        </Button>
        {status && (
          <Button
            variant="subtle"
            color="red"
            onClick={() => {
              remove.mutate();
            }}
          >
            Delete
          </Button>
        )}
      </Group>
    </Group>
  );
}

/** Settings → Statuses: the owner's own labels; a job's automatic status stays underneath. */
export function CustomStatusesPanel() {
  const { data: statuses } = useSuspenseQuery(customStatusesQuery);
  return (
    <Stack>
      <Text c="dimmed" size="sm">
        A custom status replaces the automatic one on badges; the automatic status shows on hover.
      </Text>
      {statuses.map((s) => (
        <StatusRow key={`${s.id}-${String(s.version)}`} status={s} />
      ))}
      <StatusRow />
    </Stack>
  );
}
