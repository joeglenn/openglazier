import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import { Anchor, Button, Group, Select, Stack, Table, Text, Title } from '@mantine/core';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { designsQuery } from './api.js';

const TEMPLATES = DESIGN_MODULES.shower.templates();
const MODULE_NAMES = {
  shower: 'Shower',
  'flat-glass': 'Flat glass',
  'test-panel': 'Test panel',
} as const;
const updated = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });

/** Saved designs, newest first, and a new design from a template. */
export function DesignsPage() {
  const { data: designs } = useSuspenseQuery(designsQuery);
  const navigate = useNavigate();
  const [template, setTemplate] = useState(TEMPLATES[0]?.id ?? '');
  return (
    <Stack>
      <Title order={2}>Designs</Title>
      <Group align="flex-end" gap="xs">
        <Select
          label="New shower from template"
          data={TEMPLATES.map((t) => ({ value: t.id, label: t.name }))}
          value={template}
          allowDeselect={false}
          onChange={(v) => {
            if (v !== null) setTemplate(v);
          }}
          w={{ base: '100%', xs: 320 }}
        />
        <Button
          onClick={() => {
            void navigate({ to: '/designs/shower', search: { template } });
          }}
        >
          New design
        </Button>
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
                    {d.moduleId === 'shower' ? (
                      <Anchor
                        renderRoot={(props) => (
                          <Link
                            to="/designs/shower/$designId"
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
