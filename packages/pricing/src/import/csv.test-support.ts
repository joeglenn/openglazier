import { ImportProfile, type RawTable } from './profile.js';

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

// SYNTHETIC test profiles for the CSV fixtures. TODO(real-data): one per real supplier (Task 7 owns
// the shipped SYNTHETIC profiles).
export const northlineProfile = ImportProfile.parse({
  id: 'northline-test',
  supplierId: 'northline',
  version: 1,
  source: 'csv',
  tables: [
    {
      layout: 'list',
      headerMatch: ['SKU', 'UOM'],
      kind: 'hardware',
      columns: { key: 'SKU', price: 'Your Price (CAD)', unit: 'UOM', description: 'Description' },
    },
  ],
  unitMap: { EA: 'each', PC: 'each', KIT: 'each', 'LIN FT': 'linft', 'L/F': 'linft' },
  discontinued: { column: 'Your Price (CAD)', pattern: '^DISC$' },
});

export const prairieProfile = ImportProfile.parse({
  id: 'prairie-test',
  supplierId: 'prairie',
  version: 1,
  source: 'csv',
  tables: [
    {
      layout: 'grid',
      headerMatch: ['Thickness', 'Clear'],
      rowKeyColumn: 'Thickness',
      valueColumns: ['Clear', 'Low-Iron', 'Bronze', 'Grey', 'Acid Etch'],
      stopAt: '^FABRICATION$',
    },
    {
      layout: 'list',
      headerMatch: ['Item', 'Unit', 'Price'],
      kind: 'process',
      columns: { key: 'Item', price: 'Price', unit: 'Unit' },
      keyMap: {
        'Flat polish': 'edge:flat-polish',
        'Pencil polish': 'edge:pencil-polish',
        'Mitre / bevel': 'edge:mitre',
        'Hole up to 1"': 'hole:upto-1in',
        'Hole 1"-2"': 'hole:1in-2in',
        'Hinge notch': 'notch:hinge',
        'Outlet cutout': 'cutout:outlet',
        'Corner clip': 'clip:corner',
      },
    },
  ],
  priceUnit: 'per_sqft',
  unitMap: { LF: 'linft', EA: 'each' },
  skipRows: ['^Min charge'],
  minBillable: { minSqftQuarters: 12, roundUpToQuarter: true },
});
