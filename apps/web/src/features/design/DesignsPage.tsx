import type { CsvColumn, DesignSummary } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import { Anchor, Button, Group, Select, Stack, Table, Text, Title } from '@mantine/core';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { designTemplatesQuery, designsQuery } from './api.js';

/** Every module with a designer page, and its templates. */
const DESIGNERS = [
  { group: 'Shower', moduleId: 'shower', to: '/designs/shower' },
  { group: 'Flat glass', moduleId: 'flat-glass', to: '/designs/flat-glass' },
  { group: 'Entrance & partition', moduleId: 'entrance', to: '/designs/entrance' },
  { group: 'Railing & pool fence', moduleId: 'railing', to: '/designs/railing' },
] as const;
const TEMPLATE_GROUPS = DESIGNERS.map(({ group, moduleId }) => ({
  group,
  items: DESIGN_MODULES[moduleId].templates().map((t) => ({
    value: `${moduleId}|${t.id}`,
    label: t.name,
  })),
}));
const MODULE_NAMES = {
  shower: 'Shower',
  entrance: 'Entrance & partition',
  railing: 'Railing & pool fence',
  'flat-glass': 'Flat glass',
  'test-panel': 'Test panel',
} as const;
const updated = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
const CSV: readonly CsvColumn<DesignSummary>[] = [
  { header: 'Name', value: (d) => d.name },
  { header: 'Module', value: (d) => d.moduleId },
  { header: 'Updated', value: (d) => d.updatedAt },
  { header: 'Price', value: (d) => d.sell },
];

/** Saved designs, newest first, and a new design from a template. */
export function DesignsPage() {
  const { data: designs } = useSuspenseQuery(designsQuery);
  const navigate = useNavigate();
  const [picked, setPicked] = useState(TEMPLATE_GROUPS[0]?.items[0]?.value ?? '');
  const saved = useQuery(designTemplatesQuery).data ?? [];
  const savedGroups = DESIGNERS.flatMap(({ group, moduleId }) => {
    const items = saved
      .filter((d) => d.moduleId === moduleId)
      .map((d) => ({ value: `${moduleId}|${d.id}`, label: d.name }));
    return items.length ? [{ group: `${group}: saved templates`, items }] : [];
  });
  return (
    <Stack>
      <Title order={2}>Designs</Title>
      <Group align="flex-end" gap="xs">
        <Select
          label="New design from template"
          data={[...TEMPLATE_GROUPS, ...savedGroups]}
          value={picked}
          allowDeselect={false}
          onChange={(v) => {
            if (v !== null) setPicked(v);
          }}
          w={{ base: '100%', xs: 320 }}
        />
        <Button
          onClick={() => {
            const [moduleId, template = ''] = picked.split('|');
            const to = DESIGNERS.find((m) => m.moduleId === moduleId)?.to ?? '/designs/shower';
            void navigate({ to, search: { template } });
          }}
        >
          New design
        </Button>
        <Button component={Link} to="/designs/import-dxf" variant="default">
          Import a DXF
        </Button>
        <ExportCsvButton filename="designs.csv" columns={CSV} rows={designs} />
      </Group>
      {designs.length === 0 ? (
        <Text c="dimmed">No saved designs yet.</Text>
      ) : (
        <Table.ScrollContainer minWidth={360}>
          <Table aria-label="Designs" striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Module</Table.Th>
                <Table.Th>Updated</Table.Th>
                <Table.Th ta="right">Price</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {designs.map((d) => (
                <Table.Tr key={d.id}>
                  <Table.Td>
                    {d.moduleId !== 'test-panel' ? (
                      <Anchor
                        renderRoot={(props) => (
                          <Link
                            to={`/designs/${d.moduleId}/$designId` as const}
                            params={{ designId: d.id }}
                            {...props}
                          />
                        )}
                      >
                        {d.name}
                      </Anchor>
                    ) : (
                      d.name
                    )}
                  </Table.Td>
                  <Table.Td>{MODULE_NAMES[d.moduleId]}</Table.Td>
                  <Table.Td>{updated.format(new Date(d.updatedAt))}</Table.Td>
                  <Table.Td ta="right">{Money.fromJSON(d.sell).format()}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
