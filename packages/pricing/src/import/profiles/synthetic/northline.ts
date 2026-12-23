import { ImportProfile } from '../../profile.js';

// SYNTHETIC fixture profile; TODO(real-data): one per real supplier.
/** fixtures/price-sheets/northline-hardware_2026_price-list.csv: SKU list, net price in "Your Price". */
export const northlineProfile = ImportProfile.parse({
  id: 'northline-synthetic',
  supplierId: 'northline',
  version: 1,
  source: 'csv',
  tables: [
    {
      layout: 'list',
      headerMatch: ['SKU', 'UOM'],
      kind: 'hardware',
      columns: { key: 'SKU', price: 'Your Price (CAD)', unit: 'UOM' },
    },
  ],
  unitMap: { EA: 'each', PC: 'each', KIT: 'each', 'LIN FT': 'linft', 'L/F': 'linft' },
  discontinued: { column: 'Your Price (CAD)', pattern: '^DISC$' },
});
