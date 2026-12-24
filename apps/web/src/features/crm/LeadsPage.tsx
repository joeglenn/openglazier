import {
  LeadInputSchema,
  LeadStatusSchema,
  type CsvColumn,
  type Lead,
  type LeadStatus,
} from '@openglazier/contracts';
import {
  Badge,
  Button,
  Group,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { crmApi, customersQuery, leadsQuery, type LeadBody } from './api.js';
import { nullable } from './CustomersPage.js';

const SOURCES = { walk_in: 'Walk-in', phone: 'Phone', email: 'Email', web_form: 'Web form' };
const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' });
const CSV: readonly CsvColumn<Lead>[] = [
  { header: 'Name', value: (l) => l.name },
  { header: 'Phone', value: (l) => l.phone },
  { header: 'Email', value: (l) => l.email },
  { header: 'Job type', value: (l) => l.jobType },
  { header: 'Rough size', value: (l) => l.roughSize },
  { header: 'Photos', value: (l) => l.photos.length },
  { header: 'Source', value: (l) => l.source },
  { header: 'Received', value: (l) => l.createdAt },
  { header: 'Status', value: (l) => l.status },
];

function NewLeadModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const form = useForm<LeadBody>({
    initialValues: {
      source: 'phone',
      name: '',
      email: null,
      phone: null,
      jobType: '',
      roughSize: '',
      message: '',
      address: '',
    },
    validate: schemaResolver(LeadInputSchema, { sync: true }),
  });
  const save = useMutation({
    mutationFn: crmApi.createLead,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] });
      onClose();
    },
  });
  return (
    <Modal opened onClose={onClose} title="New lead">
      <form
        noValidate
        onSubmit={form.onSubmit((v) => {
          save.mutate(v, { onError: (e) => applyFieldErrors(form, e) });
        })}
      >
        <Stack gap="sm">
          <SegmentedControl
            aria-label="Source"
            data={(['walk_in', 'phone', 'email'] as const).map((value) => ({
              value,
              label: SOURCES[value],
            }))}
            {...form.getInputProps('source')}
          />
          <TextInput label="Name" data-autofocus {...form.getInputProps('name')} />
          <TextInput
            label="Phone"
            type="tel"
            description="e.g. +14035550100"
            {...nullable(form, 'phone')}
          />
          <TextInput label="Email" type="email" {...nullable(form, 'email')} />
          <TextInput label="Job type" {...form.getInputProps('jobType')} />
          <TextInput label="Rough size" {...form.getInputProps('roughSize')} />
          <TextInput label="Address" {...form.getInputProps('address')} />
          <Textarea label="Message" autosize {...form.getInputProps('message')} />
          <Button type="submit" loading={save.isPending}>
            Save lead
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}

/** Convert to a job: for an existing customer, or a new one made from the lead. */
function ConvertModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: customers = [] } = useQuery(customersQuery());
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState(`${lead.jobType} for ${lead.name}`);
  const convert = useMutation({
    mutationFn: () =>
      crmApi.convertLead(lead.id, {
        version: lead.version,
        jobTitle,
        ...(customerId === null ? {} : { customerId }),
      }),
    onSuccess: async ({ jobId }) => {
      await queryClient.invalidateQueries({ queryKey: ['crm'] });
      await navigate({ to: '/jobs/$id', params: { id: jobId } });
    },
  });
  return (
    <Modal opened onClose={onClose} title={`Convert ${lead.name}`}>
      <Stack gap="sm">
        <Select
          label="Customer"
          placeholder={`New customer: ${lead.name}`}
          clearable
          searchable
          data={customers.map((c) => ({ value: c.id, label: c.name }))}
          value={customerId}
          onChange={setCustomerId}
        />
        <TextInput
          label="Job title"
          value={jobTitle}
          onChange={(e) => {
            setJobTitle(e.currentTarget.value);
          }}
        />
        <Button
          loading={convert.isPending}
          disabled={jobTitle.trim() === ''}
          onClick={() => {
            convert.mutate();
          }}
        >
          Convert to a job
        </Button>
      </Stack>
    </Modal>
  );
}

export function LeadsPage() {
  const [status, setStatus] = useState<LeadStatus | 'all'>('new');
  const [adding, setAdding] = useState(false);
  const [converting, setConverting] = useState<Lead | null>(null);
  const queryClient = useQueryClient();
  const { data: leads = [] } = useQuery(leadsQuery(status === 'all' ? null : status));
  const dismiss = useMutation({
    mutationFn: (l: Lead) => crmApi.dismissLead(l.id, l.version),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] }),
  });
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Leads</Title>
        <Button
          data-hotkey-new
          onClick={() => {
            setAdding(true);
          }}
        >
          New lead
        </Button>
      </Group>
      <SegmentedControl
        aria-label="Status"
        value={status}
        onChange={(v) => {
          setStatus(v === 'all' ? 'all' : LeadStatusSchema.parse(v));
        }}
        data={[
          { value: 'new', label: 'New' },
          { value: 'converted', label: 'Converted' },
          { value: 'dismissed', label: 'Dismissed' },
          { value: 'all', label: 'All' },
        ]}
        maw={480}
      />
      <Group>
        <ExportCsvButton filename="leads.csv" columns={CSV} rows={leads} />
      </Group>
      {leads.length === 0 ? (
        <Text c="dimmed">No leads.</Text>
      ) : (
        <Table.ScrollContainer minWidth={560}>
          <Table striped aria-label="Leads">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Job</Table.Th>
                <Table.Th>Source</Table.Th>
                <Table.Th>Received</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {leads.map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>
                    {l.name}
                    <Text size="xs" c="dimmed">
                      {[l.phone, l.email].filter(Boolean).join(' · ')}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {[l.jobType, l.roughSize].filter(Boolean).join(', ')}
                    {l.photos.length > 0 && <Text size="xs">{`${l.photos.length} photo(s)`}</Text>}
                  </Table.Td>
                  <Table.Td>{SOURCES[l.source]}</Table.Td>
                  <Table.Td>{day.format(new Date(l.createdAt))}</Table.Td>
                  <Table.Td>
                    {l.status === 'new' ? (
                      <Group gap="xs" wrap="nowrap">
                        <Button
                          size="xs"
                          onClick={() => {
                            setConverting(l);
                          }}
                        >
                          Convert
                        </Button>
                        <Button
                          size="xs"
                          variant="subtle"
                          color="gray"
                          onClick={() => {
                            dismiss.mutate(l);
                          }}
                        >
                          Dismiss
                        </Button>
                      </Group>
                    ) : (
                      <Badge variant="light">{l.status}</Badge>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {adding && (
        <NewLeadModal
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
      {converting && (
        <ConvertModal
          lead={converting}
          onClose={() => {
            setConverting(null);
          }}
        />
      )}
    </Stack>
  );
}
