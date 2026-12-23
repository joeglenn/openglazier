import { Alert, Button, Group, Text } from '@mantine/core';
import { ApiError, errorMessage } from '../../api/client.js';

/** A failed write: "Changed on another device" with Reload on a stale version, else the message. */
export function WriteError({ error, onReload }: { error: unknown; onReload: () => void }) {
  if (!error) return null;
  if (error instanceof ApiError && error.code === 'CONFLICT')
    return (
      <Alert color="red" title="Changed on another device">
        <Group justify="space-between">
          <Text size="sm">This changed since you opened it. Reload it, then redo your edit.</Text>
          <Button size="xs" onClick={onReload}>
            Reload
          </Button>
        </Group>
      </Alert>
    );
  return (
    <Alert color="red" title="That did not work">
      {errorMessage(error)}
    </Alert>
  );
}
