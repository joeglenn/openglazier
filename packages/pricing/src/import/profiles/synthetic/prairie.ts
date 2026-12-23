import { ImportProfile } from '../../profile.js';

// SYNTHETIC fixture profile; TODO(real-data): one per real supplier.
/** fixtures/price-sheets/prairie-glass-supply_2026-q4_glass-grid.csv: glass grid + FABRICATION list. */
export const prairieProfile = ImportProfile.parse({
  id: 'prairie-synthetic',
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
