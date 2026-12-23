import { Alert, Anchor, Button, Container, Group, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';
import { useEffect } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { fieldMeQuery } from './api.js';
import { setCsrf } from './outbox.js';

/** Buttons and links on the field pages are at least 44 px tall (touch targets). */
export const TOUCH = { size: 'lg' } as const;

export const clock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );

/** The field app's frame (outside the office shell): who is signed in, sync state, the HTTPS hint. */
export function FieldRoot() {
  const { data, error } = useQuery(fieldMeQuery);
  useEffect(() => {
    // The service worker can't read cookies, so the drain takes the CSRF value from IndexedDB.
    const csrf = /(?:^|; )og_csrf=([^;]*)/.exec(document.cookie)?.[1];
    if (csrf !== undefined) void setCsrf(decodeURIComponent(csrf));
  }, [data]);

  if (error) {
    const unpaired = error instanceof ApiError && error.status === 401;
    return (
      <Container size="xs" py="xl">
        <Alert color="gray" title={unpaired ? 'This phone isn’t paired' : 'Something went wrong'}>
          <Stack gap="sm">
            <Text>
              {unpaired ? 'Owner: sign in. Crew: ask for a pairing link.' : errorMessage(error)}
            </Text>
            {unpaired && (
              <Button component="a" href="/login?next=/field" {...TOUCH}>
                Sign in
              </Button>
            )}
          </Stack>
        </Alert>
      </Container>
    );
  }
  if (!data) return null;
  const me = data.data;
  return (
    <Container size="sm" px="sm" py="sm">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Title order={1} size="h4">
            {me.name}
          </Title>
          {me.kind === 'owner' && (
            <Anchor component={Link} to="/" py="sm">
              Office
            </Anchor>
          )}
        </Group>
        {!window.isSecureContext && (
          <Alert color="yellow">
            Install and offline reload need HTTPS: set your domain in Settings
          </Alert>
        )}
        <Outlet />
      </Stack>
    </Container>
  );
}
