import { ImportProfile } from '../../profile.js';

// SYNTHETIC fixture profile; TODO(real-data): one per real supplier.
/**
 * fixtures/price-sheets/bow-river-glass_2026_price-book.xlsx: metric, sheets Glass ($/m², bare-mm
 * thickness) and Fabrication ($/m or each). The laminated row's "Min area 0.3 m2" note is per line,
 * which `minBillable` (book-wide) cannot express, so it is not imported.
 */
export const bowRiverProfile = ImportProfile.parse({
  id: 'bow-river-synthetic',
  supplierId: 'bow-river',
  version: 1,
  source: 'xlsx',
  tables: [
    {
      layout: 'list',
      headerMatch: ['Code', 'Thickness (mm)'],
      kind: 'glass',
      columns: {
        key: 'Code',
        price: 'Price / m2',
        thickness: 'Thickness (mm)',
        glassType: 'Product',
      },
      keyMap: {
        'Clear toughened': 'clear',
        'Low iron toughened': 'low-iron',
        'Silver mirror (annealed)': 'mirror',
        'Laminated 10.38 clear': 'laminated-clear',
      },
    },
    {
      layout: 'list',
      headerMatch: ['Code', 'Operation'],
      kind: 'process',
      columns: { key: 'Code', price: 'Price', unit: 'Unit' },
      keyMap: {
        'FAB-POL': 'edge:flat-polish',
        'FAB-PEN': 'edge:pencil-polish',
        'FAB-H25': 'hole:upto-1in',
        'FAB-H50': 'hole:1in-2in',
        'FAB-NOT': 'notch:hinge',
        'FAB-CUT': 'cutout:outlet',
      },
    },
  ],
  priceUnit: 'per_m2',
  thicknessUnit: 'mm',
  unitMap: { each: 'each' },
  unitConvert: { 'per metre': 'm_to_linft' },
});
