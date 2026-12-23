import { formatCut } from '@openglazier/core/units';
import type { FieldMe, FieldVisit } from '@openglazier/contracts';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Image,
  Modal,
  Paper,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../api/client.js';
import { fieldMeQuery, fieldVisitQuery, useOutbox } from './api.js';
import {
  ClockPanel,
  MeasuresForm,
  NoteForm,
  PendingPhotos,
  PhotoCapture,
  TaskList,
  pendingOf,
} from './Capture.js';
import { FinishPanel } from './FinishPanel.js';
import { TOUCH, clock } from './ui.js';
import { StatusBadge } from './TodayPage.js';

const SECTIONS = [
  ['tasks', 'Tasks'],
  ['glass', 'Glass'],
  ['picking', 'Picking'],
  ['drawings', 'Drawings'],
  ['measures', 'Measures'],
  ['photos', 'Photos & notes'],
  ['time', 'Time'],
  ['finish', 'Finish'],
] as const;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Paper withBorder p="sm" id={id} component="section" aria-labelledby={`${id}-title`}>
      <Stack gap="xs">
        <Title order={2} size="h5" id={`${id}-title`}>
          {title}
        </Title>
        {children}
      </Stack>
    </Paper>
  );
}

function GlassList({ rows, units }: { rows: FieldVisit['glass']; units: FieldMe['units'] }) {
  if (rows.length === 0) return <Text c="dimmed">No glass on this work order.</Text>;
  return (
    <Table.ScrollContainer minWidth={300}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Panel</Table.Th>
            <Table.Th>Size</Table.Th>
            <Table.Th>Glass</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((g) => (
            <Table.Tr key={`${g.item}-${g.panelId}`}>
              <Table.Td>{g.item}</Table.Td>
              <Table.Td>{g.panelId}</Table.Td>
              <Table.Td>{`${formatCut(g.widthTicks, 16, units)} × ${formatCut(g.heightTicks, 16, units)}`}</Table.Td>
              <Table.Td>{g.glass}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/** Tick boxes are this phone's own (sessionStorage). shortcut: not synced, add a column if the crew share a list. */
function PickingList({
  visitId,
  rows,
  units,
}: {
  visitId: string;
  rows: FieldVisit['picking'];
  units: FieldMe['units'];
}) {
  const key = `og-picked:${visitId}`;
  const [picked, setPicked] = useState<string[]>(
    () => JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[],
  );
  if (rows.length === 0) return <Text c="dimmed">No hardware to pick.</Text>;
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
    sessionStorage.setItem(key, JSON.stringify(next));
    setPicked(next);
  };
  return (
    <Stack gap="xs">
      {rows.map((r) => {
        const id = `${r.sku}-${String(r.lengthTicks)}`;
        const length = r.lengthTicks === null ? '' : ` @ ${formatCut(r.lengthTicks, 16, units)}`;
        return (
          <Checkbox
            key={id}
            size="lg"
            checked={picked.includes(id)}
            onChange={() => {
              toggle(id);
            }}
            label={`${String(r.qty)} × ${r.sku}${length}`}
          />
        );
      })}
    </Stack>
  );
}

/** Drawings are only ever `<img>` data URLs: a script inside an SVG can't run there. */
const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

function Drawings({ drawings }: { drawings: FieldVisit['drawings'] }) {
  const [open, setOpen] = useState<{ src: string; alt: string } | null>(null);
  if (drawings.length === 0) return <Text c="dimmed">No drawings.</Text>;
  const views = drawings.flatMap((d) => [
    { src: svgUrl(d.plan), alt: `Plan of ${d.item}` },
    { src: svgUrl(d.elevation), alt: `Elevation of ${d.item}` },
  ]);
  return (
    <>
      <Group gap="xs">
        {views.map((v) => (
          <button
            key={v.alt}
            type="button"
            aria-label={`Open ${v.alt}`}
            style={{ padding: 0, border: 0, background: 'none', cursor: 'zoom-in' }}
            onClick={() => {
              setOpen(v);
            }}
          >
            {/* Drawings are black line work on paper, so they keep a white sheet in dark mode too. */}
            <Image
              src={v.src}
              alt={v.alt}
              w={160}
              h={120}
              fit="contain"
              bg="var(--mantine-color-white)"
              radius="sm"
            />
          </button>
        ))}
      </Group>
      <Modal
        opened={open !== null}
        onClose={() => {
          setOpen(null);
        }}
        fullScreen
        title={open?.alt}
      >
        {/* Native pinch zoom works on a plain image in a scrolling page. */}
        {open && (
          <img
            src={open.src}
            alt={open.alt}
            style={{ width: '100%', background: 'var(--mantine-color-white)' }}
          />
        )}
      </Modal>
    </>
  );
}

/** One visit on site, from the network or the copy saved on this phone. */
export function VisitPage() {
  const { id = '' } = useParams({ strict: false });
  const me = useQuery(fieldMeQuery).data?.data;
  const { data, error } = useQuery(fieldVisitQuery(id));
  const pending = pendingOf(useOutbox().items, id);
  if (error) return <Alert color="red">{errorMessage(error)}</Alert>;
  if (!data || !me) return null;
  const b = data.data;
  const v = b.visit;
  const tz = me.timeZone;
  return (
    <Stack gap="sm">
      {data.offline && (
        <Alert color="yellow">{`Offline copy from ${clock(b.fetchedAt, tz)}`}</Alert>
      )}
      <Stack gap={4}>
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Title order={2} size="h3">
            {v.customerName}
          </Title>
          <StatusBadge status={v.status} />
        </Group>
        <Text>{`${clock(v.startsAt, tz)}–${clock(v.endsAt, tz)} · ${v.workOrderNumber} · ${v.jobTitle}`}</Text>
        {v.siteAddress && <Text>{v.siteAddress}</Text>}
        {v.highlight && <Text fw={600}>{v.highlight}</Text>}
        <Group gap="xs">
          {b.customerPhone && (
            <Button component="a" href={`tel:${b.customerPhone}`} variant="light" {...TOUCH}>
              {`Call ${b.customerPhone}`}
            </Button>
          )}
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
        </Group>
        {b.accessNotes && <Text size="sm">{`Access: ${b.accessNotes}`}</Text>}
        {b.workOrderNotes && <Text size="sm">{`Notes: ${b.workOrderNotes}`}</Text>}
      </Stack>
      <Group gap={4} component="nav" aria-label="Sections">
        {SECTIONS.map(([anchor, label]) => (
          <Anchor key={anchor} href={`#${anchor}`} size="sm" px={6} py={10}>
            {label}
          </Anchor>
        ))}
      </Group>
      <Section id="tasks" title="Tasks">
        <TaskList visit={v} tasks={b.tasks} pending={pending} />
      </Section>
      <Section id="glass" title="Glass">
        <GlassList rows={b.glass} units={me.units} />
      </Section>
      <Section id="picking" title="Picking">
        <PickingList visitId={v.id} rows={b.picking} units={me.units} />
      </Section>
      <Section id="drawings" title="Drawings">
        <Drawings drawings={b.drawings} />
      </Section>
      <Section id="measures" title="Measures">
        <MeasuresForm b={b} me={me} />
      </Section>
      <Section id="photos" title="Photos & notes">
        <NoteForm visitId={v.id} />
        <PhotoCapture visitId={v.id} />
        {pending.notes.map((n) => (
          <Group key={n.id} gap="xs">
            <Text style={{ whiteSpace: 'pre-wrap' }}>{n.body}</Text>
            <Badge color="yellow" variant="light">
              Waiting to sync
            </Badge>
          </Group>
        ))}
        <PendingPhotos photos={pending.photos} />
        {b.entries.map((e) => (
          <Stack key={e.id} gap={4}>
            <Text size="xs" c="dimmed">
              {clock(e.createdAt, tz)}
            </Text>
            {e.body && <Text style={{ whiteSpace: 'pre-wrap' }}>{e.body}</Text>}
            {e.attachments
              .filter((a) => a.mime.startsWith('image/'))
              .map((a) => (
                <Image key={a.id} src={a.url} alt={e.body || 'Site photo'} maw={240} radius="sm" />
              ))}
          </Stack>
        ))}
      </Section>
      <Section id="time" title="Time">
        <ClockPanel b={b} me={me} pending={pending} />
      </Section>
      <Section id="finish" title="Finish">
        <FinishPanel b={b} me={me} pending={pending} />
      </Section>
    </Stack>
  );
}
