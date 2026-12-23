import { Button, Table } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { catalogApi } from './api.js';

/** A mutation that refreshes every catalogue query when it succeeds. */
export function useCatalogMutation<V, R>(fn: (v: V) => Promise<R>, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onDone?.();
    },
  });
}

/** A plain list with a Delete button per row; the api refuses rows still in use (409). */
export function RowsTable<R extends { id: string }>({
  label,
  path,
  rows,
  columns,
}: {
  label: string;
  path: string;
  rows: readonly R[];
  columns: readonly (readonly [string, (r: R) => ReactNode])[];
}) {
  const remove = useCatalogMutation((id: string) => catalogApi.remove(path, id));
  return (
    <Table.ScrollContainer minWidth={480}>
      <Table striped aria-label={label}>
        <Table.Thead>
          <Table.Tr>
            {columns.map(([title]) => (
              <Table.Th key={title}>{title}</Table.Th>
            ))}
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={r.id}>
              {columns.map(([title, cell]) => (
                <Table.Td key={title}>{cell(r)}</Table.Td>
              ))}
              <Table.Td>
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  onClick={() => {
                    remove.mutate(r.id);
                  }}
                >
                  Delete
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
