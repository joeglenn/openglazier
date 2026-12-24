import type { DesignSummary, ItemCategory, Job, JobItem } from '@openglazier/contracts';
import { formatMeasured, parseLength, type UnitSystem } from '@openglazier/core/units';
import {
  Button,
  Card,
  Grid,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { STICKY_FIRST } from '../../sticky.js';
import { InvoicesPanel } from '../billing/InvoicesPanel.js';
import { formatMoney } from '../catalog/format.js';
import { MessagesPanel } from '../messages/MessagesPanel.js';
import { designsQuery } from '../design/api.js';
import { QuoteBadges } from '../quotes/badges.js';
import { itemCategoriesQuery } from '../quotes/api.js';
import { customStatusesQuery, jobQuery, jobsApi } from './api.js';
import { CostingPanel } from './CostingPanel.js';
import { Diary } from './Diary.js';
import { PurchaseOrdersPanel } from './PurchaseOrdersPanel.js';
import { StatusBadge } from './StatusBadge.js';
import { StockUsePanel } from './StockUsePanel.js';
import { TasksPanel } from './TasksPanel.js';
import { WorkOrdersPanel } from './WorkOrdersPanel.js';
import { WriteError } from './WriteError.js';

type Source = 'design' | 'category' | 'plain';

/** "Width 36 1/2" · Finish chrome" from a category item's fields. */
/** D19: the item's design opens with `?jobId=`, so the designer shows the job's measurement photos. */
function designLink(d: DesignSummary | undefined, jobId: string) {
  if (d === undefined || d.moduleId === 'test-panel') return `Design: ${d?.name ?? 'saved design'}`;
  return (
    <RouterAnchor
      to={`/designs/${d.moduleId}/$designId` as const}
      params={{ designId: d.id }}
      search={{ jobId }}
    >
      {`Design: ${d.name}`}
    </RouterAnchor>
  );
}

function fieldsText(item: JobItem, cat: ItemCategory | undefined, units: UnitSystem) {
  return (cat?.fields ?? [])
    .filter((f) => item.fields[f.key] !== undefined)
    .map((f) => {
      const v = item.fields[f.key];
      return `${f.label} ${f.type === 'length' && typeof v === 'number' ? formatMeasured(v, 16, units) : String(v)}`;
    })
    .join(' · ');
}

function AddItem({ jobId, units }: { jobId: string; units: UnitSystem }) {
  const queryClient = useQueryClient();
  const { data: designs = [] } = useQuery(designsQuery);
  const { data: categories = [] } = useQuery(itemCategoriesQuery);
  const [source, setSource] = useState<Source>('design');
  const [designId, setDesignId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState<number | string>(1);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const category = categories.find((c) => c.id === categoryId);

  const add = useMutation({
    mutationFn: (body: Parameters<typeof jobsApi.addItem>[1]) => jobsApi.addItem(jobId, body),
    onSuccess: async () => {
      setDescription('');
      setFields({});
      setQty(1);
      await queryClient.invalidateQueries({ queryKey: ['jobs', jobId] });
    },
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });

  function submit() {
    const errs: Record<string, string> = {};
    const values: Record<string, string | number> = {};
    for (const f of source === 'category' ? (category?.fields ?? []) : []) {
      const text = (fields[f.key] ?? '').trim();
      if (text === '') continue;
      if (f.type === 'length') {
        const r = parseLength(text, units === 'metric' ? 'mm' : 'in');
        if (r.ok) values[f.key] = r.value.ticks;
        else errs[`fields.${f.key}`] = r.error.message;
      } else if (f.type === 'number') {
        if (/^-?\d+$/.test(text)) values[f.key] = Number(text);
        else errs[`fields.${f.key}`] = 'A whole number';
      } else values[f.key] = text;
    }
    const design = designs.find((d) => d.id === designId);
    const desc = description.trim() || (source === 'design' ? (design?.name ?? '') : '');
    if (desc === '') errs['description'] = 'Required';
    if (source === 'design' && !design) errs['designId'] = 'Pick a saved design';
    if (source === 'category' && !category) errs['categoryId'] = 'Pick a category';
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    add.mutate({
      description: desc,
      qty: Number(qty) || 1,
      designId: source === 'design' ? designId : null,
      categoryId: source === 'category' ? categoryId : null,
      fields: values,
    });
  }

  return (
    <Stack gap="xs">
      <SegmentedControl
        aria-label="Item from"
        value={source}
        onChange={setSource}
        data={[
          { value: 'design', label: 'Saved design' },
          { value: 'category', label: 'Item category' },
          { value: 'plain', label: 'Plain' },
        ]}
      />
      {source === 'design' && (
        <Select
          label="Design"
          searchable
          data={designs.map((d) => ({ value: d.id, label: d.name }))}
          value={designId}
          error={errors['designId']}
          onChange={setDesignId}
        />
      )}
      {source === 'category' && (
        <Select
          label="Category"
          data={categories.map((c) => ({ value: c.id, label: c.name }))}
          value={categoryId}
          error={errors['categoryId']}
          onChange={setCategoryId}
        />
      )}
      <Group grow align="start">
        <TextInput
          label="Description"
          value={description}
          error={errors['description']}
          onChange={(e) => {
            setDescription(e.currentTarget.value);
          }}
        />
        <NumberInput
          label="Qty"
          min={1}
          allowDecimal={false}
          value={qty}
          onChange={setQty}
          maw={100}
        />
      </Group>
      {source === 'category' &&
        category?.fields.map((f) => (
          <TextInput
            key={f.key}
            label={f.label}
            description={
              f.type === 'length' ? (units === 'metric' ? 'mm' : 'inches, e.g. 36 1/2') : undefined
            }
            value={fields[f.key] ?? ''}
            error={errors[`fields.${f.key}`]}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setFields((x) => ({ ...x, [f.key]: v }));
            }}
          />
        ))}
      <Button onClick={submit} loading={add.isPending} style={{ alignSelf: 'flex-start' }}>
        Add item
      </Button>
    </Stack>
  );
}

