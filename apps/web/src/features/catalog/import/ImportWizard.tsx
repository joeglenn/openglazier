import type { CommitResult, ImportRun, RowErrorDto } from '@openglazier/contracts';
import {
  Alert,
  Anchor,
  Button,
  FileInput,
  Group,
  Loader,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Suspense, useState } from 'react';
import { errorMessage } from '../../../api/client.js';
import { catalogApi, profilesQuery, suppliersQuery } from '../api.js';
import { DiffTable } from './DiffTable.js';

const where = (e: RowErrorDto) =>
  e.sheet !== undefined ? `Sheet ${e.sheet}` : e.page !== undefined ? `Page ${e.page}` : 'File';

function RowErrors({ errors }: { errors: readonly RowErrorDto[] }) {
  if (errors.length === 0) return <Text>Every row was read.</Text>;
  return (
    <Table.ScrollContainer minWidth={480}>
      <Table striped aria-label="Rows not imported">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Where</Table.Th>
            <Table.Th>Row</Table.Th>
            <Table.Th>Problem</Table.Th>
            <Table.Th>Detail</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {errors.map((e, i) => (
            <Table.Tr key={i}>
              <Table.Td>{where(e)}</Table.Td>
              <Table.Td>{e.sourceRow}</Table.Td>
              <Table.Td>{e.code}</Table.Td>
              <Table.Td>{e.message}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

export function ImportPage() {
  return (
    <Suspense fallback={<Loader aria-label="Loading" />}>
      <ImportWizard />
    </Suspense>
  );
}

/** Three steps: pick a supplier profile and a file; preview; commit or discard. */
function ImportWizard() {
  const { data: profiles } = useSuspenseQuery(profilesQuery);
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const queryClient = useQueryClient();
  const [profileId, setProfileId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [run, setRun] = useState<ImportRun | null>(null);
  const [done, setDone] = useState<CommitResult | null>(null);
  const [listDate, setListDate] = useState('');
  const supplierName = (id: string) =>
    suppliers.find((s) => s.id === id)?.name ?? 'Unknown supplier';

  const meta = { inlineErrors: true };
  const preview = useMutation({
    mutationFn: (v: { profileId: string; file: File }) => catalogApi.upload(v.profileId, v.file),
    onSuccess: setRun,
    meta,
  });
  const reset = () => {
    setRun(null);
    setFile(null);
    setListDate('');
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  };
  const commit = useMutation({
    mutationFn: (id: string) => catalogApi.commit(id, listDate),
    onSuccess: (result) => {
      setDone(result);
      reset();
    },
  });
  const discard = useMutation({ mutationFn: catalogApi.discard, onSuccess: reset });

  if (done !== null) {
    return (
      <Stack>
        <Title order={2}>Price sheet imported</Title>
        <Alert color="green" title={`Version ${done.version} active`}>
          The new prices are used for every quote from now on. Quotes already priced keep their
          version.
        </Alert>
        <Group>
          <Anchor component={Link} to="/catalog">
            See the price books
          </Anchor>
          <Button
            variant="light"
            onClick={() => {
              setDone(null);
            }}
          >
            Import another sheet
          </Button>
        </Group>
      </Stack>
    );
  }

  if (run === null) {
    return (
      <Stack maw={560}>
        <Title order={2}>Import a price sheet</Title>
        <Select
          label="Supplier import profile"
          description="Each supplier's profile says which columns hold the key, price and unit."
          data={profiles.map((p) => ({
            value: p.id,
            label: `${p.name} (${supplierName(p.supplierId)})`,
          }))}
          value={profileId}
          onChange={setProfileId}
          allowDeselect={false}
        />
        <FileInput
          label="Price sheet"
          description="CSV, XLSX or PDF, up to 10 MB."
          accept=".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          value={file}
          onChange={setFile}
          clearable
        />
        {preview.error && (
          <Alert role="alert" color="red" title="The sheet was not imported">
            {errorMessage(preview.error)}
          </Alert>
        )}
        <Button
          w="fit-content"
          disabled={profileId === null || file === null}
          loading={preview.isPending}
          onClick={() => {
            if (profileId !== null && file !== null) preview.mutate({ profileId, file });
          }}
        >
          Preview
        </Button>
      </Stack>
    );
  }

  return (
    <Stack>
      <Title order={2}>Preview: {run.fileName}</Title>
      <Text>
        {supplierName(run.supplierId)}: {run.summary.lines} prices read, {run.summary.errors} rows
        not imported.{' '}
        {run.baseVersion === null
          ? 'This supplier has no price book yet.'
          : `Compared with version ${run.baseVersion}.`}
      </Text>
      <TextInput
        type="date"
        label="Price list date"
        description="The date on the supplier's sheet. Quotes warn when the prices get old."
        maw={280}
        value={listDate}
        onChange={(e) => {
          setListDate(e.currentTarget.value);
        }}
      />
      <Group>
        <Button
          loading={commit.isPending}
          onClick={() => {
            commit.mutate(run.id);
          }}
        >
          Commit
        </Button>
        <Button
          variant="default"
          loading={discard.isPending}
          onClick={() => {
            discard.mutate(run.id);
          }}
        >
          Discard
        </Button>
      </Group>
      <Title order={3}>Rows not imported</Title>
      <RowErrors errors={run.errors} />
      <DiffTable diff={run.diff} />
    </Stack>
  );
}
