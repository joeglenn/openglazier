import {
  CHANNELS,
  TEMPLATE_VARS,
  type Channel,
  type MessageTemplate,
  type RemindersSettings,
} from '@openglazier/contracts';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  NativeSelect,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { TALL_LABEL, TOUCH } from '../field/ui.js';
import { integrationsQuery, messagesApi, remindersQuery, templatesQuery } from './api.js';

const CHANNEL: Readonly<Record<Channel, string>> = { email: 'Email', sms: 'Text message' };
const fieldErrors = (e: unknown) => (e instanceof ApiError ? e.fieldErrors : {});

/** What is configured on the server (keys live in its environment, never here). */
export function IntegrationsCard() {
  const { data: i } = useQuery(integrationsQuery);
  const [to, setTo] = useState('');
  const test = useMutation({ meta: { inlineErrors: true }, mutationFn: messagesApi.testEmail });
  if (!i) return <Loader aria-label="Loading" />;
  const rows = [
    [
      'Email',
      i.mail === 'smtp'
        ? 'Sending through SMTP'
        : 'Not set up: emails are only logged (set SMTP_URL)',
    ],
    [
      'Card payments',
      i.stripe === null
        ? 'Off: no Stripe keys'
        : i.stripe === 'live'
          ? 'Stripe, live'
          : 'Stripe, test mode',
    ],
    ['Text messages', i.sms ? 'Twilio' : 'Off: “On my way” opens your phone’s messages app'],
    ['AI drafts', i.llm ? 'On' : 'Off'],
  ] as const;
  return (
    <Card withBorder component="section" aria-label="Integrations">
      <Title order={3} mb="xs">
        Integrations
      </Title>
      <Table>
        <Table.Tbody>
          {rows.map(([k, v]) => (
            <Table.Tr key={k}>
              <Table.Th scope="row">{k}</Table.Th>
              <Table.Td>{v}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          test.mutate(to);
        }}
      >
        <Group align="end" mt="sm">
          <TextInput
            label="Send a test email to"
            type="email"
            style={{ flex: 1 }}
            value={to}
            error={fieldErrors(test.error)['to']}
            onChange={(e) => {
              setTo(e.currentTarget.value);
            }}
          />
          <Button {...TOUCH} type="submit" variant="light" loading={test.isPending}>
            Send test email
          </Button>
        </Group>
      </form>
      {test.data &&
        (test.data.ok ? (
          <Alert color="green" mt="xs">
            Test email accepted.
          </Alert>
        ) : (
          <Alert color="red" mt="xs" title="The mail server refused it">
            {test.data.error}
          </Alert>
        ))}
    </Card>
  );
}

const days = (d: readonly number[]) => d.join(', ');
const parseDays = (s: string) =>
  s
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);

function Rule({
  title,
  label,
  value,
  text,
  onText,
  onChange,
  errors,
  path,
}: {
  title: string;
  label: string;
  value: RemindersSettings['paymentDue'];
  text: string;
  onText: (s: string) => void;
  onChange: (v: RemindersSettings['paymentDue']) => void;
  errors: Record<string, string>;
  path: string;
}) {
  return (
    <Stack gap="xs">
      <Switch
        styles={TALL_LABEL}
        label={title}
        checked={value.enabled}
        onChange={(e) => {
          onChange({ ...value, enabled: e.currentTarget.checked });
        }}
      />
      <TextInput
        label={label}
        description="Up to three, e.g. 3, 7"
        value={text}
        error={Object.entries(errors).find(([k]) => k.startsWith(`${path}.days`))?.[1]}
        onChange={(e) => {
          onText(e.currentTarget.value);
        }}
      />
      <Checkbox.Group
        label="Send by"
        value={[...value.channels]}
        error={errors[`${path}.channels`]}
        onChange={(v) => {
          onChange({ ...value, channels: CHANNELS.filter((c) => v.includes(c)) });
        }}
      >
        <Group>
          {CHANNELS.map((c) => (
            <Checkbox key={c} value={c} label={CHANNEL[c]} styles={TALL_LABEL} />
          ))}
        </Group>
      </Checkbox.Group>
    </Stack>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: `${String(h).padStart(2, '0')}:00`,
}));