/** The owner's label for the job; clearing it shows the automatic status again. */
function CustomStatusSelect({ job }: { job: Job }) {
  const queryClient = useQueryClient();
  const { data: statuses = [] } = useQuery(customStatusesQuery);
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (customStatusId: string | null) =>
      jobsApi.update(job.id, {
        customerId: job.customerId,
        siteId: job.siteId,
        title: job.title,
        location: job.location,
        customStatusId,
        version: job.version,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['jobs'] }),
  });
  return (
    <Stack gap={4}>
      <Select
        aria-label="Custom status"
        placeholder="Custom status"
        clearable
        size="xs"
        data={statuses.map((s) => ({ value: s.id, label: s.name }))}
        value={job.customStatusId ?? null}
        onChange={(v) => {
          save.mutate(v);
        }}
        maw={200}
      />
      <WriteError
        error={save.error}
        onReload={() => {
          save.reset();
          void queryClient.invalidateQueries({ queryKey: ['jobs', job.id] });
        }}
      />
    </Stack>
  );
}

export function JobPage() {
  const { id = '' } = useParams({ strict: false });
  const navigate = useNavigate();
  const { data: job } = useSuspenseQuery(jobQuery(id));
  const { data: company } = useQuery(companyQuery);
  const { data: categories = [] } = useQuery(itemCategoriesQuery);
  const { data: designs = [] } = useQuery(designsQuery);
  const units = company?.units ?? 'imperial';
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: jobsApi.removeItem,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['jobs', id] }),
  });
  const newQuote = useMutation({
    mutationFn: () => jobsApi.newQuote(id),
    onSuccess: (q) => navigate({ to: '/quotes/$id', params: { id: q.id } }),
  });

  return (
    <Stack>
      <div>
        <Group gap="sm" align="center">
          <Title order={2}>{`${job.number} · ${job.title}`}</Title>
          <StatusBadge status={job.status} />
          <CustomStatusSelect job={job} />
        </Group>
        <Group gap="xs">
          <RouterAnchor to="/customers/$id" params={{ id: job.customerId }}>
            {job.customerName}
          </RouterAnchor>
          {job.siteAddress && <Text c="dimmed">{job.siteAddress}</Text>}
        </Group>
      </div>
      <Grid>
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Stack>
            <Card withBorder>
              <Title order={3} mb="xs">
                Items
              </Title>
              {job.items.length > 0 && (
                <Table.ScrollContainer minWidth={360} scrollAreaProps={{ type: 'auto' }}>
                  <Table aria-label="Items">
                    <Table.Tbody>
                      {job.items.map((i) => (
                        <Table.Tr key={i.id}>
                          <Table.Td style={STICKY_FIRST} w={{ base: 130, sm: 'auto' }}>
                            {i.description}
                          </Table.Td>
                          <Table.Td>{`× ${i.qty}`}</Table.Td>
                          <Table.Td>
                            {i.designId !== null
                              ? designLink(
                                  designs.find((d) => d.id === i.designId),
                                  job.id,
                                )
                              : fieldsText(
                                  i,
                                  categories.find((c) => c.id === i.categoryId),
                                  units,
                                )}
                          </Table.Td>
                          <Table.Td>
                            <Button
                              size="xs"
                              variant="subtle"
                              color="red"
                              onClick={() => {
                                remove.mutate(i.id);
                              }}
                            >
                              Delete
                            </Button>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
              <AddItem jobId={id} units={units} />
            </Card>
            <Card withBorder>
              <Group justify="space-between" mb="xs">
                <Title order={3}>Quotes</Title>
                <Button
                  data-hotkey-new
                  loading={newQuote.isPending}
                  onClick={() => {
                    newQuote.mutate();
                  }}
                >
                  New quote
                </Button>
              </Group>
              {job.quotes.length === 0 ? (
                <Text c="dimmed">No quotes yet.</Text>
              ) : (
                <Stack gap="xs">
                  {job.quotes.map((q) => (
                    <Group key={q.id} justify="space-between">
                      <RouterAnchor to="/quotes/$id" params={{ id: q.id }}>
                        {q.number}
                      </RouterAnchor>
                      <QuoteBadges status={q.status} flags={q.flags} />
                      <Text>{q.total ? formatMoney(q.total) : '—'}</Text>
                    </Group>
                  ))}
                </Stack>
              )}
            </Card>
            <WorkOrdersPanel jobId={id} workOrders={job.workOrders} items={job.items} />
            <PurchaseOrdersPanel jobId={id} purchaseOrders={job.purchaseOrders} />
            <StockUsePanel jobId={id} />
            <CostingPanel jobId={id} />
            <InvoicesPanel jobId={id} />
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Stack>
            <TasksPanel jobId={id} />
            <MessagesPanel jobId={id} />
            <Diary jobId={id} />
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
