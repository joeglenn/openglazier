import type { Channel, Message } from '@openglazier/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { TOUCH } from '../field/ui.js';
import { integrationsQuery, jobMessagesQuery, messagesApi } from './api.js';

const STATUS: Readonly<Record<Message['status'], [string, string]>> = {
  queued: ['Queued', 'gray'],
  sent: ['Sent', 'green'],
  failed: ['Failed', 'red'],
  received: ['Received', 'blue'],
  skipped: ['Skipped', 'gray'],
};
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });

function Composer({ jobId }: { jobId: string }) {
  const queryClient = useQueryClient();
  const { data: i } = useQuery(integrationsQuery);
  const [channel, setChannel] = useState<Channel>('email');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [intent, setIntent] = useState('');
  const send = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      messagesApi.send(jobId, { channel, subject: channel === 'email' ? subject : null, body }),
    onSuccess: async () => {
      setSubject('');
      setBody('');
      await queryClient.invalidateQueries({ queryKey: ['messages', jobId] });
      await queryClient.invalidateQueries({ queryKey: ['diary'] });
    },
  });
  // A draft only fills the box: nothing goes until the owner presses Send.
  const draft = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => messagesApi.draft(jobId, { channel, intent }),
    onSuccess: (d) => {
      setBody(d.body);
    },
  });
  const errors = send.error instanceof ApiError ? send.error.fieldErrors : {};
  return (
    <form
      noValidate
      aria-label="New message"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <Stack gap="xs">
        <SegmentedControl
          aria-label="Send as"
          value={channel}
          onChange={(c) => {
            setChannel(c === 'sms' ? 'sms' : 'email');
          }}
          data={[
            { value: 'email', label: 'Email' },
            { value: 'sms', label: i?.sms ? 'Text' : 'Text (not set up)', disabled: !i?.sms },
          ]}
        />
        {channel === 'email' && i?.mail === 'log' && (
          <Alert color="yellow">
            Email is not set up, so nothing is sent: messages are only recorded (Settings →
            Messages).
          </Alert>
        )}
        {channel === 'email' && (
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
          minRows={3}
          maxLength={5000}
          value={body}
          error={errors['body']}
          onChange={(e) => {
            setBody(e.currentTarget.value);
          }}
        />
        {i?.llm && (
          <Group align="end">
            <TextInput
              label="Ask AI for a draft"
              placeholder="e.g. the glass arrives Tuesday"
              style={{ flex: 1 }}
              value={intent}
              onChange={(e) => {
                setIntent(e.currentTarget.value);
              }}
            />
            <Button
              {...TOUCH}
              variant="light"
              disabled={intent.trim() === ''}
              loading={draft.isPending}
              onClick={() => {
                draft.mutate();
              }}
            >
              Draft with AI
            </Button>
          </Group>
        )}
        {(send.error ?? draft.error) && Object.keys(errors).length === 0 && (
          <Alert color="red">{errorMessage(send.error ?? draft.error)}</Alert>
        )}
        <Button
          {...TOUCH}
          type="submit"
          loading={send.isPending}
          style={{ alignSelf: 'flex-start' }}
        >
          Send
        </Button>
      </Stack>
    </form>
  );
}

/** The job's conversation with the customer (emails and texts, in and out) and a composer. */
export function MessagesPanel({ jobId }: { jobId: string }) {
  const { data: messages = [] } = useQuery(jobMessagesQuery(jobId));
  return (
    <Card withBorder component="section" aria-label="Messages">
      <Title order={3} mb="xs">
        Messages
      </Title>
      <Stack gap="sm">
        <Composer jobId={jobId} />
        {messages.length === 0 ? (
          <Text c="dimmed">No messages yet.</Text>
        ) : (
          <Stack gap="xs" role="list" aria-label="Conversation">
            {messages.map((m) => {
              const [label, color] = STATUS[m.status];
              return (
                <Card
                  key={m.id}
                  role="listitem"
                  withBorder
                  p="xs"
                  ml={m.direction === 'in' ? 0 : 'lg'}
                  mr={m.direction === 'in' ? 'lg' : 0}
                >
                  <Group justify="space-between" gap="xs">
                    <Text size="sm" fw={500}>
                      {`${m.direction === 'in' ? `From ${m.from}` : `To ${m.to}`} · ${m.channel === 'email' ? 'Email' : 'Text'}`}
                    </Text>
                    <Badge color={color} variant="light">
                      {label}
                    </Badge>
                  </Group>
                  {m.subject && <Text fw={500}>{m.subject}</Text>}
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {m.body}
                  </Text>
                  {m.error && (
                    <Text size="sm" c="red">
                      {m.error}
                    </Text>
                  )}
                  <Text size="xs" c="dimmed">
                    {when(m.at)}
                  </Text>
                </Card>
              );
            })}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

/** The phone's position if it gives one within 10 s; none is fine (no ETA). */
function position(): Promise<{ lat?: number; lng?: number }> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) {
      resolve({});
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => {
        resolve({});
      },
      { timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

/** F8: texts the customer through Twilio, or opens the phone's messages app with the same text. */
export function OnMyWayButton({ visitId }: { visitId: string }) {
  const go = useMutation({
    meta: { inlineErrors: true },
    mutationFn: async () => messagesApi.onMyWay(visitId, await position()),
    onSuccess: (r) => {
      if (r.smsUri) window.open(r.smsUri, '_self');
    },
  });
  return (
    <>
      <Button
        variant="light"
        loading={go.isPending}
        onClick={() => {
          go.mutate();
        }}
      >
        {go.data?.sent ? 'Sent' : 'On my way'}
      </Button>
      {go.error && (
        <Text size="sm" c="red">
          {errorMessage(go.error)}
        </Text>
      )}
    </>
  );
}
