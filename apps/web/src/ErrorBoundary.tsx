import { Alert, Anchor, Button, Stack, Text, Title } from '@mantine/core';
import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { errorMessage } from './api/client.js';

/** Default error component, so every route gets its own boundary. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <Alert role="alert" color="red" title="This page could not load" m="md">
      <Text size="sm">{errorMessage(error)}</Text>
      <Button
        mt="sm"
        variant="light"
        onClick={() => {
          reset();
          void router.invalidate();
        }}
      >
        Try again
      </Button>
    </Alert>
  );
}

export function NotFound() {
  return (
    <Stack m="md">
      <Title order={2}>Page not found</Title>
      <Anchor component={Link} to="/">
        Go to the dashboard
      </Anchor>
    </Stack>
  );
}
