import { Button, EmptyState, Stack, Text, Title } from '@mantine/core';
import { NotFound } from '../ErrorBoundary.js';

/** Sections in the nav that later phases build (docs/roadmap.md). */
export const SECTIONS: Readonly<Record<string, { label: string; phase: number }>> = {
  jobs: { label: 'Jobs', phase: 5 },
  quotes: { label: 'Quotes', phase: 5 },
  schedule: { label: 'Schedule', phase: 7 },
  designs: { label: 'Designs', phase: 3 },
  reports: { label: 'Reports', phase: 10 },
};

export function ComingSoon({ section }: { section: string }) {
  const info = Object.hasOwn(SECTIONS, section) ? SECTIONS[section] : undefined;
  if (info === undefined) return <NotFound />;
  return (
    <Stack>
      <Title order={2}>{`${info.label} is coming in phase ${info.phase}`}</Title>
      <EmptyState
        title="Not built yet"
        description={`This part of OpenGlazier arrives in phase ${info.phase} of the roadmap.`}
      />
    </Stack>
  );
}

/** An action whose api is not built yet: shown, disabled, with when it arrives. One pattern app-wide. */
export function ComingWithApi({ action, api }: { action: string; api: string }) {
  return (
    <Stack gap={4} align="flex-start">
      <Button disabled>{action}</Button>
      <Text size="xs" c="dimmed">
        {`Coming with the ${api} API`}
      </Text>
    </Stack>
  );
}
