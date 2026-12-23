import type { PortalAppointment } from '@openglazier/contracts';
import {
  Alert,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { useNoIndex } from '../portal/PortalPage.js';
import { appointmentApi, appointmentQuery } from './api.js';

const WHAT: Readonly<Record<PortalAppointment['kind'], string>> = {
  measure: 'measure visit',
  install: 'install',
  service: 'service visit',
};

/** The customer's appointment through its tokenised link (S6): confirm, or ask for another time. */
export function AppointmentPage() {
  useNoIndex();
  const { token = '' } = useParams({ strict: false });
  const queryClient = useQueryClient();
  const { queryKey } = appointmentQuery(token);
  const { data: p, error } = useQuery({
    ...appointmentQuery(token),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState('');
  const [missing, setMissing] = useState(false);
  const show = (next: PortalAppointment) => {
    queryClient.setQueryData(queryKey, next);
    setChanged(false);
    setAsking(false);
  };
  const confirm = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (startsAt: string) => appointmentApi.confirm(token, startsAt),
    onSuccess: show,
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'APPOINTMENT_CHANGED') {
        setChanged(true);
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
  const change = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => appointmentApi.requestChange(token, message),
    onSuccess: show,
  });

  if (error) {
    const gone = error instanceof ApiError && error.status === 404;
    return (
      <Container size="sm" py="xl">
        <Alert color="gray" title={gone ? 'Link not valid' : 'Something went wrong'}>
          {gone
            ? 'This link has expired or is no longer valid. Contact the company that sent it for a new one.'
            : errorMessage(error)}
        </Alert>
      </Container>
    );
  }
  if (!p) return null;
  const clock = (iso: string, zone = false) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: p.timeZone,
      hour: 'numeric',
      minute: '2-digit',
      ...(zone ? { timeZoneName: 'short' } : {}),
    }).format(new Date(iso));
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: p.timeZone, dateStyle: 'full' }).format(
    new Date(p.startsAt),
  );
  const co = p.company;
  // APPOINTMENT_CHANGED is shown as its own notice above.
  const failed = changed ? change.error : (confirm.error ?? change.error);
  return (
    <Container size="sm" py="md" px="sm">
      <Stack gap="md">
        <div>
          {co.name && (
            <Title order={1} size="h3">
              {co.name}
            </Title>
          )}
          <Text size="sm" c="dimmed">
            {[co.phone, co.email].filter(Boolean).join(' · ')}
          </Text>
        </div>
        <Paper withBorder p="md">
          <Stack gap={4}>
            <Title order={2}>{`Your ${WHAT[p.kind]}`}</Title>
            <Text fw={600} size="lg">
              {day}
            </Text>
            <Text>{`Arriving between ${clock(p.arrivalFrom)} and ${clock(p.arrivalTo, true)}`}</Text>
            {p.siteAddress && <Text c="dimmed">{p.siteAddress}</Text>}
            <Text size="sm" c="dimmed">{`Work order ${p.workOrderNumber}`}</Text>
          </Stack>
        </Paper>
        {changed && (
          <Alert color="yellow" title="Please check again">
            The time has changed — please check the new time
          </Alert>
        )}
        {p.status === 'CANCELLED' && (
          <Alert color="gray">
            {`This appointment was cancelled — call us${co.phone ? ` at ${co.phone}` : ''}.`}
          </Alert>
        )}
        {p.status === 'CONFIRMED' && (
          <Alert color="green" title="Thank you">{`Confirmed — see you on ${day}.`}</Alert>
        )}
        {p.status === 'CHANGE_REQUESTED' && (
          <Alert color="blue">Thanks, we got your request. We will be in touch.</Alert>
        )}
        {p.status === 'DONE' && (
          <Alert color="green" title="Thank you">
            This visit is done.
          </Alert>
        )}
        {failed && <Alert color="red">{errorMessage(failed)}</Alert>}
        {p.status !== 'CANCELLED' && p.status !== 'DONE' && (
          <Group>
            {p.status !== 'CONFIRMED' && (
              <Button
                size="md"
                loading={confirm.isPending}
                onClick={() => {
                  confirm.mutate(p.startsAt);
                }}
              >
                Confirm
              </Button>
            )}
            {!asking && (
              <Button
                size="md"
                variant="light"
                onClick={() => {
                  setAsking(true);
                }}
              >
                Ask for a different time
              </Button>
            )}
          </Group>
        )}
        {asking && (
          <Paper withBorder p="md">
            <Stack gap="sm">
              <Textarea
                label="What time suits you?"
                autosize
                minRows={3}
                maxLength={2000}
                value={message}
                error={missing ? 'Tell us what time suits you' : undefined}
                onChange={(e) => {
                  setMessage(e.currentTarget.value);
                }}
              />
              <Button
                loading={change.isPending}
                onClick={() => {
                  setMissing(message.trim() === '');
                  if (message.trim() !== '') change.mutate();
                }}
              >
                Send
              </Button>
            </Stack>
          </Paper>
        )}
      </Stack>
    </Container>
  );
}
