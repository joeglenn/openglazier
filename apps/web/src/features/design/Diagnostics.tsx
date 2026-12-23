import type { Diagnostic } from '@openglazier/core/design-engine';
import { Alert, Text } from '@mantine/core';

const COLOUR = { error: 'red', warning: 'yellow', info: 'blue' } as const;

export function Diagnostics({ list }: { list: readonly Diagnostic[] }) {
  if (list.length === 0) return <Text c="dimmed">No problems found.</Text>;
  return list.map((d, i) => (
    <Alert key={`${d.code}-${String(i)}`} color={COLOUR[d.severity]} title={d.code}>
      {d.message}
    </Alert>
  ));
}
