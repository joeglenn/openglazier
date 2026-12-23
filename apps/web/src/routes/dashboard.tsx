import { EmptyState, Stack, Title } from '@mantine/core';

export function Dashboard() {
  return (
    <Stack>
      <Title order={2}>Dashboard</Title>
      <EmptyState
        title="Nothing here yet"
        description="Today's installs, quotes waiting on customers and jobs to order will show here once those parts are built (phase 6)."
      />
    </Stack>
  );
}
