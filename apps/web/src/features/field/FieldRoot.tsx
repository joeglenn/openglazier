import { Alert, Anchor, Button, Container, Group, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';
import { ApiError, errorMessage } from '../../api/client.js';
import { api } from '../../api/endpoints.js';
import { fieldMeQuery, useOutbox } from './api.js';
import { SyncBar } from './SyncBar.js';
import { persistOnce } from './sw-register.js';
import { useEffect, useState } from 'react';
import { TOUCH } from './ui.js';

/** The owner's sign-out; queued items stay on the phone, so it warns first. */
function SignOut() {
  const queryClient = useQueryClient();
  const waiting = useOutbox().items.filter((i) => i.status !== 'dropped').length;
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      location.assign('/login?next=/field');
    },
  });
  return (
    <Button
      variant="subtle"
      {...TOUCH}
      loading={logout.isPending}
      onClick={() => {
        const ok =
          waiting === 0 ||
          window.confirm(
            `${String(waiting)} item(s) are still waiting to sync. They stay on this phone and send after you sign in again. Sign out?`,
          );
        if (ok) logout.mutate();
      }}
    >
      Sign out
    </Button>
  );
}

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}
const HINT_KEY = 'og-install-hint-dismissed';
let deferred: InstallPrompt | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e as InstallPrompt;
});

/** Android: the browser's install prompt. iOS Safari (no prompt): Share → Add to Home Screen. */
function InstallHint() {
  const [hidden, setHidden] = useState(() => localStorage.getItem(HINT_KEY) !== null);
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !(navigator as Navigator & { standalone?: boolean }).standalone;
  if (hidden || (!deferred && !ios)) return null;
  const dismiss = () => {
    localStorage.setItem(HINT_KEY, '1');
    setHidden(true);
  };
  return (
    <Alert color="blue" withCloseButton closeButtonLabel="Dismiss" onClose={dismiss}>
      {deferred ? (
        <Button
          {...TOUCH}
          onClick={() => {
            void deferred?.prompt().then(dismiss);
          }}
        >
          Install the app
        </Button>
      ) : (
        'Install: tap Share, then Add to Home Screen.'
      )}
    </Alert>
  );
}

/** The field app's frame (outside the office shell): who is signed in, sync state, the HTTPS hint. */
export function FieldRoot() {
  const { data, error } = useQuery(fieldMeQuery);
  useEffect(() => {
    void persistOnce();
  }, []);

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
            <Group gap="xs" wrap="nowrap">
              <Anchor component={Link} to="/" py="sm">
                Office
              </Anchor>
              <SignOut />
            </Group>
          )}
        </Group>
        <SyncBar me={me} />
        <InstallHint />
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
