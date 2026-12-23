import type { ImportCheck, ImportProfileDto } from '@openglazier/contracts';
import { ImportProfileRules } from '@openglazier/pricing';
import {
  Alert,
  Button,
  FileInput,
  Group,
  List,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { catalogApi, profilesQuery, suppliersQuery } from './api.js';
import { useCatalogMutation } from './RowsTable.js';

/** Schema problems in the JSON text, as `path: message` lines; empty when it is a valid profile. */
export function profileProblems(text: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`];
  }
  const r = ImportProfileRules.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.') || '(top)'}: ${i.message}`);
}

function Editor({ profile }: { profile: ImportProfileDto }) {
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const [text, setText] = useState(() => JSON.stringify(profile.profile, null, 2));
  const [name, setName] = useState(profile.name);
  const [sample, setSample] = useState<File | null>(null);
  const [checked, setChecked] = useState<ImportCheck | null>(null);
  const problems = profileProblems(text);
  const [debounced] = useDebouncedValue(text, 500);
  const check = useMutation({
    mutationFn: (v: { text: string; file: File }) => catalogApi.checkProfile(v.text, v.file),
    onSuccess: setChecked,
    meta: { inlineErrors: true },
  });
  const { mutate } = check;
  useEffect(() => {
    if (sample !== null && profileProblems(debounced).length === 0)
      mutate({ text: debounced, file: sample });
  }, [debounced, sample, mutate]);

  const body = () => ({
    supplierId: profile.supplierId,
    name,
    profile: JSON.parse(text) as Record<string, unknown>,
  });
  const save = useCatalogMutation(() =>
    catalogApi.saveProfile(profile.id, { ...body(), version: profile.version }),
  );
  const saveNew = useCatalogMutation(() => catalogApi.createProfile(body()));
  const supplier = suppliers.find((s) => s.id === profile.supplierId)?.name;

  return (
    <Stack>
      <Alert color="blue" title="Edit the profile as JSON">
        A visual column mapper is not built yet. The fields are described in
        packages/pricing/src/import/profile.ts. Pick a sample sheet to check the profile against it
        as you type.
      </Alert>
      <Text size="sm">
        {supplier} · version {profile.version}
      </Text>
      <TextInput
        label="Profile name"
        value={name}
        onChange={(e) => {
          setName(e.currentTarget.value);
        }}
      />
      <Textarea
        label="Profile JSON"
        autosize
        minRows={12}
        maxRows={30}
        styles={{ input: { fontFamily: 'monospace' } }}
        value={text}
        onChange={(e) => {
          setText(e.currentTarget.value);
        }}
        error={problems.length > 0 ? `${problems.length} problem(s)` : undefined}
      />
      {problems.length > 0 && (
        <List size="sm" c="red" aria-label="Profile problems">
          {problems.map((p) => (
            <List.Item key={p}>{p}</List.Item>
          ))}
        </List>
      )}
      <FileInput label="Sample sheet" value={sample} onChange={setSample} clearable />
      {check.error && (
        <Alert role="alert" color="red" title="The sample did not import">
          {errorMessage(check.error)}
        </Alert>
      )}
      {checked && !check.error && (
        <Alert color="green" title="Sample check">
          {checked.summary.lines} prices read, {checked.summary.errors} rows not imported.
        </Alert>
      )}
      <Group>
        <Button
          disabled={problems.length > 0}
          loading={save.isPending}
          onClick={() => {
            save.mutate(undefined);
          }}
        >
          Save
        </Button>
        <Button
          variant="default"
          disabled={problems.length > 0 || name === profile.name}
          loading={saveNew.isPending}
          onClick={() => {
            saveNew.mutate(undefined);
          }}
        >
          Save as a new profile
        </Button>
      </Group>
    </Stack>
  );
}

export function ProfilesPage() {
  const { data: profiles } = useSuspenseQuery(profilesQuery);
  const [id, setId] = useState(profiles[0]?.id ?? null);
  const profile = profiles.find((p) => p.id === id);
  return (
    <Stack maw={760}>
      <Select
        label="Import profile"
        data={profiles.map((p) => ({ value: p.id, label: p.name }))}
        value={id}
        onChange={setId}
        allowDeselect={false}
      />
      {profile && <Editor key={`${profile.id}:${profile.version}`} profile={profile} />}
    </Stack>
  );
}
