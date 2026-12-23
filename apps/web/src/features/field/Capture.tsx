import {
  VisitTaskOutcomeSchema,
  type FieldDesign,
  type FieldMe,
  type FieldVisit,
  type VisitTask,
} from '@openglazier/contracts';
import { formatMeasured, parseLength } from '@openglazier/core/units';
import {
  Alert,
  Badge,
  Button,
  Chip,
  FileButton,
  Group,
  Image,
  Modal,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useEffect, useMemo, useState } from 'react';
import { fieldWrite } from './api.js';
import { TALL_LABEL, TOUCH, clock } from './ui.js';
import { StorageFullError, ensureRoom, type OutboxItem } from './outbox.js';
import { shrinkPhoto } from './photo.js';

/** What this phone has queued for one visit, laid over the server's copy until it syncs. */
export interface Pending {
  notes: { id: string; body: string }[];
  photos: { id: string; label: string; file: Blob }[];
  outcomes: Map<string, { outcome: VisitTask['outcome']; note: string }>;
  clockIns: { id: string; at: string }[];
  clockOuts: Map<string, string>;
  done: boolean;
}

export function pendingOf(items: readonly OutboxItem[], visitId: string): Pending {
  const p: Pending = {
    notes: [],
    photos: [],
    outcomes: new Map(),
    clockIns: [],
    clockOuts: new Map(),
    done: false,
  };
  for (const i of items) {
    if (i.visitId !== visitId || i.status === 'dropped') continue;
    const [, kind, id = '', action] = i.path.split('/').slice(1);
    if ('file' in i.body) {
      p.photos.push({ id: i.id, label: i.label, file: i.body.file });
      continue;
    }
    const body = i.body.json as Record<string, string>;
    if (action === 'notes') p.notes.push({ id: i.id, body: body['body'] ?? '' });
    if (kind === 'visit-tasks')
      p.outcomes.set(id, {
        outcome: body['outcome'] as VisitTask['outcome'],
        note: body['note'] ?? '',
      });
    if (action === 'clock-in') p.clockIns.push({ id: body['id'] ?? '', at: body['at'] ?? '' });
    if (action === 'clock-out') p.clockOuts.set(id, body['at'] ?? '');
    if (action === 'done') p.done = true;
  }
  return p;
}

const WAITING = (
  <Badge color="yellow" variant="light">
    Waiting to sync
  </Badge>
);

export function NoteForm({ visitId }: { visitId: string }) {
  const [body, setBody] = useState('');
  return (
    <Stack gap="xs">
      <Textarea
        label="Note"
        autosize
        minRows={2}
        value={body}
        onChange={(e) => {
          setBody(e.currentTarget.value);
        }}
      />
      <Button
        {...TOUCH}
        disabled={body.trim() === ''}
        onClick={() => {
          void fieldWrite.note(visitId, body.trim()).then(() => {
            setBody('');
          });
        }}
      >
        Add note
      </Button>
    </Stack>
  );
}

const TAGS = [
  ['before', 'Before'],
  ['after', 'After'],
  ['measurement', 'Measurement'],
  ['show_customer', 'Show customer'],
] as const;

