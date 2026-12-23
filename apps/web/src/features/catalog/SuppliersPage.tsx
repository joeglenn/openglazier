import {
  SupplierInputSchema,
  SupplierKindSchema,
  type SupplierInput,
} from '@openglazier/contracts';
import { Button, Group, NumberInput, Select, Stack, TextInput, Title } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useSuspenseQuery } from '@tanstack/react-query';
import { applyFieldErrors } from '../../api/client.js';
import { catalogApi, suppliersQuery } from './api.js';
import { RowsTable, useCatalogMutation } from './RowsTable.js';

const PATH = '/catalog/suppliers';

export function SuppliersPage() {
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const form = useForm<SupplierInput>({
    initialValues: { name: '', kind: 'glass', leadDays: 0 },
    validate: schemaResolver(SupplierInputSchema, { sync: true }),
  });
  const add = useCatalogMutation((v: SupplierInput) => catalogApi.create(PATH, v), form.reset);
  return (
    <Stack>
      <RowsTable
        label="Suppliers"
        path={PATH}
        rows={suppliers}
        columns={[
          ['Name', (s) => s.name],
          ['Supplies', (s) => s.kind],
          ['Lead time (days)', (s) => s.leadDays],
          ['Order email', (s) => s.emailOrders ?? '—'],
        ]}
      />
      <form
        noValidate
        onSubmit={form.onSubmit((v) => {
          add.mutate(v, { onError: (e) => applyFieldErrors(form, e) });
        })}
      >
        <Title order={3}>Add a supplier</Title>
        <Group align="end">
          <TextInput label="Name" {...form.getInputProps('name')} />
          <Select
            label="Supplies"
            data={SupplierKindSchema.options}
            {...form.getInputProps('kind')}
          />
          <NumberInput label="Lead time (days)" min={0} {...form.getInputProps('leadDays')} />
          <Button type="submit" loading={add.isPending}>
            Add supplier
          </Button>
        </Group>
      </form>
    </Stack>
  );
}
