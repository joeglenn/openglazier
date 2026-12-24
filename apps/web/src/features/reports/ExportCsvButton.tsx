import { toCsv, type CsvColumn } from '@openglazier/contracts';
import { Button } from '@mantine/core';
import { downloadCsv } from '../design/cut-list-csv.js';

/** Basis points as a plain percentage (`'2594'` → `'25.94'`), in bigint so no float touches it. */
export const pct = (bp: string | null): string | null => {
  if (bp === null) return null;
  const b = BigInt(bp);
  const abs = b < 0n ? -b : b;
  return `${b < 0n ? '-' : ''}${String(abs / 100n)}.${String(abs % 100n).padStart(2, '0')}`;
};

/** Saves exactly the rows a table shows, through the one CSV writer. */
export function ExportCsvButton<T>({
  filename,
  columns,
  rows,
  name,
}: {
  filename: string;
  columns: readonly CsvColumn<T>[];
  rows: readonly T[];
  /** Tells several buttons on one page apart: "Export CSV: <name>". */
  name?: string;
}) {
  return (
    <Button
      variant="default"
      aria-label={name === undefined ? undefined : `Export CSV: ${name}`}
      mih={44}
      disabled={rows.length === 0}
      onClick={() => {
        downloadCsv(toCsv(columns, rows), filename);
      }}
    >
      Export CSV
    </Button>
  );
}