/** The camera through a file input: no getUserMedia, so it works over plain HTTP too. */
export function PhotoCapture({ visitId }: { visitId: string }) {
  const [tags, setTags] = useState<string[]>([]);
  const [caption, setCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const take = async (files: File[]) => {
    setError(null);
    try {
      for (const f of files) {
        const small = await shrinkPhoto(f);
        await ensureRoom(small.size);
        await fieldWrite.photo(visitId, small, tags, caption.trim());
      }
      setCaption('');
    } catch (e) {
      if (!(e instanceof StorageFullError)) throw e;
      setError(e.message);
    }
  };
  return (
    <Stack gap="xs">
      <Chip.Group multiple value={tags} onChange={setTags}>
        <Group gap="xs">
          {TAGS.map(([value, label]) => (
            <Chip key={value} value={value} size="lg" styles={{ label: { height: 44 } }}>
              {label}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
      <TextInput
        label="Caption (optional)"
        value={caption}
        onChange={(e) => {
          setCaption(e.currentTarget.value);
        }}
      />
      <FileButton
        accept="image/*"
        multiple
        inputProps={{ capture: 'environment', 'aria-label': 'Photo files' }}
        onChange={(files) => {
          void take(files);
        }}
      >
        {(props) => (
          <Button {...props} {...TOUCH} variant="light">
            Take or add photos
          </Button>
        )}
      </FileButton>
      {error && <Alert color="red">{error}</Alert>}
    </Stack>
  );
}

/** Queued photos as object URLs, freed when the list changes. */
export function PendingPhotos({ photos }: { photos: Pending['photos'] }) {
  // Keyed by the queued ids: the outbox is re-read every second, and each read is a new array.
  const ids = photos.map((p) => p.id).join();
  const urls = useMemo(() => photos.map((p) => URL.createObjectURL(p.file)), [ids]);
  useEffect(
    () => () => {
      urls.forEach((u) => {
        URL.revokeObjectURL(u);
      });
    },
    [urls],
  );
  return photos.map((p, i) => (
    <Group key={p.id} gap="xs">
      <Image src={urls[i]} alt={p.label} w={80} h={80} fit="cover" radius="sm" />
      <Text size="sm">{p.label}</Text>
      {WAITING}
    </Group>
  ));
}

const CHOICES = [
  { value: 'complete', label: 'Complete' },
  { value: 'partial', label: 'Partial' },
  { value: 'unsuccessful', label: 'Unsuccessful' },
];
const OUTCOME_TEXT: Readonly<Record<VisitTask['outcome'], string>> = {
  pending: 'To do',
  complete: 'Complete',
  partial: 'Partial',
  unsuccessful: 'Unsuccessful',
};
const OUTCOME_COLOR: Readonly<Record<VisitTask['outcome'], string>> = {
  pending: 'gray',
  complete: 'teal',
  partial: 'orange',
  unsuccessful: 'red',
};

/** Complete, Partial or Unsuccessful; the last two need a note (Save stays disabled until then). */
function OutcomeDialog({
  visitId,
  task,
  onClose,
}: {
  visitId: string;
  task: VisitTask;
  onClose: () => void;
}) {
  const [outcome, setOutcome] = useState('complete');
  const [note, setNote] = useState('');
  const parsed = VisitTaskOutcomeSchema.safeParse({ outcome, note });
  const noteError = parsed.success
    ? undefined
    : parsed.error.issues.find((i) => i.path[0] === 'note');
  return (
    <Modal opened onClose={onClose} title={task.title}>
      <Stack gap="sm">
        <SegmentedControl
          fullWidth
          size="lg"
          data={CHOICES}
          value={outcome}
          onChange={setOutcome}
        />
        <Textarea
          label="What happened"
          autosize
          minRows={2}
          value={note}
          error={note !== '' || outcome !== 'complete' ? noteError?.message : undefined}
          onChange={(e) => {
            setNote(e.currentTarget.value);
          }}
        />
        <Button
          {...TOUCH}
          disabled={!parsed.success}
          onClick={() => {
            if (!parsed.success) return;
            void fieldWrite.outcome(visitId, task.id, task.title, parsed.data);
            onClose();
          }}
        >
          Save
        </Button>
      </Stack>
    </Modal>
  );
}

export function TaskList({
  visit,
  tasks,
  pending,
}: {
  visit: FieldVisit['visit'];
  tasks: readonly VisitTask[];
  pending: Pending;
}) {
  const [open, setOpen] = useState<VisitTask | null>(null);
  const closed = visit.status === 'DONE' || visit.status === 'CANCELLED';
  return (
    <Stack gap="xs">
      {tasks.map((t) => {
        const queued = pending.outcomes.get(t.id);
        const o = queued ?? { outcome: t.outcome, note: t.outcomeNote };
        return (
          <Group key={t.id} justify="space-between" wrap="nowrap">
            <div>
              <Text>{t.title}</Text>
              {o.note && (
                <Text size="sm" c="dimmed">
                  {o.note}
                </Text>
              )}
              <Group gap={4}>
                <Badge color={OUTCOME_COLOR[o.outcome]}>{OUTCOME_TEXT[o.outcome]}</Badge>
                {queued && WAITING}
              </Group>
            </div>
            {!closed && (
              <Button
                variant="default"
                {...TOUCH}
                aria-label={`Set outcome: ${t.title}`}
                onClick={() => {
                  setOpen(t);
                }}
              >
                Outcome
              </Button>
            )}
          </Group>
        );
      })}
      {open && (
        <OutcomeDialog
          visitId={visit.id}
          task={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </Stack>
  );
}

const minutes = (from: string, to: string) => {
  const m = Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));
  return `${String(Math.floor(m / 60))}:${String(m % 60).padStart(2, '0')}`;
};

/** One fix for the clock-in stamp, rounded to ~11 m; nothing when denied, slow or unavailable. */
function position(): Promise<{ lat: number; lng: number } | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        resolve({ lat: round(p.coords.latitude), lng: round(p.coords.longitude) });
      },
      () => {
        resolve(null);
      },
      { timeout: 5000, maximumAge: 60_000 },
    );
  });
}

