import { BackupRunSchema, BackupStatusSchema } from '@openglazier/contracts';
import { Alert, Button, Card, Code, Loader, Stack, Table, Text, Title } from '@mantine/core';
import { queryOptions, useMutation, useQuery } from '@tanstack/react-query';
import { apiFetch, errorMessage } from '../../api/client.js';

/** docs/contracts/ops.md v1. Backup keys live in the server's env file, never in the SPA. */
const backupsQuery = queryOptions({
  queryKey: ['settings', 'backups'],
  queryFn: () => apiFetch('/settings/backups', { schema: BackupStatusSchema }),
});

const UNITS = [
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
] as const;
/** "5 hours ago", from an ISO instant. */
function ago(iso: string, now = Date.now()): string {
  const s = Math.round((Date.parse(iso) - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat('en-CA', { numeric: 'auto' });
  for (const [unit, n] of UNITS) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), unit);
  return rtf.format(0, 'minute');
}
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
const size = (bytes: number) =>
  bytes < 1_048_576
    ? `${String(Math.ceil(bytes / 1024))} kB`
    : `${(bytes / 1_048_576).toFixed(1)} MB`;

export function BackupsSettingsPanel() {
  const { data: s, error } = useQuery(backupsQuery);
  const run = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      apiFetch('/settings/backups/run', { method: 'POST', schema: BackupRunSchema }),
  });
  if (error) return <Alert color="red">{errorMessage(error)}</Alert>;
  if (!s) return <Loader aria-label="Loading" />;
  return (
    <Card withBorder component="section" aria-label="Backups">
      <Stack>
        <Title order={3}>Backups</Title>
        <Table>
          <Table.Tbody>
            <Table.Tr>
              <Table.Th scope="row">Last local backup</Table.Th>
              <Table.Td>
                {s.lastDumpAt === null ? (
                  'None yet'
                ) : (
                  <span title={when(s.lastDumpAt)}>
                    {ago(s.lastDumpAt)}
                    {s.lastDumpBytes === null ? '' : ` · ${size(s.lastDumpBytes)}`}
                  </span>
                )}
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Th scope="row">Last offsite backup</Table.Th>
              <Table.Td>
                {s.offsite === null ? (
                  <Text c="orange" size="sm">
                    Not set up: add RESTIC_* to the server&apos;s env file (docs/ops/README.md)
                  </Text>
                ) : s.lastOffsiteAt === null ? (
                  'None yet'
                ) : (
                  <span title={when(s.lastOffsiteAt)}>{ago(s.lastOffsiteAt)}</span>
                )}
              </Table.Td>
            </Table.Tr>
            {s.offsite !== null && (
              <Table.Tr>
                <Table.Th scope="row">Offsite repository</Table.Th>
                <Table.Td>
                  <Code>{s.offsite}</Code>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
        {s.lastError !== null && (
          <Alert color="red" title="The last backup failed">
            {s.lastError}
          </Alert>
        )}
        <div>
          <Button
            variant="light"
            disabled={!s.enabled}
            loading={run.isPending}
            title={s.enabled ? undefined : 'Backups run in the OpenGlazier image'}
            onClick={() => {
              run.mutate();
            }}
          >
            Back up now
          </Button>
          {!s.enabled && (
            <Text size="sm" c="dimmed" mt="xs">
              Backups run in the OpenGlazier image
            </Text>
          )}
        </div>
        {run.isSuccess && (
          <Alert color="green">Started. This takes a few minutes; refresh to see the result.</Alert>
        )}
        {run.error && <Alert color="red">{errorMessage(run.error)}</Alert>}
      </Stack>
    </Card>
  );
}
