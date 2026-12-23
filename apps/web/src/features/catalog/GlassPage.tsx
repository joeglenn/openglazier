import { Button, Checkbox, Group, Select, Stack, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { formatMeasured, parseLength } from '@openglazier/core/units';
import { useSuspenseQuery } from '@tanstack/react-query';
import { applyFieldErrors } from '../../api/client.js';
import { catalogApi, glassQuery, suppliersQuery } from './api.js';
import { RowsTable, useCatalogMutation } from './RowsTable.js';

const PATH = '/catalog/glass-products';

export function GlassPage() {
  const { data: glass } = useSuspenseQuery(glassQuery);
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const name = (id: string) => suppliers.find((s) => s.id === id)?.name ?? '—';
  const form = useForm({
    initialValues: { supplierId: '', glassType: '', thickness: '', tempered: true },
    validate: {
      supplierId: (v) => (v === '' ? 'Pick a supplier' : null),
      thickness: (v) =>
        parseLength(v, 'in').ok ? null : 'Enter a thickness such as 3/8" or 10 mm',
    },
  });
  const add = useCatalogMutation(({ thickness, ...v }: typeof form.values) => {
    const t = parseLength(thickness, 'in');
    return catalogApi.create(PATH, { ...v, thicknessTicks: t.ok ? t.value.ticks : 0 });
  }, form.reset);
  return (
    <Stack>
      <RowsTable
        label="Glass products"
        path={PATH}
        rows={glass}
        columns={[
          ['Supplier', (g) => name(g.supplierId)],
          ['Type', (g) => g.glassType],
          ['Thickness', (g) => formatMeasured(g.thicknessTicks, 64)],
          ['Tempered', (g) => (g.tempered ? 'Yes' : 'No')],
        ]}
      />
      <form
        noValidate
        onSubmit={form.onSubmit((v) => {
          add.mutate(v, { onError: (e) => applyFieldErrors(form, e) });
        })}
      >
        <Title order={3}>Add a glass product</Title>
        <Group align="end">
          <Select
            label="Supplier"
            data={suppliers.map((s) => ({ value: s.id, label: s.name }))}
            {...form.getInputProps('supplierId')}
          />
          <TextInput
            label="Glass type"
            description="e.g. clear, low-iron"
            {...form.getInputProps('glassType')}
          />
          <TextInput
            label="Thickness"
            description={'e.g. 3/8" or 10 mm'}
            {...form.getInputProps('thickness')}
          />
          <Checkbox label="Tempered" {...form.getInputProps('tempered', { type: 'checkbox' })} />
          <Button type="submit" loading={add.isPending}>
            Add glass
          </Button>
        </Group>
      </form>
    </Stack>
  );
}
