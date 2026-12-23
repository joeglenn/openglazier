import type { RawTable } from './profile.js';

/** Tiny RFC 4180 splitter for tests; the api's CSV reader (Task 7) is the real one. */
export function csvTable(text: string): RawTable {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"' && text.charAt(i + 1) === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row.length === 1 && row[0] === '' ? [] : row);
      row = [];
      cell = '';
    } else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return { rows, sourceRows: rows.map((_, i) => i + 1), origin: {} };
}

/** Rows typed inline; source rows count from 1. */
export const table = (
  rows: readonly (readonly string[])[],
  origin: RawTable['origin'] = {},
): RawTable => ({
  rows,
  sourceRows: rows.map((_, i) => i + 1),
  origin,
});

// The shipped SYNTHETIC profiles for the CSV fixtures.
export { northlineProfile } from './profiles/synthetic/northline.js';
export { prairieProfile } from './profiles/synthetic/prairie.js';
