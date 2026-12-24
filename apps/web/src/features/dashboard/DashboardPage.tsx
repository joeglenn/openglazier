import {
  type Dashboard,
  type DashboardCardId,
  type DashboardItem,
  type DashboardSettings,
} from '@openglazier/contracts';
import { Alert, Badge, Button, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { day } from '../jobs/StatusBadge.js';
import { dashboardApi, dashboardQuery, dashboardSettingsQuery } from './api.js';

/** Names for the Customise list, which also shows the hidden cards the api leaves out. */
const LABEL: Readonly<Record<DashboardCardId, string>> = {
  'quotes-follow-up': 'Quotes to follow up',
  'install-ready': 'Ready to install',
  'awaiting-delivery': 'Awaiting delivery',
  'overdue-pos': 'Overdue purchase orders',
  'ready-to-invoice': 'Ready to invoice',
  'overdue-invoices': 'Overdue invoices',
  'tasks-due': 'Tasks due',
  'low-stock': 'Low stock',
};
const EMPTY: Partial<Record<DashboardCardId, string>> = {
  'overdue-invoices': 'Invoices arrive in a later phase.',
};
/** `since` is a timestamp, or a task's due / a PO's expected `YYYY-MM-DD` date. */
const SINCE: Readonly<Record<DashboardItem['kind'], string>> = {
  job: 'since',
  quote: 'sent',
  po: 'expected',
  task: 'due',
  hardware: '', // low-stock items carry no date
};
const sinceText = (i: DashboardItem, s: string) =>
  `${SINCE[i.kind]} ${s.length === 10 ? s : day(s)}`;

function DashboardCard({ card }: { card: Dashboard['cards'][number] }) {
  return (
    <Card withBorder component="section" aria-label={card.title}>
      <Group justify="space-between" mb="xs" wrap="nowrap">
        <Title order={3} size="h4">
          {card.title}
        </Title>
        <Badge variant="light">{card.count}</Badge>
      </Group>
      {card.groups && card.groups.length > 0 && (
        <Text size="sm" c="red" mb="xs">
          {card.groups.map((g) => `${g.label}: ${String(g.count)}`).join(' · ')}
        </Text>
      )}
      {card.items.length === 0 ? (
        <Text c="dimmed" size="sm">
          {EMPTY[card.id] ?? 'Nothing here.'}
        </Text>
      ) : (
        <Stack gap={6}>
          {card.items.map((i) => (
            <div key={i.id}>
              {i.kind === 'hardware' ? (
                <RouterAnchor to="/catalog" search={{ tab: 'hardware' }}>
                  {i.label}
                </RouterAnchor>
              ) : (
                <RouterAnchor to={i.href}>{i.label}</RouterAnchor>
              )}
              <Group gap="xs" justify="space-between" wrap="nowrap">
                <Text size="sm" c="dimmed" truncate>
                  {i.sub}
                </Text>
                {i.since && (
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {sinceText(i, i.since)}
                  </Text>
                )}
              </Group>
            </div>
          ))}
          {card.count > card.items.length && (
            <Text size="xs" c="dimmed">{`and ${String(card.count - card.items.length)} more`}</Text>
          )}
        </Stack>
      )}
    </Card>
  );
}

/** Hide and reorder with buttons (keyboard-reachable, no drag library), saved on \"Save layout\". */
function Customise({ initial, onDone }: { initial: DashboardSettings; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [order, setOrder] = useState(initial.order);
  const [hidden, setHidden] = useState(initial.hidden);
  const save = useMutation({
    mutationFn: () => dashboardApi.saveSettings({ order, hidden }),
    onSuccess: async (s) => {
      queryClient.setQueryData(dashboardSettingsQuery.queryKey, s);
      await queryClient.invalidateQueries({ queryKey: dashboardQuery.queryKey });
      onDone();
    },
  });
  const move = (i: number, by: -1 | 1) => {
    const next = [...order];
    const [id] = next.splice(i, 1);
    if (id) next.splice(i + by, 0, id);
    setOrder(next);
  };
  return (
    <Card withBorder>
      <Stack gap="xs">
        {order.map((id, i) => {
          const off = hidden.includes(id);
          return (
            <Group key={id} justify="space-between">
              <Text {...(off ? { c: 'dimmed', td: 'line-through' } : {})}>{LABEL[id]}</Text>
              <Group gap={4}>
                <Button
                  size="xs"
                  variant="default"
                  aria-label={`Move ${LABEL[id]} up`}
                  disabled={i === 0}
                  onClick={() => {
                    move(i, -1);
                  }}
                >
                  Up
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  aria-label={`Move ${LABEL[id]} down`}
                  disabled={i === order.length - 1}
                  onClick={() => {
                    move(i, 1);
                  }}
                >
                  Down
                </Button>
                <Button
                  size="xs"
                  variant="light"
                  aria-label={`${off ? 'Show' : 'Hide'} ${LABEL[id]}`}
                  onClick={() => {
                    setHidden(off ? hidden.filter((h) => h !== id) : [...hidden, id]);
                  }}
                >
                  {off ? 'Show' : 'Hide'}
                </Button>
              </Group>
            </Group>
          );
        })}
        <Group justify="flex-end">
          <Button variant="subtle" onClick={onDone}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              save.mutate();
            }}
          >
            Save layout
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

export function DashboardPage() {
  const [customising, setCustomising] = useState(false);
  const { data, error } = useQuery(dashboardQuery);
  const { data: settings } = useQuery({ ...dashboardSettingsQuery, enabled: customising });
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Dashboard</Title>
        {!customising && (
          <Button
            variant="default"
            onClick={() => {
              setCustomising(true);
            }}
          >
            Customise
          </Button>
        )}
      </Group>
      {customising && settings && (
        <Customise
          initial={settings}
          onDone={() => {
            setCustomising(false);
          }}
        />
      )}
      {error && (
        <Alert color="red" title="The dashboard did not load">
          {errorMessage(error)}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {data?.cards.map((c) => (
          <DashboardCard key={c.id} card={c} />
        ))}
      </SimpleGrid>
    </Stack>
  );
}
