import {
  type CalendarFeedCreated,
  type CrewMember,
  type PairingLink,
  type SchedulingSettings,
} from '@openglazier/contracts';
import {
  Alert,
  Anchor,
  Button,
  Card,
  ColorInput,
  CopyButton,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { applyFieldErrors, errorMessage } from '../../api/client.js';
import { devicesApi, devicesQuery, fieldSettingsApi, fieldSettingsQuery } from '../field/api.js';
import {
  calendarFeedQuery,
  crewApi,
  crewQuery,
  feedApi,
  schedulingSettingsApi,
  schedulingSettingsQuery,
} from './api.js';

/** One crew member: rename, recolour, (de)activate; or a blank row that adds one. */
function CrewRow({ member }: { member?: CrewMember }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(member?.name ?? '');
  const [color, setColor] = useState(member?.color ?? '#1c7ed6');
  const [active, setActive] = useState(member?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), color: color.toLowerCase(), active };
      return member
        ? crewApi.update(member.id, { ...body, version: member.version })
        : crewApi.create(body);
    },
    onSuccess: async () => {
      if (!member) setName('');
      await queryClient.invalidateQueries({ queryKey: crewQuery.queryKey });
    },
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const label = member ? `${member.name}: ` : 'New crew member: ';
  return (
    <Group align="end" wrap="wrap">
      <TextInput
        label="Name"
        aria-label={`${label}name`}
        maxLength={60}
        value={name}
        error={errors['name']}
        onChange={(e) => {
          setName(e.currentTarget.value);
        }}
      />
      <ColorInput
        label="Colour"
        aria-label={`${label}colour`}
        format="hex"
        value={color}
        error={errors['color']}
        onChange={setColor}
        w={130}
      />
      {member && (
        <Switch
          label="Active"
          aria-label={`${label}active`}
          checked={active}
          onChange={(e) => {
            setActive(e.currentTarget.checked);
          }}
          mb={8}
        />
      )}
      <Button
        loading={save.isPending}
        onClick={() => {
          if (name.trim() === '') setErrors({ name: 'Required' });
          else save.mutate();
        }}
      >
        {member ? 'Save' : 'Add crew member'}
      </Button>
      {member && <Phones member={member} />}
    </Group>
  );
}

const seenFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });

/** ADR-013: a crew member's paired phones; pair one (a single-use 15-minute link) or revoke one. */
function Phones({ member }: { member: CrewMember }) {
  const queryClient = useQueryClient();
  const devices = useQuery(devicesQuery(member.id));
  const [link, setLink] = useState<PairingLink | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: devicesQuery(member.id).queryKey });
  const pair = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => devicesApi.pair(member.id),
    onSuccess: setLink,
  });
  const revoke = useMutation({
    meta: { inlineErrors: true },
    mutationFn: devicesApi.revoke,
    onSuccess: refresh,
  });
  const live = (devices.data ?? []).filter((d) => d.revokedAt === null);
  return (
    <Stack gap={4} w="100%" component="section" aria-label={`${member.name}: phones`}>
      <Group gap="xs">
        <Text size="sm" fw={500}>
          Phones
        </Text>
        {member.active && (
          <Button
            size="xs"
            variant="light"
            loading={pair.isPending}
            onClick={() => {
              pair.mutate();
            }}
          >
            Pair a phone
          </Button>
        )}
      </Group>
      {live.length === 0 && (
        <Text size="xs" c="dimmed">
          No phone paired.
        </Text>
      )}
      {live.map((d) => (
        <Group key={d.id} gap="xs">
          <Text size="sm">{d.label}</Text>
          <Text size="xs" c="dimmed">
            {d.lastSeenAt
              ? `Last seen ${seenFormat.format(new Date(d.lastSeenAt))}`
              : 'Not used yet'}
          </Text>
          <Button
            size="xs"
            variant="subtle"
            color="red"
            aria-label={`Revoke ${d.label}`}
            onClick={() => {
              revoke.mutate(d.id);
            }}
          >
            Revoke
          </Button>
        </Group>
      ))}
      {(pair.error ?? revoke.error) && (
        <Text c="red" size="sm">
          {errorMessage(pair.error ?? revoke.error)}
        </Text>
      )}
      {link && (
        <PairDialog
          name={member.name}
          link={link}
          onClose={() => {
            setLink(null);
            void refresh();
          }}
        />
      )}
    </Stack>
  );
}

