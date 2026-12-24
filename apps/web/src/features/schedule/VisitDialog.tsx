import {
  zonedParts,
  zonedToUtc,
  type BlockedTime,
  type CrewMember,
  type SchedulingSettings,
  type Visit,
  type VisitTask,
  type WorkOrderKind,
} from '@openglazier/contracts';
import {
  Alert,
  Badge,
  Button,
  CopyButton,
  Fieldset,
  Group,
  Image,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { visitFieldQuery } from '../field/api.js';
import { WriteError } from '../jobs/WriteError.js';
import {
  blocksApi,
  crewQuery,
  invalidateVisits,
  schedulingSettingsQuery,
  visitsApi,
} from './api.js';
import { dayLabel, nextWeekday } from './layout.js';
import { KIND } from './TimeGrid.js';
import { OnMyWayButton } from '../messages/MessagesPanel.js';

const MIN = 60_000;
const hh = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** Crew choices: active members, plus inactive ones already on the visit (shown, not offered). */
const crewData = (crew: readonly CrewMember[], keep: readonly string[]) =>
  crew
    .filter((c) => c.active || keep.includes(c.id))
    .map((c) => ({ value: c.id, label: c.name, disabled: !c.active }));
const swatch = (crew: readonly CrewMember[]) =>
  function CrewOption({ option }: { option: { value: string; label: string } }) {
    const color = crew.find((c) => c.id === option.value)?.color;
    return (
      <Group gap={6} wrap="nowrap">
        <span aria-hidden style={{ width: 10, height: 10, borderRadius: 5, background: color }} />
        {option.label}
      </Group>
    );
  };

export type VisitTarget =
  | { visit: Visit; wo?: undefined }
  | { visit?: undefined; wo: { id: string; number: string; kind: WorkOrderKind } };

/** Book a work order or edit a visit: the keyboard and touch way to do what drag does. */
export function VisitDialog({ onClose, ...target }: VisitTarget & { onClose: () => void }) {
  const number = target.visit?.workOrderNumber ?? target.wo?.number ?? '';
  const { data: company } = useQuery(companyQuery);
  const { data: settings } = useQuery(schedulingSettingsQuery);
  const { data: crew } = useQuery(crewQuery);
  return (
    <Modal
      opened
      onClose={onClose}
      title={target.visit ? `Visit ${number}` : `Schedule ${number}`}
      size="lg"
    >
      {company && settings && crew ? (
        <VisitForm
          target={target}
          tz={company.timezone}
          settings={settings}
          crew={crew}
          onClose={onClose}
        />
      ) : (
        <Loader aria-label="Loading" />
      )}
    </Modal>
  );
}

function VisitForm({
  target,
  tz,
  settings,
  crew,
  onClose,
}: {
  target: VisitTarget;
  tz: string;
  settings: SchedulingSettings;
  crew: readonly CrewMember[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const v = target.visit;
  const kind = v?.kind ?? target.wo?.kind ?? 'measure';
  const start = v ? zonedParts(v.startsAt, tz) : null;
  const [date, setDate] = useState(start?.date ?? nextWeekday(zonedParts(new Date(), tz).date));
  const [time, setTime] = useState(start?.time ?? '08:00');
  const [minutes, setMinutes] = useState<number | string>(
    v ? (Date.parse(v.endsAt) - Date.parse(v.startsAt)) / MIN : settings.defaultMinutes[kind],
  );
  const [arrival, setArrival] = useState<number | string>(v?.arrivalWindowMinutes ?? 120);
  const [crewIds, setCrewIds] = useState<string[]>(v?.crewMemberIds ?? []);
  const [highlight, setHighlight] = useState(v?.highlight ?? '');
  const [notes, setNotes] = useState(v?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Visit | null>(null);
  const [sharing, setSharing] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const startsAt = date !== '' && time !== '' ? zonedToUtc(date, time, tz) : null;
  const body = () => {
    const s = startsAt ?? new Date(Number.NaN);
    return {
      startsAt: s.toISOString(),
      endsAt: new Date(s.getTime() + Number(minutes) * MIN).toISOString(),
      arrivalWindowMinutes: Number(arrival),
      crewMemberIds: crewIds,
      highlight: highlight.trim(),
      notes,
    };
  };
  const after = async (next: Visit) => {
    await invalidateVisits(queryClient);
    if (next.conflicts.length > 0) setSaved(next);
    else onClose();
  };
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      v
        ? visitsApi.update(v.id, { ...body(), version: v.version })
        : visitsApi.create(target.wo.id, body()),
    onSuccess: after,
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const cancel = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => visitsApi.cancel(v?.id ?? '', v?.version ?? 0),
    onSuccess: async () => {
      await invalidateVisits(queryClient);
      onClose();
    },
  });
  const moved =
    v !== undefined &&
    startsAt !== null &&
    (startsAt.getTime() !== Date.parse(v.startsAt) ||
      startsAt.getTime() + Number(minutes) * MIN !== Date.parse(v.endsAt) ||
      Number(arrival) !== v.arrivalWindowMinutes);
  // A DONE visit can't be edited, moved or cancelled (409 ILLEGAL_TRANSITION).
  const done = v?.status === 'DONE';
  const warnings = ((saved ?? v)?.conflicts ?? []).filter(
    (c) => !(done && c.code === 'MATERIALS_NOT_READY'), // the install already happened
  );
  const crewError = Object.entries(errors).find(([k]) => k.startsWith('crewMemberIds'))?.[1];

  if (saved)
    return (
      <Stack gap="sm">
        <Alert color="yellow" title="Saved with warnings">
          <Stack gap={2}>
            {warnings.map((c) => (
              <Text key={`${c.code}${c.otherVisitId ?? ''}${c.crewMemberId ?? ''}`} size="sm">
                {c.message}
              </Text>
            ))}
          </Stack>
        </Alert>
        <Button onClick={onClose}>Done</Button>
      </Stack>
    );

  return (
    <Stack gap="sm">
      {v && (
        <Group gap="xs">
          <Text>{`${KIND[v.kind]} · ${v.customerName} · ${v.jobNumber} ${v.jobTitle}`}</Text>
          {v.status === 'CONFIRMED' && <Badge color="green">Confirmed</Badge>}
          {v.status === 'CHANGE_REQUESTED' && <Badge color="orange">Change requested</Badge>}
          {v.status === 'DONE' && <Badge color="teal">Done</Badge>}
        </Group>
      )}
      {v?.siteAddress && (
        <Text size="sm" c="dimmed">
          {v.siteAddress}
        </Text>
      )}
      {v?.changeRequest && v.status === 'CHANGE_REQUESTED' && (
        <Alert color="orange" title="The customer asked for another time">
          {v.changeRequest.message}
        </Alert>
      )}
      {warnings.length > 0 && (
        <Alert color="yellow" title="Warnings">
          <Stack gap={2}>
            {warnings.map((c) => (
              <Text key={`${c.code}${c.otherVisitId ?? ''}${c.crewMemberId ?? ''}`} size="sm">
                {c.message}
              </Text>
            ))}
          </Stack>
        </Alert>
      )}
      <WriteError
        error={save.error ?? cancel.error}
        onReload={() => {
          save.reset();
          void invalidateVisits(queryClient);
          onClose();
        }}
      />
      {v && <OnSite visitId={v.id} tz={tz} />}
      <Fieldset variant="unstyled" disabled={done}>
        <Stack gap="sm">
          <Group grow align="start">
            <TextInput
              type="date"
              label="Date"
              value={date}
              onChange={(e) => {
                setDate(e.currentTarget.value);
              }}
            />
            <TextInput
              type="time"
              label="Start"
              step={900}
              value={time}
              onChange={(e) => {
                setTime(e.currentTarget.value);
              }}
            />
          </Group>
          <Text size="xs" c="dimmed">{`Times are in ${tz}.`}</Text>
          {moved && (v.status === 'CONFIRMED' || v.status === 'CHANGE_REQUESTED') && (
            <Text c="orange" size="sm">
              Needs the customer to confirm again
            </Text>
          )}
          <Group grow align="start">
            <NumberInput
              label="Length (minutes)"
              min={15}
              max={960}
              step={15}
              allowDecimal={false}
              value={minutes}
              error={errors['endsAt']}
              onChange={setMinutes}
            />
            <NumberInput
              label="Arrival window (minutes)"
              min={0}
              max={480}
              step={15}
              allowDecimal={false}
              value={arrival}
              error={errors['arrivalWindowMinutes']}
              onChange={setArrival}
            />
          </Group>
          <MultiSelect
            label="Crew"
            data={crewData(crew, crewIds)}
            renderOption={swatch(crew)}
            value={crewIds}
            error={crewError}
            onChange={setCrewIds}
            maxValues={10}
          />
          <TextInput
            label="Highlight"
            description="A short flag on the calendar card, such as Bring the big ladder"
            maxLength={80}
            value={highlight}
            onChange={(e) => {
              setHighlight(e.currentTarget.value);
            }}
          />
          <Textarea
            label="Notes"
            autosize
            minRows={2}
            maxLength={2000}
            value={notes}
            onChange={(e) => {
              setNotes(e.currentTarget.value);
            }}
          />
        </Stack>
      </Fieldset>
      {/* Sticky: on a phone the form outgrows the dialog, and Save must not need a scroll. */}
      <Group
        justify="space-between"
        pos="sticky"
        bottom={0}
        py="xs"
        bg="var(--mantine-color-body)"
        style={{ zIndex: 1 }}
      >
        <Group gap="xs">
          {v && (
            <>
              {!done && (
                <Button
                  variant="light"
                  onClick={() => {
                    setSharing(true);
                  }}
                >
                  Send appointment link
                </Button>
              )}
              {!done && <OnMyWayButton visitId={v.id} />}
              {v.directionsUrl && (
                <Button
                  component="a"
                  variant="default"
                  href={v.directionsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Directions
                </Button>
              )}
              <Button
                variant="subtle"
                color="red"
                disabled={done}
                loading={cancel.isPending}
                onClick={() => {
                  if (cancelling) cancel.mutate();
                  else setCancelling(true);
                }}
              >
                {cancelling ? 'Yes, cancel this visit' : 'Cancel visit'}
              </Button>
            </>
          )}
        </Group>
        <Button
          disabled={done}
          loading={save.isPending}
          onClick={() => {
            if (startsAt === null) setErrors({ endsAt: 'Pick a date and start time' });
            else save.mutate();
          }}
        >
          Save
        </Button>
      </Group>
      {sharing && v && (
        <AppointmentLinkDialog
          visit={v}
          tz={tz}
          onClose={() => {
            setSharing(false);
          }}
        />
      )}
    </Stack>
  );
}

const OUTCOME: Readonly<Record<VisitTask['outcome'], [string, string]>> = {
  pending: ['Pending', 'gray'],
  complete: ['Complete', 'green'],
  partial: ['Partial', 'orange'],
  unsuccessful: ['Unsuccessful', 'red'],
};
const stamp = (t: string, tz: string) => {
  const p = zonedParts(t, tz);
  return `${dayLabel(p.date)} ${p.time}`;
};

/** What the field app recorded (read-only): task outcomes, time logs and the sign-off. */
function OnSite({ visitId, tz }: { visitId: string; tz: string }) {
  const { data: r } = useQuery(visitFieldQuery(visitId));
  if (!r) return null;
  const touched = r.tasks.some((t) => t.outcome !== 'pending');
  if (!touched && r.timeLogs.length === 0 && r.signOff === null) return null;
  return (
    <Stack gap="xs" component="section" aria-label="On site">
      <Text fw={600}>On site</Text>
      {r.tasks.map((t) => (
        <Stack key={t.id} gap={0}>
          <Group gap="xs" wrap="nowrap">
            <Badge size="sm" color={OUTCOME[t.outcome][1]}>
              {OUTCOME[t.outcome][0]}
            </Badge>
            <Text size="sm">{t.title}</Text>
          </Group>
          {t.outcomeNote !== '' && (
            <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
              {t.outcomeNote}
            </Text>
          )}
        </Stack>
      ))}
      {r.timeLogs.length > 0 && (
        <Table aria-label="Time on site">
          <Table.Tbody>
            {r.timeLogs.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>{l.who}</Table.Td>
                <Table.Td>{`${stamp(l.clockIn, tz)} – ${l.clockOut ? zonedParts(l.clockOut, tz).time : 'still on site'}`}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {r.signOff && (
        <Stack gap={4}>
          <Text size="sm">{`Signed off by ${r.signOff.name}, ${stamp(r.signOff.at, tz)}`}</Text>
          {r.signOff.signatureUrl && (
            <Image
              src={r.signOff.signatureUrl}
              alt={`Signature of ${r.signOff.name}`}
              h={80}
              w="auto"
              fit="contain"
              bg="white"
              radius="sm"
            />
          )}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * The customer's confirm-or-change link, as quotes' SendDialog: copy, email or text it.
 * shortcut: mailto/sms open the owner's apps, upgrade to MailTransport in Phase 9.
 */
export function AppointmentLinkDialog({
  visit: v,
  tz,
  onClose,
}: {
  visit: Visit;
  tz: string;
  onClose: () => void;
}) {
  const mint = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => visitsApi.link(v.id),
  });
  const url = mint.data?.url ?? null;
  const p = zonedParts(v.startsAt, tz);
  const until = zonedParts(new Date(Date.parse(v.startsAt) + v.arrivalWindowMinutes * MIN), tz);
  const when = `${dayLabel(p.date)}, arriving between ${p.time} and ${until.time}`;
  const message = `Your ${KIND[v.kind].toLowerCase()} visit is booked for ${when}. Please confirm or ask for another time: ${url ?? ''}`;
  return (
    <Modal opened onClose={onClose} title={`Appointment link for ${v.workOrderNumber}`}>
      <Stack gap="sm">
        {url === null ? (
          <Button
            loading={mint.isPending}
            onClick={() => {
              mint.mutate();
            }}
          >
            Create link
          </Button>
        ) : (
          <>
            <TextInput
              label="Customer link"
              readOnly
              value={url}
              onFocus={(e) => {
                e.currentTarget.select();
              }}
            />
            <Group gap="xs">
              <CopyButton value={url}>
                {({ copied, copy }) => (
                  <Button onClick={copy} color={copied ? 'teal' : undefined}>
                    {copied ? 'Copied' : 'Copy link'}
                  </Button>
                )}
              </CopyButton>
              <Button
                component="a"
                variant="default"
                href={`mailto:?subject=${encodeURIComponent(`Your appointment ${v.workOrderNumber}`)}&body=${encodeURIComponent(message)}`}
              >
                Email
              </Button>
              <Button
                component="a"
                variant="default"
                href={`sms:?&body=${encodeURIComponent(message)}`}
              >
                Text
              </Button>
            </Group>
          </>
        )}
        {mint.error && (
          <Text c="red" size="sm">
            {errorMessage(mint.error)}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          Reminder emails start in a later phase. Each link works until 30 days after the visit.
        </Text>
      </Stack>
    </Modal>
  );
}

/** Blocked time (S3) for everyone or one crew member: make one, or remove one. */
export function BlockDialog({
  date: shown,
  block,
  tz,
  hours,
  crew,
  onClose,
}: {
  date: string;
  block?: BlockedTime;
  tz: string;
  hours: readonly [number, number];
  crew: readonly CrewMember[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [who, setWho] = useState('everyone');
  const [date, setDate] = useState(shown);
  const [from, setFrom] = useState(hh(hours[0]));
  const [to, setTo] = useState(hours[1] >= 24 ? '23:59' : hh(hours[1]));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ['blocked-time'] });
    await invalidateVisits(queryClient);
    onClose();
  };
  const create = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      blocksApi.create({
        crewMemberId: who === 'everyone' ? null : who,
        startsAt: zonedToUtc(date, from, tz).toISOString(),
        endsAt: zonedToUtc(date, to, tz).toISOString(),
        reason: reason.trim(),
      }),
    onSuccess: done,
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const remove = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => blocksApi.remove(block?.id ?? ''),
    onSuccess: done,
  });
  const error = create.error ?? remove.error;
  return (
    <Modal opened onClose={onClose} title={block ? 'Blocked time' : 'Block time'}>
      {block ? (
        <Stack gap="sm">
          <Text>{`${dayLabel(zonedParts(block.startsAt, tz).date)} ${zonedParts(block.startsAt, tz).time} – ${dayLabel(zonedParts(block.endsAt, tz).date)} ${zonedParts(block.endsAt, tz).time}`}</Text>
          <Text c="dimmed">{block.reason}</Text>
          <Button
            color="red"
            loading={remove.isPending}
            onClick={() => {
              remove.mutate();
            }}
          >
            Remove blocked time
          </Button>
        </Stack>
      ) : (
        <Stack gap="sm">
          <Select
            label="Who"
            allowDeselect={false}
            data={[
              { value: 'everyone', label: 'Everyone' },
              ...crew.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name })),
            ]}
            value={who}
            onChange={(v) => {
              if (v) setWho(v);
            }}
          />
          <TextInput
            type="date"
            label="Date"
            value={date}
            onChange={(e) => {
              setDate(e.currentTarget.value);
            }}
          />
          <Group grow>
            <TextInput
              type="time"
              label="From"
              step={900}
              value={from}
              onChange={(e) => {
                setFrom(e.currentTarget.value);
              }}
            />
            <TextInput
              type="time"
              label="To"
              step={900}
              value={to}
              error={errors['endsAt']}
              onChange={(e) => {
                setTo(e.currentTarget.value);
              }}
            />
          </Group>
          <TextInput
            label="Reason"
            maxLength={200}
            value={reason}
            onChange={(e) => {
              setReason(e.currentTarget.value);
            }}
          />
          <Button
            loading={create.isPending}
            disabled={date === '' || from === '' || to === ''}
            onClick={() => {
              create.mutate();
            }}
          >
            Block
          </Button>
        </Stack>
      )}
      {error && !Object.keys(errors).length && (
        <Alert color="red" mt="sm">
          {errorMessage(error)}
        </Alert>
      )}
    </Modal>
  );
}