/** This person's open log on the visit: the server's, or one queued on this phone. */
export function openLog(b: FieldVisit, me: FieldMe, pending: Pending) {
  const mine = b.timeLogs.find(
    (l) =>
      l.crewMemberId === me.crewMemberId && l.clockOut === null && !pending.clockOuts.has(l.id),
  );
  if (mine) return { id: mine.id, clockIn: mine.clockIn };
  const queued = pending.clockIns.find((c) => !pending.clockOuts.has(c.id));
  return queued && { id: queued.id, clockIn: queued.at };
}

export function ClockPanel({ b, me, pending }: { b: FieldVisit; me: FieldMe; pending: Pending }) {
  const open = openLog(b, me, pending);
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => {
      setNow(new Date().toISOString());
    }, 30_000);
    return () => {
      clearInterval(t);
    };
  }, [open]);
  const tz = me.timeZone;
  const queuedIns = pending.clockIns.filter((c) => !b.timeLogs.some((l) => l.id === c.id));
  return (
    <Stack gap="xs">
      {open ? (
        <Button
          {...TOUCH}
          color="orange"
          onClick={() => {
            void fieldWrite.clockOut(b.visit.id, open.id, new Date().toISOString());
          }}
        >
          {`Clock out (${minutes(open.clockIn, now)})`}
        </Button>
      ) : (
        <Button
          {...TOUCH}
          onClick={() => {
            void (me.stampLocation ? position() : Promise.resolve(null)).then((pos) =>
              fieldWrite.clockIn(b.visit.id, new Date().toISOString(), pos),
            );
          }}
        >
          Clock in
        </Button>
      )}
      {b.timeLogs.map((l) => {
        const out = l.clockOut ?? pending.clockOuts.get(l.id) ?? null;
        return (
          <Group key={l.id} gap="xs">
            <Text size="sm">
              {`${l.who}: ${clock(l.clockIn, tz)}–${out ? `${clock(out, tz)} (${minutes(l.clockIn, out)})` : 'now'}`}
            </Text>
            {l.clockOut === null && out && WAITING}
          </Group>
        );
      })}
      {queuedIns.map((c) => {
        const out = pending.clockOuts.get(c.id);
        return (
          <Group key={c.id} gap="xs">
            <Text size="sm">{`${me.name}: ${clock(c.at, tz)}–${out ? `${clock(out, tz)} (${minutes(c.at, out)})` : 'now'}`}</Text>
            {WAITING}
          </Group>
        );
      })}
    </Stack>
  );
}

