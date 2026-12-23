import { HardwareItemInputSchema } from '@openglazier/contracts';
import { Button, Group, Stack, TextInput, Title } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useSuspenseQuery } from '@tanstack/react-query';
import { applyFieldErrors } from '../../api/client.js';
import { catalogApi, hardwareQuery } from './api.js';
import { RowsTable, useCatalogMutation } from './RowsTable.js';

const PATH = '/catalog/hardware';

export function HardwarePage() {
  const { data: hardware } = useSuspenseQuery(hardwareQuery);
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
        ]}
      />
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