function RemindersForm({ initial }: { initial: RemindersSettings }) {
  const queryClient = useQueryClient();
  const [r, setR] = useState(initial);
  const [quoteDays, setQuoteDays] = useState(days(initial.quoteFollowUp.days));
  const [payDays, setPayDays] = useState(days(initial.paymentDue.days));
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: messagesApi.saveReminders,
    onSuccess: (next) => {
      queryClient.setQueryData(remindersQuery.queryKey, next);
    },
  });
  const errors = fieldErrors(save.error);
  return (
    <Card withBorder component="section" aria-label="Reminders">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            ...r,
            quoteFollowUp: { ...r.quoteFollowUp, days: parseDays(quoteDays) },
            paymentDue: { ...r.paymentDue, days: parseDays(payDays) },
          });
        }}
      >
        <Stack>
          <Title order={3}>Reminders</Title>
          <Rule
            title="Follow up sent quotes"
            label="Days after sending"
            value={r.quoteFollowUp}
            text={quoteDays}
            onText={setQuoteDays}
            onChange={(quoteFollowUp) => {
              setR({ ...r, quoteFollowUp });
            }}
            errors={errors}
            path="quoteFollowUp"
          />
          <Rule
            title="Remind about unpaid invoices"
            label="Days after the due date"
            value={r.paymentDue}
            text={payDays}
            onText={setPayDays}
            onChange={(paymentDue) => {
              setR({ ...r, paymentDue });
            }}
            errors={errors}
            path="paymentDue"
          />
          <Group grow>
            <NativeSelect
              label="Send from"
              data={HOURS}
              value={String(r.quietEndHour)}
              onChange={(e) => {
                setR({ ...r, quietEndHour: Number(e.currentTarget.value) });
              }}
            />
            <NativeSelect
              label="Until"
              data={HOURS}
              value={String(r.quietStartHour)}
              onChange={(e) => {
                setR({ ...r, quietStartHour: Number(e.currentTarget.value) });
              }}
            />
          </Group>
          <Text size="sm" c="dimmed">
            Company time. Customers who tick “No reminders” or text STOP get none.
          </Text>
          {save.isSuccess && <Alert color="green">Saved.</Alert>}
          {save.error && <Alert color="red">{errorMessage(save.error)}</Alert>}
          <Button
            {...TOUCH}
            type="submit"
            loading={save.isPending}
            style={{ alignSelf: 'flex-start' }}
          >
            Save
          </Button>
        </Stack>
      </form>
    </Card>
  );
}

function TemplateForm({ t }: { t: MessageTemplate }) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(t.subject ?? '');
  const [body, setBody] = useState(t.body);
  const done = () => queryClient.invalidateQueries({ queryKey: templatesQuery.queryKey });
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      messagesApi.saveTemplate(t.channel, t.key, {
        subject: t.channel === 'email' ? subject : null,
        body,
      }),
    onSuccess: done,
  });
  const reset = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => messagesApi.resetTemplate(t.channel, t.key),
    onSuccess: done,
  });
  const errors = fieldErrors(save.error);
  return (
    <Stack gap="sm">
      <Text size="sm">
        {`You can use: ${TEMPLATE_VARS[t.key].map((v) => `{{${v}}}`).join(' ')}`}
      </Text>
      {t.channel === 'email' && (
        <TextInput
          label="Subject"
          maxLength={200}
          value={subject}
          error={errors['subject']}
          onChange={(e) => {
            setSubject(e.currentTarget.value);
          }}
        />
      )}
      <Textarea
        label="Message"
        autosize
        minRows={4}
        value={body}
        error={errors['body']}
        onChange={(e) => {
          setBody(e.currentTarget.value);
        }}
      />
      {(save.error ?? reset.error) && !errors['body'] && !errors['subject'] && (
        <Alert color="red">{errorMessage(save.error ?? reset.error)}</Alert>
      )}
      <Group>
        <Button
          {...TOUCH}
          loading={save.isPending}
          onClick={() => {
            save.mutate();
          }}
        >
          Save
        </Button>
        <Button
          {...TOUCH}
          variant="subtle"
          disabled={t.isDefault}
          loading={reset.isPending}
          onClick={() => {
            reset.mutate();
          }}
        >
          Reset to default
        </Button>
      </Group>
    </Stack>
  );
}

function Templates() {
  const { data: templates = [] } = useQuery(templatesQuery);
  const [picked, setPicked] = useState('email invoice.issued');
  const t = templates.find((x) => `${x.channel} ${x.key}` === picked);
  return (
    <Card withBorder component="section" aria-label="Message templates">
      <Stack>
        <Title order={3}>Message templates</Title>
        <NativeSelect
          label="Template"
          value={picked}
          data={templates.map((x) => ({
            value: `${x.channel} ${x.key}`,
            label: `${CHANNEL[x.channel]}: ${x.key}${x.isDefault ? '' : ' (edited)'}`,
          }))}
          onChange={(e) => {
            setPicked(e.currentTarget.value);
          }}
        />
        {t && <TemplateForm key={`${picked} ${t.body} ${t.subject ?? ''}`} t={t} />}
      </Stack>
    </Card>
  );
}

export function MessagesSettingsPanel() {
  const { data: reminders } = useQuery(remindersQuery);
  return (
    <Stack>
      <IntegrationsCard />
      {reminders && <RemindersForm initial={reminders} />}
      <Templates />
    </Stack>
  );
}
