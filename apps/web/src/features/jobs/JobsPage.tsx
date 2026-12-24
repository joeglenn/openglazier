import {
  JOB_AUTO_STATUSES,
  type CsvColumn,
  type Job,
  type JobAutoStatus,
} from '@openglazier/contracts';
import { Button, Group, Modal, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { customerQuery, customersQuery } from '../crm/api.js';
import { jobsApi, jobsQuery } from './api.js';
import { AUTO_LABEL, StatusBadge } from './StatusBadge.js';

const CSV: readonly CsvColumn<Job>[] = [
  { header: 'Number', value: (j) => j.number },
  { header: 'Customer', value: (j) => j.customerName },
  { header: 'Title', value: (j) => j.title },
  { header: 'Status', value: (j) => j.status.auto },
];

/** A new job for a customer (picked here when not given); opens the job. */
export function NewJobModal({ customerId, onClose }: { customerId?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<string | null>(customerId ?? null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { data: customers = [] } = useQuery({ ...customersQuery(), enabled: !customerId });
  const { data: detail } = useQuery({
    ...customerQuery(customer ?? ''),
    enabled: customer !== null,
  });
  const create = useMutation({
    mutationFn: () => jobsApi.create({ customerId: customer ?? '', siteId, title, location: null }),
    onSuccess: async (job) => {
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
      await navigate({ to: '/jobs/$id', params: { id: job.id } });
    },
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  return (
    <Modal opened onClose={onClose} title="New job">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (customer === null) setErrors({ customerId: 'Pick a customer' });
          else if (title.trim() === '') setErrors({ title: 'Required' });
          else create.mutate();
        }}
      >
        <Stack gap="sm">
          {!customerId && (
            <Select
              label="Customer"
              searchable
              data={customers.map((c) => ({ value: c.id, label: c.name }))}
              value={customer}
              error={errors['customerId']}
              onChange={setCustomer}
            />
          )}
          <TextInput
            label="Job title"
            data-autofocus
            value={title}
            error={errors['title']}
            onChange={(e) => {
              setTitle(e.currentTarget.value);
            }}
          />
          <Select
            label="Site"
            placeholder="No site"
            clearable
            data={(detail?.sites ?? []).map((s) => ({ value: s.id, label: s.address }))}
            value={siteId}
            error={errors['siteId']}
            onChange={setSiteId}
          />
          <Button type="submit" loading={create.isPending}>
            Create job
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}

export function JobsPage() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<JobAutoStatus | null>(null);
  const [adding, setAdding] = useState(false);
  const { data: jobs = [] } = useQuery(jobsQuery(q, undefined, status ?? undefined));
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Jobs</Title>
        <Button
          data-hotkey-new
          onClick={() => {
            setAdding(true);
          }}
        >
          New job
        </Button>
      </Group>
      <Group>
        <TextInput
          aria-label="Search jobs"
          placeholder="Search by number, title or customer"
          data-hotkey-search
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value);
          }}
          w={420}
          maw="100%"
        />
        <Select
          aria-label="Status"
          placeholder="Any status"
          clearable
          data={JOB_AUTO_STATUSES.map((s) => ({ value: s, label: AUTO_LABEL[s] }))}
          value={status}
          onChange={(v) => {
            setStatus(JOB_AUTO_STATUSES.find((s) => s === v) ?? null);
          }}
          maw={200}
        />
        <ExportCsvButton filename="jobs.csv" columns={CSV} rows={jobs} />
      </Group>
      {jobs.length === 0 ? (
        <Text c="dimmed">No jobs yet.</Text>
      ) : (
        <Table.ScrollContainer minWidth={420}>
          <Table striped aria-label="Jobs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Number</Table.Th>
                <Table.Th>Customer</Table.Th>
                <Table.Th>Title</Table.Th>
                <Table.Th>Status</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {jobs.map((j) => (
                <Table.Tr key={j.id}>
                  <Table.Td>
                    <RouterAnchor to="/jobs/$id" params={{ id: j.id }}>
                      {j.number}
                    </RouterAnchor>
                  </Table.Td>
                  <Table.Td>{j.customerName}</Table.Td>
                  <Table.Td>{j.title}</Table.Td>
                  <Table.Td>
                    <StatusBadge status={j.status} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {adding && (
        <NewJobModal
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </Stack>
  );
}
