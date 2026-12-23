import { ImportProfile } from '../../profile.js';

// SYNTHETIC fixture profile; TODO(real-data): one per real supplier.
/** fixtures/price-sheets/chinook-shower-hardware_2026-12_dealer-net.pdf: a table over 2 pages. */
export const chinookProfile = ImportProfile.parse({
  id: 'chinook-synthetic',
  supplierId: 'chinook',
  version: 1,
  source: 'pdf',
  // Column left edges from the fixture: Part # 49.5, Description 119.5, Finish 369.5, Unit 464.5,
  // Dealer Net 504.5 (prices are right-aligned past it).
  pdfColumnsX: [45, 115, 365, 460, 500],
  tables: [
    {
      layout: 'list',
      headerMatch: ['Part #', 'Dealer Net'],
      kind: 'hardware',
      columns: { key: 'Part #', price: 'Dealer Net', unit: 'Unit' },
    },
  ],
  unitMap: { ea: 'each', pr: 'each', set: 'each', kit: 'each' },
  skipRows: ['^Chinook Shower Hardware .* - Page \\d+\\b'],
});
