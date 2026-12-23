import { ContactInputSchema, SiteInputSchema, type Customer } from '@openglazier/contracts';
import { Alert, Button, Card, Group, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { invoicesQuery } from '../billing/api.js';
import { formatMoney } from '../catalog/format.js';
import { NewJobModal } from '../jobs/JobsPage.js';
import { jobsQuery } from '../jobs/api.js';
import { crmApi, customerQuery, type ContactBody, type SiteBody } from './api.js';
import { CustomerModal, nullable } from './CustomersPage.js';

function useCrmMutation<V>(fn: (v: V) => Promise<unknown>, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['crm'] });
      onDone?.();
    },
  });
}

function Rows<R extends { id: string }>({
  label,
  rows,
  cells,
  onRemove,
}: {
  label: string;
  rows: readonly R[];
  cells: (r: R) => ReactNode[];
  onRemove: (id: string) => void;
}) {
  if (rows.length === 0) return <Text c="dimmed">None yet.</Text>;
  return (
    <Table aria-label={label}>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.id}>
            {cells(r).map((c, i) => (
              <Table.Td key={i}>{c}</Table.Td>
            ))}
            <Table.Td>
              <Button
                size="xs"
                variant="subtle"
                color="red"
                onClick={() => {
                  onRemove(r.id);
                }}
              >
                Delete
              </Button>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** Phase 9: what the customer owes on issued invoices, against their credit limit (a warning, never a block). */
function OpenBalance({ c }: { c: Customer }) {
  const { data: invoices = [] } = useQuery(invoicesQuery({ customerId: c.id }));
  const open = invoices
    .filter((i) => i.kind !== 'credit' && i.status !== 'DRAFT')
    .reduce((n, i) => (BigInt(i.balance.cents) > 0n ? n + BigInt(i.balance.cents) : n), 0n);
  const limit = c.creditLimit;
  if (open === 0n && !limit) return null;
  return (
    <>
      <Text>
        {`Open balance ${formatMoney({ cents: open.toString() })}${limit ? ` · credit limit ${formatMoney(limit)}` : ''}`}
      </Text>
      {limit && open > BigInt(limit.cents) && (
        <Alert color="yellow">This customer is over their credit limit.</Alert>
      )}
    </>
  );
}

export function CustomerPage() {
  const { id = '' } = useParams({ strict: false });
  const { data: c } = useSuspenseQuery(customerQuery(id));
  const { data: jobs = [] } = useQuery(jobsQuery('', id));
  const [editing, setEditing] = useState(false);
  const [newJob, setNewJob] = useState(false);
  const contact = useForm<ContactBody>({
    initialValues: { name: '', role: '', email: null, phone: null },
    validate: schemaResolver(ContactInputSchema, { sync: true }),
  });
  const site = useForm<SiteBody>({
    initialValues: { address: '', accessNotes: '' },
    validate: schemaResolver(SiteInputSchema, { sync: true }),
  });
  const addContact = useCrmMutation((v: ContactBody) => crmApi.addContact(id, v), contact.reset);
  const addSite = useCrmMutation((v: SiteBody) => crmApi.addSite(id, v), site.reset);
  const removeContact = useCrmMutation(crmApi.removeContact);
  const removeSite = useCrmMutation(crmApi.removeSite);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{c.name}</Title>
        <Group gap="xs">
          <Button
            variant="default"
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </Button>
          <Button
            data-hotkey-new
            onClick={() => {
              setNewJob(true);
            }}
          >
            New job
          </Button>
        </Group>
      </Group>
      <Text>
        {[c.phone, c.email, c.billingAddress].filter(Boolean).join(' · ') || 'No contact details'}
      </Text>
      {c.notes !== '' && <Text c="dimmed">{c.notes}</Text>}
      <OpenBalance c={c} />

      <Card withBorder>
        <Title order={3} mb="xs">
          Jobs
        </Title>
        {jobs.length === 0 ? (
          <Text c="dimmed">No jobs yet.</Text>
        ) : (
          <Stack gap={4}>
            {jobs.map((j) => (
              <RouterAnchor key={j.id} to="/jobs/$id" params={{ id: j.id }}>
                {`${j.number} · ${j.title}`}
              </RouterAnchor>
            ))}
          </Stack>
        )}
      </Card>

      <Card withBorder>
        <Title order={3} mb="xs">
          Contacts
        </Title>
        <Rows
          label="Contacts"
          rows={c.contacts}
          cells={(r) => [r.name, r.role, r.phone ?? '', r.email ?? '']}
          onRemove={(cid) => {
            removeContact.mutate(cid);
          }}
        />
        <form
          noValidate
          onSubmit={contact.onSubmit((v) => {
            addContact.mutate(v, { onError: (e) => applyFieldErrors(contact, e) });
          })}
        >
          <Group align="end" mt="sm">
            <TextInput label="Contact name" {...contact.getInputProps('name')} />
            <TextInput label="Role" {...contact.getInputProps('role')} />
            <TextInput label="Contact phone" type="tel" {...nullable(contact, 'phone')} />
            <TextInput label="Contact email" type="email" {...nullable(contact, 'email')} />
            <Button type="submit" loading={addContact.isPending}>
              Add contact
            </Button>
          </Group>
        </form>
      </Card>

      <Card withBorder>
        <Title order={3} mb="xs">
          Sites
        </Title>
        <Rows
          label="Sites"
          rows={c.sites}
          cells={(r) => [r.address, r.accessNotes]}
          onRemove={(sid) => {
            removeSite.mutate(sid);
          }}
        />
        <form
          noValidate
          onSubmit={site.onSubmit((v) => {
            addSite.mutate(v, { onError: (e) => applyFieldErrors(site, e) });
          })}
        >
          <Group align="end" mt="sm">
            <TextInput label="Site address" {...site.getInputProps('address')} />
            <TextInput label="Access notes" {...site.getInputProps('accessNotes')} />
            <Button type="submit" loading={addSite.isPending}>
              Add site
            </Button>
          </Group>
        </form>
      </Card>

      {editing && (
        <CustomerModal
          customer={c}
          opened
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
      {newJob && (
        <NewJobModal
          customerId={c.id}
          onClose={() => {
            setNewJob(false);
          }}
        />
      )}
    </Stack>
  );
}
