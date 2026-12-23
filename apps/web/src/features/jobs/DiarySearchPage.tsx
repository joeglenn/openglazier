import { DiaryKindSchema, type DiaryKind } from '@openglazier/contracts';
import { Group, List, Select, Stack, Text, TextInput, Title } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterAnchor } from '../../RouterAnchor.js';
import { diarySearchQuery } from './api.js';
import { Entry } from './Diary.js';

/** Searches every job's diary; each result links to its job. */
export function DiarySearchPage() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<DiaryKind | null>(null);
  const [query] = useDebouncedValue(q.trim(), 250);
  const { data: results = [] } = useQuery({
    ...diarySearchQuery({ ...(query ? { q: query } : {}), ...(kind ? { kind } : {}) }),
    placeholderData: keepPreviousData,
  });
  return (
    <Stack>
      <Title order={2}>Diary</Title>
      <Group align="end">
        <TextInput
          label="Search the diary"
          data-hotkey-search
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value);
          }}
          w={{ base: '100%', xs: 360 }}
        />
        <Select
          label="Kind"
          placeholder="Any"
          clearable
          data={DiaryKindSchema.options}
          value={kind}
          onChange={(v) => {
            setKind(v === null ? null : DiaryKindSchema.parse(v));
          }}
          w={180}
        />
      </Group>
      {results.length === 0 ? (
        <Text c="dimmed">No matching entries.</Text>
      ) : (
        <List aria-label="Results" listStyleType="none" spacing="xs">
          {results.map((e) => (
            <List.Item key={e.id}>
              <RouterAnchor to="/jobs/$id" params={{ id: e.jobId }}>
                {e.jobNumber}
              </RouterAnchor>
              <Entry e={e} />
            </List.Item>
          ))}
        </List>
      )}
    </Stack>
  );
}
