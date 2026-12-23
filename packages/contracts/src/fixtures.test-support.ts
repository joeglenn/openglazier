import type { JobProgress, QuoteSnapshot } from './sales.js';

/**
 * SYNTHETIC: a sent quote for hand-checked tests (contracts, documents, PDF).
 * 1 × $1,234.50 + 2 × $100.00 = $1,434.50; GST 5% = $71.725 → $71.73 half-up; total $1,506.23.
 */
export const SYNTHETIC_SNAPSHOT: QuoteSnapshot = {
  number: 'Q-0001',
  revNo: 1,
  issuedAt: '2026-12-01T17:00:00.000Z',
  expiresAt: '2026-12-31T17:00:00.000Z',
  units: 'imperial',
  customer: {
    name: 'Smith & Sons <Ltd>',
    email: 'smith@example.com',
    phone: '+14035550100',
    billingAddress: '1 Example St, Calgary AB',
  },
  site: { address: '1 Example St, Calgary AB' },
  jobTitle: 'Ensuite shower',
  coverNote: 'Thanks for the visit.',
  terms: '50% deposit on acceptance.',
  presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
  options: [
    {
      id: '0190a6b2-7c3e-7d41-9a51-1b2c3d4e5f61',
      label: 'Option A',
      lines: [
        {
          description: 'Frameless shower, 3/8" clear',
          qty: 1,
          unitPrice: { cents: '123450' },
          amount: { cents: '123450' },
          // 36" × 72" in ticks (8128 per inch).
          dimensions: [{ widthTicks: 292_608, heightTicks: 585_216 }],
        },
        {
          description: 'Install, per hour',
          qty: 2,
          unitPrice: { cents: '10000' },
          amount: { cents: '20000' },
          dimensions: [],
        },
      ],
      subtotal: { cents: '143450' },
      taxes: [{ code: 'GST', name: 'GST 5%', rateBp: '500', amount: { cents: '7173' } }],
      total: { cents: '150623' },
    },
  ],
};

/** A job created on 2026-12-01 with no milestone reached yet. */
export const EMPTY_PROGRESS: JobProgress = {
  createdAt: '2026-12-01T00:00:00.000Z',
  closedAt: null,
  quoteSentAt: null,
  acceptedAt: null,
  measuredAt: null,
  orderedAt: null,
  allAcknowledgedAt: null,
  materialsReadyAt: null,
  installedAt: null,
  invoicedAt: null,
  paidAt: null,
  invoiceOverdueSince: null,
};
