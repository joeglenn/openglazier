import { zonedParts, zonedToUtc, type TimeLog } from '@openglazier/contracts';
import { Button, Card, Group, Table, TextInput, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { formatMoney, formatPct } from '../catalog/format.js';
import { timeLogsApi, timeLogsQuery } from '../field/api.js';
import { jobCostingQuery } from '../procurement/api.js';
import { WriteError } from './WriteError.js';

const hmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, '0')}`;
/** A `datetime-local` value for an instant in the company timezone, and back. */
const toLocal = (t: string, tz: string) => {
  const p = zonedParts(t, tz);
  return `${p.date}T${p.time}`;
};
const fromLocal = (v: string, tz: string) => {
  const [date = '', time = ''] = v.split('T');
  return zonedToUtc(date, time, tz).toISOString();
};

/** Quoted against ordered and received cost (O6), plus labour from the field app's time logs. */
export function CostingPanel({ jobId }: { jobId: string }) {
  const { data: c } = useQuery(jobCostingQuery(jobId));
  const { data: logs = [] } = useQuery(timeLogsQuery(jobId));
  const { data: company } = useQuery(companyQuery);
  if (!c) return null;
  const rows: [string, string][] = [
    ['Quoted (sell)', c.quoted ? formatMoney(c.quoted.sell) : '—'],
    ['Quoted cost', c.quoted ? formatMoney(c.quoted.cost) : '—'],
    ['Ordered', formatMoney(c.ordered)],
    ['Actual', formatMoney(c.actual)],
    ['Labour', `${hmm(c.labour.minutes)} · ${formatMoney(c.labour.cost)}`],
    ['Actual margin', c.actualMarginBp === null ? '—' : formatPct(c.actualMarginBp)],
  ];
  return (
    <Card withBorder component="section" aria-label="Costing">
      <Title order={3} mb="xs">
        Costing
      </Title>
      <Table aria-label="Costing">
        <Table.Tbody>
          {rows.map(([k, v]) => (
            <Table.Tr key={k}>
              <Table.Th>{k}</Table.Th>
              <Table.Td>{v}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {logs.length > 0 && company && (
        <Table.ScrollContainer minWidth={360} scrollAreaProps={{ type: 'auto' }} mt="sm">
          <Table aria-label="Time logs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Who</Table.Th>
                <Table.Th>In</Table.Th>
                <Table.Th>Out</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {logs.map((l) => (
                <TimeLogEdit
                  key={`${l.id}:${String(l.version)}`}
                  log={l}
                  jobId={jobId}
                  tz={company.timezone}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}

/** One time log; Edit corrects it from the office (F3). A stale version (409) offers Reload. */
function TimeLogEdit({ log, jobId, tz }: { log: TimeLog; jobId: string; tz: string }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [clockIn, setClockIn] = useState(toLocal(log.clockIn, tz));
  const [clockOut, setClockOut] = useState(log.clockOut ? toLocal(log.clockOut, tz) : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const refresh = () =>
    Promise.all(
      [timeLogsQuery(jobId).queryKey, jobCostingQuery(jobId).queryKey].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      timeLogsApi.update(log.id, {
        version: log.version,
        clockIn: fromLocal(clockIn, tz),
        clockOut: clockOut === '' ? null : fromLocal(clockOut, tz),
      }),
    onSuccess: refresh,
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const who = `${log.who}${log.source === 'office' ? ' (edited)' : ''}`;
  const shown = (t: string) => toLocal(t, tz).replace('T', ' ');
  if (!editing)
    return (
      <Table.Tr>
        <Table.Td>{who}</Table.Td>
        <Table.Td>{shown(log.clockIn)}</Table.Td>
        <Table.Td>{log.clockOut ? shown(log.clockOut) : 'Open'}</Table.Td>
        <Table.Td>
          <Button
            size="xs"
            variant="subtle"
            aria-label={`Edit ${log.who} ${shown(log.clockIn)}`}
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </Button>
        </Table.Td>
      </Table.Tr>
    );
  return (
    <Table.Tr>
      <Table.Td>{who}</Table.Td>
      <Table.Td>
        <TextInput
          type="datetime-local"
          aria-label="Clock in"
          value={clockIn}
          error={errors['clockIn']}
          onChange={(e) => {
            setClockIn(e.currentTarget.value);
          }}
        />
      </Table.Td>
      <Table.Td>
        <TextInput
          type="datetime-local"
          aria-label="Clock out"
          value={clockOut}
          error={errors['clockOut']}
          onChange={(e) => {
            setClockOut(e.currentTarget.value);
          }}
        />
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <Button
            size="xs"
            loading={save.isPending}
            disabled={clockIn === ''}
            onClick={() => {
              save.mutate();
            }}
          >
            Save
          </Button>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </Group>
        {Object.keys(errors).length === 0 && (
          <WriteError
            error={save.error}
            onReload={() => {
              void refresh();
            }}
          />
        )}
      </Table.Td>
    </Table.Tr>
  );
}
