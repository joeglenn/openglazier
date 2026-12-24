import type { CsvColumn, CsvValue } from '@openglazier/contracts';
import { Group, Stack, Table, Text } from '@mantine/core';
import { useId, type ReactNode } from 'react';
import { STICKY_FIRST } from '../../sticky.js';
import { formatMoney } from '../catalog/format.js';
import { ExportCsvButton, pct } from './ExportCsvButton.js';

/** One column list drives both the table and its CSV. `cell` overrides only what the table shows. */
export interface ReportColumn<T> extends CsvColumn<T> {
  readonly numeric?: boolean;
  readonly cell?: (row: T) => ReactNode;
}

const show = (v: CsvValue): string => {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'object') return formatMoney({ cents: String(v.cents) });
  return String(v);
};

/** A basis-point column: `25.94` in the CSV, `25.94%` on screen, `—` without a rate. */
export const pctColumn = <T,>(header: string, bp: (row: T) => string | null): ReportColumn<T> => ({
  header,
  numeric: true,
  // Basis points are hundredths like cents, so the CSV writer prints them as a plain (unprefixed) decimal.
  value: (r) => {
    const b = bp(r);
    return b === null ? null : { cents: b };
  },
  cell: (r) => {
    const p = pct(bp(r));
    return p === null ? '—' : `${p}%`;
  },
});

export function ReportTable<T>({
  columns,
  rows,
  caption,
  filename,
}: {
  columns: readonly ReportColumn<T>[];
  rows: readonly T[];
  caption: string;
  /** Shows an Export CSV button for these rows. */
  filename?: string;
}) {
  const id = useId();
  return (
    <Stack gap="xs">
      <Group justify="space-between" wrap="wrap">
        <Text fw={700} id={id}>
          {caption}
        </Text>
        {filename !== undefined && (
          <ExportCsvButton filename={filename} columns={columns} rows={rows} name={caption} />
        )}
      </Group>
      {rows.length === 0 ? (
        <Text c="dimmed">Nothing in this period.</Text>
      ) : (
        <Table.ScrollContainer minWidth={columns.length * 96} scrollAreaProps={{ type: 'auto' }}>
          <Table
            aria-labelledby={id}
            highlightOnHover
            // Numbers, dates and job numbers stay on one line; the container scrolls instead.
            style={{ whiteSpace: 'nowrap' }}
          >
            <Table.Thead>
              <Table.Tr>
                {columns.map((c, i) => (
                  <Table.Th
                    key={c.header}
                    scope="col"
                    ta={c.numeric ? 'right' : undefined}
                    style={i === 0 ? STICKY_FIRST : undefined}
                  >
                    {c.header}
                  </Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r, n) => (
                <Table.Tr key={n}>
                  {columns.map((c, i) => (
                    <Table.Td
                      key={c.header}
                      ta={c.numeric ? 'right' : undefined}
                      style={i === 0 ? STICKY_FIRST : undefined}
                    >
                      {c.cell ? c.cell(r) : show(c.value(r))}
                    </Table.Td>
                  ))}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
