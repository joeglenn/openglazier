import { AccountantExportSchema } from '@openglazier/contracts';

/**
 * SYNTHETIC: the Q1 2027 export of the hand-computed ledger in
 * docs/plans/phase-11-accountant-export-and-stock.md, written out by hand (documents may not
 * derive it). TODO(real-data): the owner's first real quarter.
 */
const c = (n: number) => ({ cents: String(n) });
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = { jobNumber: 'J-000001', customerName: 'SYNTHETIC Customer A' };
const B = { jobNumber: 'J-000002', customerName: '=HYPERLINK("http://example.com")' };

export const Q1_EXPORT = AccountantExportSchema.parse({
  from: '2027-01-01',
  to: '2027-03-31',
  timezone: 'America/Regina',
  generatedAt: '2027-04-02T15:00:00.000Z',
  gst: {
    codes: [
      {
        code: 'GST',
        name: 'GST',
        rateBp: '500',
        invoices: { taxable: c(143450), tax: c(7173) },
        creditNotes: { taxable: c(-81725), tax: c(-4086) },
        net: { taxable: c(61725), tax: c(3087) },
      },
    ],
    line101: c(62812),
    line103: c(7173),
    line107: c(4086),
    netTax: c(3087),
    quickMethodBase: c(64812),
    surcharges: c(1087),
  },
  invoices: {
    rows: [
      {
        id: ID(2),
        number: 'INV-000002',
        kind: 'progress',
        issuedOn: '2027-02-01',
        dueOn: '2027-02-01',
        ...A,
        creditedNumber: null,
        subtotal: c(43035),
        tax: c(2152),
        total: c(45187),
      },
      {
        id: ID(3),
        number: 'INV-000003',
        kind: 'deposit',
        issuedOn: '2027-02-10',
        dueOn: '2027-02-10',
        ...B,
        creditedNumber: null,
        subtotal: c(71725),
        tax: c(3586),
        total: c(75311),
      },
      {
        id: ID(4),
        number: 'INV-000004',
        kind: 'final',
        issuedOn: '2027-03-31',
        dueOn: '2027-03-31',
        ...A,
        creditedNumber: null,
        subtotal: c(28690),
        tax: c(1435),
        total: c(30125),
      },
    ],
    totals: { subtotal: c(143450), tax: c(7173), total: c(150623) },
  },
  creditNotes: {
    rows: [
      {
        id: ID(5),
        number: 'CN-000001',
        kind: 'credit',
        issuedOn: '2027-02-12',
        dueOn: null,
        ...B,
        creditedNumber: 'INV-000003',
        subtotal: c(-71725),
        tax: c(-3586),
        total: c(-75311),
      },
      {
        id: ID(6),
        number: 'CN-000002',
        kind: 'credit',
        issuedOn: '2027-03-31',
        dueOn: null,
        ...A,
        creditedNumber: 'INV-000004',
        subtotal: c(-10000),
        tax: c(-500),
        total: c(-10500),
      },
    ],
    totals: { subtotal: c(-81725), tax: c(-4086), total: c(-85811) },
  },
  payments: {
    rows: [
      {
        id: ID(7),
        kind: 'payment',
        on: '2027-01-10',
        invoiceNumber: 'INV-000001',
        customerName: A.customerName,
        method: 'card',
        amount: c(75311),
        surcharge: c(1807),
        providerRef: null,
      },
      {
        id: ID(8),
        kind: 'payment',
        on: '2027-03-10',
        invoiceNumber: 'INV-000002',
        customerName: A.customerName,
        method: 'etransfer',
        amount: c(45187),
        surcharge: c(0),
        providerRef: null,
      },
      {
        id: ID(9),
        kind: 'refund',
        on: '2027-03-25',
        invoiceNumber: 'INV-000001',
        customerName: A.customerName,
        method: 'card',
        amount: c(-30000),
        surcharge: c(-720),
        providerRef: null,
      },
    ],
    totals: { amount: c(90498), surcharge: c(1087), charged: c(91585) },
    byMethod: [
      { method: 'card', amount: c(45311), surcharge: c(1087) },
      { method: 'etransfer', amount: c(45187), surcharge: c(0) },
    ],
  },
  aging: {
    asOf: '2027-03-31',
    rows: [
      {
        invoiceId: ID(1),
        number: 'INV-000001',
        customerName: A.customerName,
        issuedOn: '2026-12-15',
        dueOn: '2026-12-15',
        bucket: '91+',
        balance: c(30000),
      },
      {
        invoiceId: ID(4),
        number: 'INV-000004',
        customerName: A.customerName,
        issuedOn: '2027-03-31',
        dueOn: '2027-03-31',
        bucket: 'current',
        balance: c(19625),
      },
    ],
    totals: { current: c(19625), '1-30': c(0), '31-60': c(0), '61-90': c(0), '91+': c(30000) },
    creditOwing: c(0),
  },
  ties: {
    openingAr: c(75311),
    documents: c(64812),
    payments: c(90498),
    closingAr: c(49625),
    rollForward: true,
    documentTotals: true,
    taxLines: true,
    aging: true,
  },
});
