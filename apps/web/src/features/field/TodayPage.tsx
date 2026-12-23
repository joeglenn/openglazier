import { addDays, zonedParts, type Visit } from '@openglazier/contracts';
import { Alert, Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { fieldMeQuery, fieldVisitQuery, fieldVisitsQuery, useOutbox } from './api.js';
import { TOUCH, clock } from './ui.js';

const KIND: Readonly<Record<Visit['kind'], string>> = {
  measure: 'Measure',
  install: 'Install',
  service: 'Service',
};

export function StatusBadge({ status }: { status: Visit['status'] }) {
  if (status === 'CONFIRMED') return <Badge color="green">Confirmed</Badge>;
  if (status === 'CHANGE_REQUESTED') return <Badge color="orange">Change requested</Badge>;
  if (status === 'DONE') return <Badge color="teal">Done ✓</Badge>;
  if (status === 'CANCELLED') return <Badge color="gray">Cancelled</Badge>;
  return null;
}

/** Today's visits (company timezone), each pre-fetched and saved for offline use. */
// shortcut: no crew colour dots (a crew phone can't read /crew-members); add names to Visit if asked.
export function TodayPage() {
  const me = useQuery(fieldMeQuery).data?.data;
  const tz = me?.timeZone ?? 'UTC';
  const today = zonedParts(new Date().toISOString(), tz).date;
  const [picked, setDate] = useState<string | null>(null);
  const date = picked ?? today;
  const { data, error } = useQuery({ ...fieldVisitsQuery(date), enabled: me !== undefined });
  const visits = data?.data ?? [];
  // Opening the day saves every bundle, so each visit works in a basement later.
  const bundles = useQueries({ queries: visits.map((v) => fieldVisitQuery(v.id)) });
  const outbox = useOutbox().items;
  // A date-only value: format it in UTC so no zone can shift it a day.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', dateStyle: 'full' }).format(
    new Date(`${date}T12:00:00Z`),
  );

  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="nowrap">
        <Button
          variant="default"
          {...TOUCH}
          aria-label="Previous day"
          onClick={() => {
            setDate(addDays(date, -1));
          }}
        >
          ‹
        </Button>
        <Title order={2} size="h5" ta="center">
          {date === today ? `Today · ${day}` : day}
        </Title>
        <Button
          variant="default"
          {...TOUCH}
          aria-label="Next day"
          onClick={() => {
            setDate(addDays(date, 1));
          }}
        >
          ›
        </Button>
      </Group>
      {date !== today && (
        <Button
          variant="subtle"
          {...TOUCH}
          onClick={() => {
            setDate(null);
          }}
        >
          Today
        </Button>
      )}
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      {data?.offline && (
        <Alert color="yellow">Offline: this is the list saved on this phone.</Alert>
      )}
      {data && visits.length === 0 && <Text c="dimmed">No visits on this day.</Text>}
      {visits.map((v, i) => {
        const waiting = outbox.filter((o) => o.visitId === v.id && o.status !== 'dropped').length;
        const arriveBy = new Date(Date.parse(v.startsAt) + v.arrivalWindowMinutes * 60_000);
        return (
          <Card key={v.id} withBorder padding="sm">
            <Stack gap={4}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <RouterAnchor
                  to="/field/visits/$id"
                  params={{ id: v.id }}
                  fw={600}
                  size="lg"
                  py={8}
                >
                  {`${clock(v.startsAt, tz)}–${clock(v.endsAt, tz)} · ${v.customerName}`}
                </RouterAnchor>
                <StatusBadge status={v.status} />
              </Group>
              <Text size="sm">{`${KIND[v.kind]} · ${v.workOrderNumber} · arrive ${clock(v.startsAt, tz)}–${clock(arriveBy.toISOString(), tz)}`}</Text>
              {v.siteAddress && <Text size="sm">{v.siteAddress}</Text>}
              {v.highlight && (
                <Text size="sm" fw={600}>
                  {v.highlight}
                </Text>
              )}
              <Group gap="xs">
                {v.directionsUrl && (
                  <Button
                    component="a"
                    href={v.directionsUrl}
                    target="_blank"
                    rel="noreferrer"
                    variant="light"
                    {...TOUCH}
                  >
                    Directions
                  </Button>
                )}
                {bundles[i]?.data && <Badge variant="outline">Ready offline</Badge>}
                {waiting > 0 && (
                  <Badge color="yellow">{`${String(waiting)} waiting to sync`}</Badge>
                )}
              </Group>
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
