import {
  CustomerInputSchema,
  CustomerTypeSchema,
  ProvinceSchema,
  type Customer,
  type CsvColumn,
} from '@openglazier/contracts';
import {
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { schemaResolver, useForm, type UseFormReturnType } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { crmApi, customersQuery, type CustomerBody } from './api.js';

const TYPES = { residential: 'Residential', commercial: 'Commercial', builder: 'Builder' };
const CSV: readonly CsvColumn<Customer>[] = [
  { header: 'Name', value: (c) => c.name },
  { header: 'Type', value: (c) => c.type },
  { header: 'Phone', value: (c) => c.phone },
  { header: 'Email', value: (c) => c.email },
];

/** Text inputs for nullable fields: '' is null. */
export function nullable<T extends Record<string, unknown>>(
  form: UseFormReturnType<T>,
  key: keyof T & string,
) {
  const p = form.getInputProps(key);
  return {
    ...p,
    value: (p.value as string | null) ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      form.setFieldValue(key, (e.currentTarget.value || null) as never);
    },
  };
}

const blank: Required<CustomerBody> = {
  name: '',
  type: 'residential',
  email: null,
  phone: null,
  billingAddress: '',
  province: 'AB',
  termsDays: 0,
  creditLimit: null,
  priceLevelBp: null,
  notes: '',
  remindersOptOut: false,
};

/** Create (no customer) or edit a customer; a bad phone or email shows on its field. */
export function CustomerModal({
  customer,
  opened,
  onClose,
}: {
  customer?: Customer;
  opened: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<CustomerBody>({
    initialValues: customer ? CustomerInputSchema.parse(customer) : blank,
    validate: schemaResolver(CustomerInputSchema, { sync: true }),
  });
  const save = useMutation({
    mutationFn: (v: CustomerBody) =>
      customer
        ? crmApi.updateCustomer(customer.id, { ...v, version: customer.version })
        : crmApi.createCustomer(v),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['crm'] });
      form.reset();
      onClose();
    },
  });
  const pct = form.values.priceLevelBp;
  return (
    <Modal opened={opened} onClose={onClose} title={customer ? 'Edit customer' : 'New customer'}>
      <form
        noValidate
        onSubmit={form.onSubmit((v) => {
          save.mutate(v, { onError: (e) => applyFieldErrors(form, e) });
        })}
      >
        <Stack gap="sm">
          <TextInput label="Name" required data-autofocus {...form.getInputProps('name')} />
          <Select
            label="Type"
            data={CustomerTypeSchema.options.map((value) => ({ value, label: TYPES[value] }))}
            allowDeselect={false}
            {...form.getInputProps('type')}
          />
          <TextInput label="Email" type="email" {...nullable(form, 'email')} />
          <TextInput
            label="Phone"
            description="With the country code: +1 then the 10 digits, e.g. +14035550100"
            type="tel"
            {...nullable(form, 'phone')}
          />
          <Textarea label="Billing address" autosize {...form.getInputProps('billingAddress')} />
          <Group grow>
            <Select
              label="Province"
              data={ProvinceSchema.options}
              allowDeselect={false}
              {...form.getInputProps('province')}
            />
            <NumberInput label="Terms (days)" min={0} {...form.getInputProps('termsDays')} />
          </Group>
          <NumberInput
            label="Price level (%)"
            description="A discount (−) or uplift (+) on every new line"
            decimalScale={2}
            min={-50}
            max={50}
            value={pct === null || pct === undefined ? '' : Number(pct) / 100}
            error={form.errors['priceLevelBp']}
            onChange={(v) => {
              // Basis points are whole numbers: 2.5% → "250".
              form.setFieldValue(
                'priceLevelBp',
                v === '' ? null : String(Math.round(Number(v) * 100)),
              );
            }}
          />
          <Textarea label="Notes" autosize {...form.getInputProps('notes')} />
          <Checkbox
            label="No reminders"
            description="No quote follow-ups or payment reminders. Invoices and quotes you send still go."
            {...form.getInputProps('remindersOptOut', { type: 'checkbox' })}
          />
          <Button type="submit" loading={save.isPending}>
            Save customer
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}

export function CustomersPage() {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { data: customers = [] } = useQuery(customersQuery(q));
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Customers</Title>
        <Button
          data-hotkey-new
          onClick={() => {
            setAdding(true);
          }}
        >
          New customer
        </Button>
      </Group>
      <Group align="start">
        <TextInput
          aria-label="Search customers"
          placeholder="Search by name, email or phone"
          data-hotkey-search
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value);
          }}
          w={420}
          maw="100%"
        />
        <Stack gap={4}>
          <ExportCsvButton filename="customers.csv" columns={CSV} rows={customers} />
          <Text size="xs" c="dimmed">
            Shows up to 50; the Customers report exports all.
          </Text>
        </Stack>
      </Group>
      {customers.length === 0 ? (
        <Text c="dimmed">No customers yet.</Text>
      ) : (
        <Table.ScrollContainer minWidth={480}>
          <Table striped aria-label="Customers">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Type</Table.Th>
                <Table.Th>Phone</Table.Th>
                <Table.Th>Email</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {customers.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td>
                    <RouterAnchor to="/customers/$id" params={{ id: c.id }}>
                      {c.name}
                    </RouterAnchor>
                  </Table.Td>
                  <Table.Td>{TYPES[c.type]}</Table.Td>
                  <Table.Td>{c.phone ?? '—'}</Table.Td>
                  <Table.Td>{c.email ?? '—'}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {adding && (
        <CustomerModal
          opened
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Stack>
  );
}
