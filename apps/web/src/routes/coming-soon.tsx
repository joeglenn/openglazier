import { EmptyState, Stack, Title } from '@mantine/core';
import { NotFound } from '../ErrorBoundary.js';

/** Sections in the nav that later phases build (docs/roadmap.md). */
export const SECTIONS: Readonly<Record<string, { label: string; phase: number }>> = {
  jobs: { label: 'Jobs', phase: 5 },
  quotes: { label: 'Quotes', phase: 5 },
  schedule: { label: 'Schedule', phase: 7 },
  designs: { label: 'Designs', phase: 3 },
  catalog: { label: 'Catalog', phase: 2 },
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