interface Row {
  text: string;
  approximate: boolean;
}
const show = (ticks: number, metric: boolean) =>
  formatMeasured(ticks, 16, metric ? 'metric' : 'imperial');

/** One design's site measures; Save sends only the changed rows with the bundle's version. */
function DesignMeasures({
  visitId,
  d,
  metricDefault,
}: {
  visitId: string;
  d: FieldDesign;
  metricDefault: boolean;
}) {
  const [metric, setMetric] = useState(metricDefault);
  const initial = () =>
    Object.fromEntries(
      d.measures.map((m) => [
        m.path,
        { text: show(m.valueTicks, metric), approximate: m.accuracy === 'approximate' },
      ]),
    );
  const [rows, setRows] = useState<Record<string, Row>>(initial);
  const [saved, setSaved] = useState(false);
  const parsed = d.measures.map((m) => {
    const r = rows[m.path] ?? { text: '', approximate: false };
    const len = parseLength(r.text, metric ? 'mm' : 'in');
    const valueTicks = len.ok ? len.value.ticks : null;
    const accuracy = r.approximate ? ('approximate' as const) : ('accurate' as const);
    const changed = valueTicks !== m.valueTicks || accuracy !== m.accuracy;
    return { m, r, valueTicks, accuracy, changed, error: len.ok ? undefined : len.error.message };
  });
  const changes = parsed.filter((p) => p.changed && p.valueTicks !== null);
  const bad = parsed.some((p) => p.error !== undefined);
  const set = (path: string, next: Partial<Row>) => {
    setSaved(false);
    setRows((all) => ({
      ...all,
      [path]: { ...(all[path] ?? { text: '', approximate: false }), ...next },
    }));
  };
  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text fw={600}>{`${d.item} · ${d.name}`}</Text>
        <Switch
          styles={TALL_LABEL}
          label="Metric"
          checked={metric}
          onChange={(e) => {
            const m = e.currentTarget.checked;
            setMetric(m);
            setRows(
              Object.fromEntries(
                parsed.map((p) => [
                  p.m.path,
                  { ...p.r, text: p.valueTicks === null ? p.r.text : show(p.valueTicks, m) },
                ]),
              ),
            );
          }}
        />
      </Group>
      {parsed.map(({ m, r, error }) => (
        <Stack key={m.path} gap={4}>
          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              size="md"
              label={m.label}
              value={r.text}
              error={error}
              onChange={(e) => {
                set(m.path, { text: e.currentTarget.value });
              }}
            />
            <Switch
              styles={TALL_LABEL}
              label="Approximate"
              checked={r.approximate}
              onChange={(e) => {
                set(m.path, { approximate: e.currentTarget.checked });
              }}
              mb={8}
            />
          </Group>
          {r.approximate && (
            <Text size="sm" c="orange">
              Ordering is blocked until this is re-measured
            </Text>
          )}
        </Stack>
      ))}
      <Button
        {...TOUCH}
        disabled={bad || changes.length === 0}
        onClick={() => {
          void fieldWrite.measures(
            visitId,
            d.designId,
            d.version,
            changes.map((c) => ({
              path: c.m.path,
              valueTicks: c.valueTicks ?? 0,
              accuracy: c.accuracy,
            })),
          );
          setSaved(true);
        }}
      >
        Save measures
      </Button>
      {saved && WAITING}
    </Stack>
  );
}

export function MeasuresForm({ b, me }: { b: FieldVisit; me: FieldMe }) {
  if (b.designs.length === 0) return <Text c="dimmed">No designs to measure on this visit.</Text>;
  return b.designs.map((d) => (
    <DesignMeasures
      key={`${d.designId}-${String(d.version)}`}
      visitId={b.visit.id}
      d={d}
      metricDefault={me.units === 'metric'}
    />
  ));
}
