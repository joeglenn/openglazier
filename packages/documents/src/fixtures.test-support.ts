import type { RunSheetVisit } from './run-sheet.js';
import type { InvoiceSnapshot, PurchaseOrder, WorkOrder } from '@openglazier/contracts';
import type { Branding } from './layout.js';

import { SYNTHETIC_SNAPSHOT } from '../../contracts/src/fixtures.test-support.js';

export { SYNTHETIC_SNAPSHOT };

/** SYNTHETIC: a made-up company for template and PDF tests. TODO(real-data): the owner's branding. */
export const BRANDING: Branding = {
  name: 'Example Glass Co.',
  address: '100 Sample Rd, Calgary AB',
  phone: '+140****0100',
  email: 'office@example.com',
  gstNumber: '123456789 RT0001',
  logoDataUrl: null,
  timezone: 'America/Edmonton',
};

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const IN = 8128;

/**
 * SYNTHETIC: a sent PO. 1 × $1,000.00 glass + 2 × $117.28 hinges = $1,234.56. Sent 03:00 UTC on
 * Dec 2, which is still Dec 1 in Calgary.
 */
export const SYNTHETIC_PO: PurchaseOrder = {
  id: ID(1),
  version: 3,
  number: 'PO-000042',
  jobId: ID(2),
  jobNumber: 'J-000007',
  supplierId: ID(3),
  supplierName: 'Prairie Glass & <Supply>',
  supplierEmail: 'orders@example.com',
  status: 'SENT',
  selfCheck: { drawingsConfirmed: true, noApproximateMeasures: true, quantitiesChecked: true },
  expectedAt: '2026-12-10',
  sentAt: '2026-12-02T03:00:00.000Z',
  acknowledgedAt: null,
  receivedAt: null,
  notes: 'Deliver to the side door.',
  overdue: false,
  lines: [
    {
      id: ID(10),
      version: 0,
      kind: 'glass',
      description: 'd1 clear 3/8" 24" × 71 1/2"',
      qty: 1,
      unitCost: { cents: '100000' },
      jobItemId: ID(20),
      receivedQty: 0,
      actualUnitCost: null,
      sku: null,
      panel: { panelId: 'd1', widthTicks: 24 * IN, heightTicks: 71.5 * IN, glassKey: 'clear|3048' },
      design: { designId: ID(30), resultHash: '0123456789abcdef' },
      stale: false,
    },
    {
      id: ID(11),
      version: 0,
      kind: 'hardware',
      description: 'GENERIC-HINGE',
      qty: 2,
      unitCost: { cents: '11728' },
      jobItemId: ID(20),
      receivedQty: 0,
      actualUnitCost: null,
      sku: 'GENERIC-HINGE',
      panel: null,
      design: null,
      stale: false,
    },
  ],
  total: { cents: '123456' },
};

/** SYNTHETIC: an issued install work order for the same job. */
export const SYNTHETIC_WO: WorkOrder = {
  id: ID(40),
  version: 1,
  jobId: ID(2),
  number: 'WO-000003',
  kind: 'install',
  jobItemIds: [],
  scheduledFor: '2026-12-15',
  notes: 'Bring the <long> suction cups & a drop cloth.',
  status: 'ISSUED',
  issuedAt: '2026-12-02T03:00:00.000Z',
  completedAt: null,
};

/**
 * SYNTHETIC: one crew day, listed out of order. Instants are UTC; the run sheet prints them in
 * BRANDING.timezone. TODO(real-data): a real day once the owner schedules on OpenGlazier.
 */
export const SYNTHETIC_DAY: readonly RunSheetVisit[] = [
  {
    startsAt: '2027-01-11T20:00:00.000Z',
    endsAt: '2027-01-11T21:30:00.000Z',
    arrivalTo: '2027-01-11T21:00:00.000Z',
    kind: 'service',
    workOrderNumber: 'WO-000012',
    jobNumber: 'J-000009',
    customer: 'Smith & Sons <Ltd>',
    phone: null,
    address: null,
    access: '',
    crew: ['Ana'],
    highlight: '',
    notes: 'Adjust the door <sweep>.',
    items: [],
    status: 'CHANGE_REQUESTED',
  },
  {
    startsAt: '2027-01-11T15:00:00.000Z',
    endsAt: '2027-01-11T19:00:00.000Z',
    arrivalTo: '2027-01-11T17:00:00.000Z',
    kind: 'install',
    workOrderNumber: 'WO-000003',
    jobNumber: 'J-000007',
    customer: 'Example Homes',
    phone: '+1 403 555 0100',
    address: '12 Main St & 3 Ave, Calgary AB',
    access: 'Lockbox code from the office; dog in yard',
    crew: ['Ana', 'Bo'],
    highlight: 'Glass is 3/8" low-iron: two people to carry',
    notes: '',
    items: ['Main bath shower', 'Hall mirror'],
    status: 'CONFIRMED',
  },
];

/**
 * SYNTHETIC: the final invoice of the quote above after a 50% deposit (INV-000012, $753.11).
 * $1,434.50 − $717.25 = $717.25; GST 5% = $35.8625 → $35.86; total $753.11. The job totals
 * $1,506.22, 1¢ under the quote, because each invoice rounds its own GST (plan Phase 9 Review Focus 5).
 */
export const SYNTHETIC_INVOICE: InvoiceSnapshot = {
  number: 'INV-000013',
  kind: 'final',
  issuedOn: '2027-03-01',
  dueOn: '2027-03-31',
  termsDays: 30,
  units: SYNTHETIC_SNAPSHOT.units,
  customer: SYNTHETIC_SNAPSHOT.customer,
  site: SYNTHETIC_SNAPSHOT.site,
  jobTitle: SYNTHETIC_SNAPSHOT.jobTitle,
  quoteNumber: 'Q-0001',
  creditedNumber: null,
  presentation: SYNTHETIC_SNAPSHOT.presentation,
  terms: 'Payment is due by the due date shown.',
  notes: '',
  lines: [
    ...(SYNTHETIC_SNAPSHOT.options[0]?.lines ?? []),
    {
      description: 'Less INV-000012 deposit',
      qty: 1,
      unitPrice: { cents: '-71725' },
      amount: { cents: '-71725' },
      dimensions: [],
    },
  ],
  subtotal: { cents: '71725' },
  taxes: [{ code: 'GST', name: 'GST 5%', rateBp: '500', amount: { cents: '3586' } }],
  total: { cents: '75311' },
  totalInvoicedOnJob: { cents: '150622' },
};
