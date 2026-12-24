/**
 * SYNTHETIC: hand-computed in docs/plans/phase-10-reporting.md. TODO(real-data): none (test data).
 * The report dataset's fixed ids and every report's expected answer for REPORT_FIXTURE_PERIOD.
 */
import type {
  CashFlow,
  CustomerReport,
  JobReport,
  QuoteReport,
  SupplierReport,
  VisitReport,
} from './reporting.js';
import { addDays } from './zoned.js';

/** A fixed uuid of the SYNTHETIC report dataset; the fixture's own rows use n ≥ 0x100. */
export const reportFixtureId = (n: number) =>
  `01940000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const id = reportFixtureId;

export const REPORT_FIXTURE_IDS = {
  c1: id(0xa1),
  c2: id(0xa2),
  c3: id(0xa3),
  j1: id(0xb1),
  j2: id(0xb2),
  j3: id(0xb3),
  j4: id(0xb4),
  j5: id(0xb5),
  q1: id(0xc1),
  q2: id(0xc2),
  q3: id(0xc3),
  q4: id(0xc4),
  q5: id(0xc5),
  q6: id(0xc6),
  inv1: id(0xd1),
  inv2: id(0xd2),
  inv3: id(0xd3),
  inv4: id(0xd4),
  cn1: id(0xd5),
  s1: id(0xe1),
  s2: id(0xe2),
  v1: id(0xf1),
  v2: id(0xf2),
  v3: id(0xf3),
} as const;

export const REPORT_FIXTURE_PERIOD = { from: '2025-01-01', to: '2025-03-31' } as const;

const ID = REPORT_FIXTURE_IDS;
const m = (c: number) => ({ cents: String(c) });
const split = (glass: number, hardware: number, labour: number, other: number) => ({
  glass: m(glass),
  hardware: m(hardware),
  labour: m(labour),
  other: m(other),
  total: m(glass + hardware + labour + other),
});
const C1 = 'SYNTHETIC Foothills Builders';
const C2 = 'SYNTHETIC Jo Example';
const C3 = 'SYNTHETIC Bow Dental';

const J1 = {
  jobId: ID.j1,
  number: 'SYN-J1',
  title: 'SYNTHETIC ensuite shower',
  customerId: ID.c1,
  customerName: C1,
  jobType: 'SYNTHETIC Shower',
  source: 'phone',
  status: 'PAID',
  on: '2025-01-10',
  quoted: { sell: m(200000), cost: split(63000, 30000, 17000, 0), minutes: 120, marginBp: '4500' },
  invoiced: m(200000),
  actual: { cost: split(65000, 30000, 53125, 0), minutes: 375, marginBp: '2594' },
} as const satisfies JobReport['jobs'][number];
const J2 = {
  jobId: ID.j2,
  number: 'SYN-J2',
  title: 'SYNTHETIC lobby mirrors',
  customerId: ID.c1,
  customerName: C1,
  jobType: 'SYNTHETIC Mirror',
  source: 'web_form',
  status: 'PAID',
  on: '2025-02-12',
  quoted: { sell: m(85000), cost: split(37500, 4000, 8500, 2000), minutes: 60, marginBp: '3882' },
  invoiced: m(80000),
  actual: { cost: split(38000, 0, 9917, 0), minutes: 70, marginBp: '4010' },
} as const satisfies JobReport['jobs'][number];
const J3 = {
  jobId: ID.j3,
  number: 'SYN-J3',
  title: 'SYNTHETIC entrance door',
  customerId: ID.c2,
  customerName: C2,
  jobType: 'SYNTHETIC Entrance',
  source: 'walk_in',
  status: 'INVOICE_OVERDUE',
  on: '2025-03-07',
  quoted: { sell: m(300000), cost: split(118000, 45000, 17000, 0), minutes: 120, marginBp: '4000' },
  invoiced: m(150000),
  actual: { cost: split(0, 0, 0, 0), minutes: 0, marginBp: null },
} as const satisfies JobReport['jobs'][number];

/** One group row from a single job (`marginJobs` 1 when the job has an actual margin). */
const groupOf = (key: string, label: string, j: typeof J1 | typeof J2 | typeof J3) => ({
  key,
  label,
  jobs: 1,
  marginJobs: j.actual.marginBp === null ? 0 : 1,
  quotedSell: j.quoted.sell,
  quotedCost: j.quoted.cost.total,
  quotedMarginBp: j.quoted.marginBp,
  invoiced: j.invoiced,
  actualCost: j.actual.cost.total,
  actualMarginBp: j.actual.marginBp,
  quotedMinutes: j.quoted.minutes,
  actualMinutes: j.actual.minutes,
});

const zero = m(0);
const outcome = (key: string, label: string, o: Partial<QuoteReport['byType'][number]>) => ({
  key,
  label,
  sent: 0,
  won: 0,
  lost: 0,
  expired: 0,
  cancelled: 0,
  open: 0,
  wonValue: zero,
  lostValue: zero,
  openValue: zero,
  winRateBp: null,
  ...o,
});
const quoteRow = (
  n: 1 | 2 | 3 | 4 | 5 | 6,
  job:
    | typeof J1
    | typeof J2
    | typeof J3
    | {
        jobId: string;
        number: string;
        customerName: string;
        jobType: string;
        source: 'email' | 'none';
      },
  r: Pick<
    QuoteReport['quotes'][number],
    | 'status'
    | 'sentOn'
    | 'acceptedOn'
    | 'value'
    | 'lostReason'
    | 'enquiryToSentDays'
    | 'sentToAcceptedDays'
  >,
) => ({
  quoteId: ID[`q${String(n)}` as `q${typeof n}`],
  number: `SYN-Q${String(n)}`,
  jobId: job.jobId,
  jobNumber: job.number,
  customerName: job.customerName,
  jobType: job.jobType,
  source: job.source,
  ...r,
});
const J4 = {
  jobId: ID.j4,
  number: 'SYN-J4',
  customerName: C3,
  jobType: 'SYNTHETIC Railing',
  source: 'email',
} as const;
const J5 = {
  jobId: ID.j5,
  number: 'SYN-J5',
  customerName: C2,
  jobType: 'SYNTHETIC Shower',
  source: 'none',
} as const;
const week = { invoices: zero, accepted: zero, total: zero };

const customer = (
  o: Partial<CustomerReport['customers'][number]> &
    Pick<
      CustomerReport['customers'][number],
      'customerId' | 'name' | 'type' | 'jobs' | 'invoicedJobs' | 'kind' | 'firstJobOn' | 'lastJobOn'
    >,
) => ({
  lifetimeValue: zero,
  invoiced: zero,
  paid: zero,
  balance: zero,
  overdue: zero,
  paidInvoices: 0,
  paidOnTime: 0,
  onTimeBp: null,
  medianDaysToPay: null,
  ...o,
});

export const SYNTHETIC_REPORTS: {
  jobs: JobReport;
  quotes: QuoteReport;
  cashFlow: CashFlow;
  customers: CustomerReport['customers'];
  suppliers: SupplierReport;
  visits: VisitReport;
} = {
  jobs: {
    jobs: [J1, J2, J3],
    byType: [
      groupOf('SYNTHETIC Entrance', 'SYNTHETIC Entrance', J3),
      groupOf('SYNTHETIC Mirror', 'SYNTHETIC Mirror', J2),
      groupOf('SYNTHETIC Shower', 'SYNTHETIC Shower', J1),
    ],
    byCustomer: [
      {
        key: ID.c1,
        label: C1,
        jobs: 2,
        marginJobs: 2,
        quotedSell: m(285000),
        quotedCost: m(162000),
        quotedMarginBp: '4316',
        invoiced: m(280000),
        actualCost: m(196042),
        actualMarginBp: '2999',
        quotedMinutes: 180,
        actualMinutes: 445,
      },
      groupOf(ID.c2, C2, J3),
    ],
    bySource: [
      groupOf('phone', 'Phone', J1),
      groupOf('walk_in', 'Walk-in', J3),
      groupOf('web_form', 'Web form', J2),
    ],
    totals: {
      key: 'total',
      label: 'Total',
      jobs: 3,
      marginJobs: 2,
      quotedSell: m(585000),
      quotedCost: m(342000),
      quotedMarginBp: '4154',
      invoiced: m(430000),
      actualCost: m(196042),
      actualMarginBp: '2999',
      quotedMinutes: 300,
      actualMinutes: 445,
    },
  },
  quotes: {
    quotes: [
      quoteRow(1, J1, {
        status: 'ACCEPTED',
        sentOn: '2025-01-08',
        acceptedOn: '2025-01-10',
        value: m(200000),
        lostReason: null,
        enquiryToSentDays: 2,
        sentToAcceptedDays: 2,
      }),
      quoteRow(4, J4, {
        status: 'LOST',
        sentOn: '2025-01-31',
        acceptedOn: null,
        value: m(500000),
        lostReason: '=HYPERLINK("https://example.com","Price")',
        enquiryToSentDays: 11,
        sentToAcceptedDays: null,
      }),
      quoteRow(2, J2, {
        status: 'ACCEPTED',
        sentOn: '2025-02-04',
        acceptedOn: '2025-02-12',
        value: m(85000),
        lostReason: null,
        enquiryToSentDays: 1,
        sentToAcceptedDays: 8,
      }),
      quoteRow(5, J4, {
        status: 'EXPIRED',
        sentOn: '2025-02-10',
        acceptedOn: null,
        value: m(450000),
        lostReason: null,
        enquiryToSentDays: null,
        sentToAcceptedDays: null,
      }),
      quoteRow(3, J3, {
        status: 'ACCEPTED',
        sentOn: '2025-03-05',
        acceptedOn: '2025-03-07',
        value: m(300000),
        lostReason: null,
        enquiryToSentDays: 2,
        sentToAcceptedDays: 2,
      }),
      quoteRow(6, J5, {
        status: 'VIEWED',
        sentOn: '2025-03-25',
        acceptedOn: null,
        value: m(120000),
        lostReason: null,
        enquiryToSentDays: 1,
        sentToAcceptedDays: null,
      }),
    ],
    summary: {
      ...outcome('total', 'Total', {
        sent: 6,
        won: 3,
        lost: 1,
        expired: 1,
        open: 1,
        wonValue: m(585000),
        lostValue: m(950000),
        openValue: m(120000),
        winRateBp: '6000',
      }),
      medianEnquiryToSentDays: 2,
      medianSentToAcceptedDays: 2,
    },
    byType: [
      outcome('SYNTHETIC Entrance', 'SYNTHETIC Entrance', {
        sent: 1,
        won: 1,
        wonValue: m(300000),
        winRateBp: '10000',
      }),
      outcome('SYNTHETIC Mirror', 'SYNTHETIC Mirror', {
        sent: 1,
        won: 1,
        wonValue: m(85000),
        winRateBp: '10000',
      }),
      outcome('SYNTHETIC Railing', 'SYNTHETIC Railing', {
        sent: 2,
        lost: 1,
        expired: 1,
        lostValue: m(950000),
        winRateBp: '0',
      }),
      outcome('SYNTHETIC Shower', 'SYNTHETIC Shower', {
        sent: 2,
        won: 1,
        open: 1,
        wonValue: m(200000),
        openValue: m(120000),
        winRateBp: '10000',
      }),
    ],
    bySource: [
      outcome('email', 'Email', {
        sent: 2,
        lost: 1,
        expired: 1,
        lostValue: m(950000),
        winRateBp: '0',
      }),
      outcome('none', 'None', { sent: 1, open: 1, openValue: m(120000) }),
      outcome('phone', 'Phone', { sent: 1, won: 1, wonValue: m(200000), winRateBp: '10000' }),
      outcome('walk_in', 'Walk-in', { sent: 1, won: 1, wonValue: m(300000), winRateBp: '10000' }),
      outcome('web_form', 'Web form', { sent: 1, won: 1, wonValue: m(85000), winRateBp: '10000' }),
    ],
    months: [
      {
        month: '2025-01',
        quotesSent: 2,
        quotedValue: m(700000),
        won: 1,
        wonValue: m(200000),
        invoiced: m(200000),
        received: m(105000),
        surcharges: m(2520),
      },
      {
        month: '2025-02',
        quotesSent: 2,
        quotedValue: m(535000),
        won: 1,
        wonValue: m(85000),
        invoiced: m(85000),
        received: zero,
        surcharges: zero,
      },
      {
        month: '2025-03',
        quotesSent: 2,
        quotedValue: m(420000),
        won: 1,
        wonValue: m(300000),
        invoiced: m(145000),
        received: m(326500),
        surcharges: zero,
      },
    ],
    forecast: {
      asOf: '2025-03-31',
      backlog: m(150000),
      openPipeline: m(120000),
      winRateBp: '6000',
      weightedPipeline: m(72000),
      total: m(222000),
    },
  },
  cashFlow: {
    asOf: '2025-03-31',
    overdue: m(20000),
    weeks: [
      { start: '2025-03-31', ...week },
      { start: '2025-04-07', invoices: zero, accepted: m(157500), total: m(157500) },
      ...Array.from({ length: 11 }, (_, i) => ({ start: addDays('2025-04-14', 7 * i), ...week })),
    ],
    later: zero,
    unscheduled: zero,
    total: m(177500),
    items: [
      {
        kind: 'invoice',
        id: ID.inv4,
        label: 'SYN-INV4',
        jobNumber: 'SYN-J3',
        customerName: C2,
        expectedOn: '2025-03-07',
        amount: m(20000),
        overdue: true,
      },
      {
        kind: 'accepted',
        id: ID.j3,
        label: 'SYN-Q3',
        jobNumber: 'SYN-J3',
        customerName: C2,
        expectedOn: '2025-04-10',
        amount: m(157500),
        overdue: false,
      },
    ],
  },
  customers: [
    customer({
      customerId: ID.c3,
      name: C3,
      type: 'commercial',
      jobs: 1,
      invoicedJobs: 0,
      kind: 'prospect',
      firstJobOn: '2025-01-20',
      lastJobOn: '2025-01-20',
    }),
    customer({
      customerId: ID.c1,
      name: C1,
      type: 'builder',
      jobs: 2,
      invoicedJobs: 2,
      kind: 'repeat',
      firstJobOn: '2025-01-06',
      lastJobOn: '2025-02-03',
      lifetimeValue: m(280000),
      invoiced: m(294000),
      paid: m(294000),
      paidInvoices: 3,
      paidOnTime: 2,
      onTimeBp: '6667',
      medianDaysToPay: 12,
    }),
    customer({
      customerId: ID.c2,
      name: C2,
      type: 'residential',
      jobs: 2,
      invoicedJobs: 1,
      kind: 'one-off',
      firstJobOn: '2025-03-03',
      lastJobOn: '2025-03-24',
      lifetimeValue: m(150000),
      invoiced: m(157500),
      paid: m(137500),
      balance: m(20000),
      overdue: m(20000),
    }),
  ],
  suppliers: {
    suppliers: [
      {
        supplierId: ID.s1,
        name: 'SYNTHETIC Glass Co',
        kind: 'glass',
        leadDays: 5,
        pos: 3,
        received: 3,
        open: 0,
        overdueOpen: 0,
        onTime: 1,
        onTimeBp: '3333',
        medianLeadDays: 9,
        ordered: m(163500),
        receivedCost: m(103000),
        variance: m(-60500),
        reworks: { supplier: 1, me: 0, site_condition: 0 },
      },
      {
        supplierId: ID.s2,
        name: 'SYNTHETIC Hardware Supply',
        kind: 'hardware',
        leadDays: 4,
        pos: 2,
        received: 1,
        open: 1,
        overdueOpen: 1,
        onTime: 1,
        onTimeBp: '10000',
        medianLeadDays: 3,
        ordered: m(75000),
        receivedCost: m(30000),
        variance: zero,
        reworks: { supplier: 0, me: 0, site_condition: 0 },
      },
    ],
  },
  visits: {
    visits: [
      {
        visitId: ID.v1,
        jobId: ID.j1,
        jobNumber: 'SYN-J1',
        kind: 'install',
        startsOn: '2025-01-28',
        crew: 2,
        bookedMinutes: 360,
        loggedMinutes: 375,
        varianceMinutes: 15,
        reschedules: 1,
      },
      {
        visitId: ID.v2,
        jobId: ID.j2,
        jobNumber: 'SYN-J2',
        kind: 'install',
        startsOn: '2025-02-26',
        crew: 1,
        bookedMinutes: 60,
        loggedMinutes: 70,
        varianceMinutes: 10,
        reschedules: 2,
      },
    ],
    totals: {
      visits: 2,
      bookedMinutes: 420,
      loggedMinutes: 445,
      varianceMinutes: 25,
      reschedules: 3,
      rescheduledVisits: 2,
    },
  },
};