/** The pairing link, shown once: copy, text or email it, before the countdown runs out. */
function PairDialog({
  name,
  link,
  onClose,
}: {
  name: string;
  link: PairingLink;
  onClose: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(t);
    };
  }, []);
  const left = Math.max(0, Math.ceil((Date.parse(link.expiresAt) - now) / 1000));
  const message = `Open this on your phone to get your visits: ${link.url}`;
  return (
    <Modal opened onClose={onClose} title={`Pair a phone for ${name}`}>
      <Stack gap="sm">
        <Text size="sm">
          Open the link on the crew member's phone. It works once; after that the phone sees only
          their own visits, and you can revoke it here.
        </Text>
        <TextInput
          label="Pairing link"
          readOnly
          value={link.url}
          onFocus={(e) => {
            e.currentTarget.select();
          }}
        />
        <Group gap="xs">
          <CopyButton value={link.url}>
            {({ copied, copy }) => (
              <Button onClick={copy} color={copied ? 'teal' : undefined}>
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            )}
          </CopyButton>
          <Button
            component="a"
            variant="default"
            href={`sms:?&body=${encodeURIComponent(message)}`}
          >
            Text
          </Button>
          <Button
            component="a"
            variant="default"
            href={`mailto:?subject=${encodeURIComponent('Your OpenGlazier phone link')}&body=${encodeURIComponent(message)}`}
          >
            Email
          </Button>
        </Group>
        <Text size="sm" c={left > 0 ? 'orange' : 'red'} role="timer">
          {left > 0
            ? `Expires in ${String(Math.floor(left / 60))}:${String(left % 60).padStart(2, '0')}. This link is shown once.`
            : 'This link has expired. Close and pair again.'}
        </Text>
      </Stack>
    </Modal>
  );
}

/** Settings → Field: whether a clock-in stamps the phone's location (F4). */
export function FieldSettingsPanel() {
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(fieldSettingsQuery);
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: fieldSettingsApi.save,
    onSuccess: (v) => {
      queryClient.setQueryData(fieldSettingsQuery.queryKey, v);
    },
  });
  return (
    <Stack gap="sm">
      <Switch
        label="Stamp the location on clock-in"
        description="The phone sends one location fix, rounded to about 11 m, when someone clocks in. Off: no location is sent."
        checked={data.stampLocation}
        disabled={save.isPending}
        onChange={(e) => {
          save.mutate({ stampLocation: e.currentTarget.checked });
        }}
      />
      {save.error && <Alert color="red">{errorMessage(save.error)}</Alert>}
    </Stack>
  );
}

function Defaults() {
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(schedulingSettingsQuery);
  const [s, setS] = useState<SchedulingSettings>(data);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => schedulingSettingsApi.save(s),
    onSuccess: (v) => {
      setErrors({});
      queryClient.setQueryData(schedulingSettingsQuery.queryKey, v);
    },
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const num = (
    label: string,
    path: string,
    value: number,
    set: (n: number) => void,
    max: number,
  ) => (
    <NumberInput
      label={label}
      min={0}
      max={max}
      allowDecimal={false}
      value={value}
      error={errors[path]}
      onChange={(v) => {
        set(Number(v) || 0);
      }}
    />
  );
  const minutes = (k: keyof SchedulingSettings['defaultMinutes'], label: string) =>
    num(
      `${label} visit (minutes)`,
      `defaultMinutes.${k}`,
      s.defaultMinutes[k],
      (n) => {
        setS({ ...s, defaultMinutes: { ...s.defaultMinutes, [k]: n } });
      },
      960,
    );
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        The starting values are SYNTHETIC examples; set your own.
      </Text>
      <Group grow>
        {minutes('measure', 'Measure')}
        {minutes('install', 'Install')}
        {minutes('service', 'Service')}
      </Group>
      <Group grow>
        {num(
          'Travel buffer (minutes)',
          'travelBufferMinutes',
          s.travelBufferMinutes,
          (n) => {
            setS({ ...s, travelBufferMinutes: n });
          },
          240,
        )}
        {num(
          'Reminder (hours before, 0 = off)',
          'reminderHoursBefore',
          s.reminderHoursBefore,
          (n) => {
            setS({ ...s, reminderHoursBefore: n });
          },
          168,
        )}
      </Group>
      <Group grow>
        {num(
          'Day starts (hour)',
          'dayStartHour',
          s.dayStartHour,
          (n) => {
            setS({ ...s, dayStartHour: n });
          },
          23,
        )}
        {num(
          'Day ends (hour)',
          'dayEndHour',
          s.dayEndHour,
          (n) => {
            setS({ ...s, dayEndHour: n });
          },
          24,
        )}
        <Select
          label="Week starts on"
          allowDeselect={false}
          data={[
            { value: 'monday', label: 'Monday' },
            { value: 'sunday', label: 'Sunday' },
          ]}
          value={s.weekStartsOn}
          onChange={(v) => {
            if (v === 'monday' || v === 'sunday') setS({ ...s, weekStartsOn: v });
          }}
        />
      </Group>
      {save.error && Object.keys(errors).length === 0 && (
        <Alert color="red">{errorMessage(save.error)}</Alert>
      )}
      <Group>
        <Button
          loading={save.isPending}
          onClick={() => {
            save.mutate();
          }}
        >
          Save
        </Button>
        {save.isSuccess && <Text c="green">Saved</Text>}
      </Group>
    </Stack>
  );
}

const sinceFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' });

/** S9: one read-only feed of every visit; its URL is shown once, as the api keeps only a hash. */
function CalendarFeed() {
  const queryClient = useQueryClient();
  const { data: feed } = useSuspenseQuery(calendarFeedQuery);
  const [created, setCreated] = useState<CalendarFeedCreated | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: calendarFeedQuery.queryKey });
  const rotate = useMutation({
    meta: { inlineErrors: true },
    mutationFn: feedApi.rotate,
    onSuccess: async (c) => {
      setCreated(c);
      await refresh();
    },
  });
  const revoke = useMutation({
    meta: { inlineErrors: true },
    mutationFn: feedApi.revoke,
    onSuccess: async () => {
      setCreated(null);
      await refresh();
    },
  });
  const error = rotate.error ?? revoke.error;
  return (
    <Card withBorder component="section" aria-label="Calendar feed">
      <Title order={3} size="h4" mb="xs">
        Calendar feed
      </Title>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Subscribe from a phone or desktop calendar to see every visit. Anyone with the link sees
          customer names and addresses, so keep it private.
        </Text>
        {created && (
          <>
            <TextInput label="Feed link" readOnly value={created.url} />
            <Group gap="xs">
              <CopyButton value={created.url}>
                {({ copied, copy }) => (
                  <Button onClick={copy} color={copied ? 'teal' : undefined}>
                    {copied ? 'Copied' : 'Copy link'}
                  </Button>
                )}
              </CopyButton>
              <Anchor href={created.webcalUrl}>Subscribe on this device</Anchor>
            </Group>
            <Text size="xs" c="orange">
              This link is shown once. Copy it now.
            </Text>
          </>
        )}
        {feed.active && feed.createdAt && (
          <Text size="sm">{`On since ${sinceFormat.format(new Date(feed.createdAt))}.`}</Text>
        )}
        <Group gap="xs">
          {feed.active ? (
            <>
              <Button
                variant="light"
                loading={rotate.isPending}
                onClick={() => {
                  rotate.mutate();
                }}
              >
                Regenerate (the old link stops working)
              </Button>
              <Button
                variant="subtle"
                color="red"
                loading={revoke.isPending}
                onClick={() => {
                  revoke.mutate();
                }}
              >
                Turn off
              </Button>
            </>
          ) : (
            <Button
              loading={rotate.isPending}
              onClick={() => {
                rotate.mutate();
              }}
            >
              Create link
            </Button>
          )}
        </Group>
        {error && <Alert color="red">{errorMessage(error)}</Alert>}
      </Stack>
    </Card>
  );
}

/** Settings → Scheduling: crew members, visit defaults and working day, the calendar feed. */
export function SchedulingSettingsPanel() {
  const { data: crew } = useSuspenseQuery(crewQuery);
  return (
    <Stack gap="lg">
      <section aria-label="Crew">
        <Title order={3} size="h4" mb="xs">
          Crew
        </Title>
        <Text size="sm" c="dimmed" mb="xs">
          People or trucks you book. They have no login: pair a phone to give one their own visits,
          and turn one off instead of deleting it.
        </Text>
        <Stack gap="xs">
          {crew.map((m) => (
            <CrewRow key={`${m.id}:${String(m.version)}`} member={m} />
          ))}
          <CrewRow key={`new:${String(crew.length)}`} />
        </Stack>
      </section>
      <section aria-label="Visits">
        <Title order={3} size="h4" mb="xs">
          Visits and working day
        </Title>
        <Defaults />
      </section>
      <CalendarFeed />
    </Stack>
  );
}
