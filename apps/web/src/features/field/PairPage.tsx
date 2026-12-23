import { Alert, Button, Container, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { pairApi } from './api.js';
import { TOUCH } from './FieldRoot.js';

/** `/pair#<token>`: the token rides in the fragment, so no server log or Referer ever sees it. */
export function PairPage() {
  const [token] = useState(() => location.hash.slice(1));
  useEffect(() => {
    history.replaceState(null, '', location.pathname);
  }, []);
  // A query, not a mutation: a single-use token must be posted once even if the page mounts twice.
  const { data, error } = useQuery({
    queryKey: ['field', 'pair', token],
    queryFn: () => pairApi.pair(token),
    enabled: token !== '',
    retry: false,
    staleTime: Infinity,
  });
  const gone = token === '' || (error instanceof ApiError && error.status === 404);
  return (
    <Container size="xs" py="xl">
      <Stack gap="md">
        <Title order={1} size="h3">
          Pair this phone
        </Title>
        {data && (
          <>
            <Text size="lg">{`Paired as ${data.crewMemberName}`}</Text>
            <Button component={Link} to="/field" {...TOUCH}>
              Open today’s visits
            </Button>
          </>
        )}
        {gone && (
          <Alert color="gray">This link has expired or was already used. Ask for a new one.</Alert>
        )}
        {error && !gone && <Alert color="red">{errorMessage(error)}</Alert>}
      </Stack>
    </Container>
  );
}
