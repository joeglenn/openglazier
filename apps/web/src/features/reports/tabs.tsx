import type {
  CashFlow,
  CsvValue,
  CustomerReport,
  JobReport,
  QuoteReport,
  SupplierReport,
  VisitReport,
} from '@openglazier/contracts';
import { SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { RouterAnchor } from '../../RouterAnchor.js';
import { AUTO_LABEL } from '../jobs/StatusBadge.js';
import {
  cashFlowQuery,
  customerReportQuery,
  jobReportQuery,
  quoteReportQuery,
  supplierReportQuery,
  visitReportQuery,
} from './api.js';
import { pct } from './ExportCsvButton.js';
import { Filters, usePeriod } from './Filters.js';
import { ReportTable, pctColumn, type ReportColumn } from './ReportTable.js';

interface Money {
  cents: string;
}
const SOURCE: Readonly<Record<string, string>> = {
  walk_in: 'Walk-in',
  phone: 'Phone',
  email: 'Email',
  web_form: 'Web form',
  none: 'None',
};
const title = (code: string) =>
  code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replaceAll('_', ' ');
const num = <T,>(header: string, value: (r: T) => CsvValue): ReportColumn<T> => ({
  header,
  numeric: true,
  value,
});
const txt = <T,>(header: string, value: (r: T) => CsvValue): ReportColumn<T> => ({
  header,
  value,
});
const jobLink = <T,>(header: string, get: (r: T) => { id: string; number: string }) => ({
  header,
  value: (r: T) => get(r).number,
  cell: (r: T) => (
    <RouterAnchor to="/jobs/$id" params={{ id: get(r).id }}>
      {get(r).number}
    </RouterAnchor>
  ),
});

/** Shown while a report loads or after its 400 (the filter row says why). */
function Waiting({ error }: { error: unknown }) {
  return error === null ? <Text c="dimmed">Loading…</Text> : null;
}

type Group = JobReport['totals'];
const GROUP_COLUMNS: readonly ReportColumn<Group>[] = [
  txt('Group', (g) => g.label),
  num('Jobs', (g) => g.jobs),
  num('Jobs with costs', (g) => g.marginJobs),
  num('Quoted sell', (g) => g.quotedSell),
  num('Quoted cost', (g) => g.quotedCost),
  pctColumn('Est. margin %', (g) => g.quotedMarginBp),
  num('Invoiced', (g) => g.invoiced),
  num('Actual cost', (g) => g.actualCost),
  pctColumn('Actual margin %', (g) => g.actualMarginBp),
  num('Quoted min', (g) => g.quotedMinutes),
  num('Actual min', (g) => g.actualMinutes),
];
type Job = JobReport['jobs'][number];
const JOB_COLUMNS: readonly ReportColumn<Job>[] = [
  jobLink('Job', (j) => ({ id: j.jobId, number: j.number })),
  txt('Customer', (j) => j.customerName),
  txt('Type', (j) => j.jobType),
  { header: 'Source', value: (j) => j.source, cell: (j) => SOURCE[j.source] },
  { header: 'Status', value: (j) => j.status, cell: (j) => AUTO_LABEL[j.status] },
  txt('On', (j) => j.on),
  num('Quoted sell', (j) => j.quoted.sell),
  num('Quoted cost', (j) => j.quoted.cost.total),
  pctColumn('Est. margin %', (j) => j.quoted.marginBp),
  num('Invoiced', (j) => j.invoiced),
  num('Glass', (j) => j.actual.cost.glass),
  num('Hardware', (j) => j.actual.cost.hardware),
  num('Labour', (j) => j.actual.cost.labour),
  num('Other', (j) => j.actual.cost.other),
  num('Actual cost', (j) => j.actual.cost.total),
  pctColumn('Actual margin %', (j) => j.actual.marginBp),
  num('Quoted min', (j) => j.quoted.minutes),
  num('Actual min', (j) => j.actual.minutes),
];

export function JobsTab() {
  const { from, to, dateBy } = usePeriod();
  const { data, error } = useQuery(jobReportQuery({ from, to, dateBy }));
  const span = `${from}-${to}`;
  return (
    <Stack>
      <Filters kind="jobs" error={error} />
      {!data ? (
        <Waiting error={error} />
      ) : (
        <>
          <ReportTable
            caption="Jobs"
            columns={JOB_COLUMNS}
            rows={data.jobs}
            filename={`jobs-${span}.csv`}
          />
          <ReportTable
            caption="By type"
            columns={GROUP_COLUMNS}
            rows={data.byType}
            filename={`jobs-by-type-${span}.csv`}
          />
          <ReportTable
            caption="By customer"
            columns={GROUP_COLUMNS}
            rows={data.byCustomer}
            filename={`jobs-by-customer-${span}.csv`}
          />
          <ReportTable
            caption="By source"
            columns={GROUP_COLUMNS}
            rows={data.bySource}
            filename={`jobs-by-source-${span}.csv`}
          />
          <ReportTable caption="Totals" columns={GROUP_COLUMNS} rows={[data.totals]} />
        </>
      )}
    </Stack>
  );
}

type Outcome = QuoteReport['byType'][number];
const OUTCOME_COLUMNS: readonly ReportColumn<Outcome>[] = [
  txt('Group', (o) => o.label),
  num('Sent', (o) => o.sent),
  num('Won', (o) => o.won),
  num('Lost', (o) => o.lost),
  num('Expired', (o) => o.expired),
  num('Cancelled', (o) => o.cancelled),
  num('Open', (o) => o.open),
  pctColumn('Win rate %', (o) => o.winRateBp),
  num('Won value', (o) => o.wonValue),
  num('Lost value', (o) => o.lostValue),
  num('Open value', (o) => o.openValue),
];
type QuoteRow = QuoteReport['quotes'][number];
const QUOTE_COLUMNS: readonly ReportColumn<QuoteRow>[] = [
  {
    header: 'Quote',
    value: (q) => q.number,
    cell: (q) => (
      <RouterAnchor to="/quotes/$id" params={{ id: q.quoteId }}>
        {q.number}
      </RouterAnchor>
    ),
  },
  jobLink('Job', (q) => ({ id: q.jobId, number: q.jobNumber })),
  txt('Customer', (q) => q.customerName),
  txt('Type', (q) => q.jobType),
  { header: 'Source', value: (q) => q.source, cell: (q) => SOURCE[q.source] },
  { header: 'Status', value: (q) => q.status, cell: (q) => title(q.status) },
  txt('Sent', (q) => q.sentOn),
  txt('Accepted', (q) => q.acceptedOn),
  num('Value', (q) => q.value),
  txt('Lost reason', (q) => q.lostReason),
  num('Enquiry → sent (days)', (q) => q.enquiryToSentDays),
  num('Sent → accepted (days)', (q) => q.sentToAcceptedDays),
];
type Month = QuoteReport['months'][number];
const MONTH_COLUMNS: readonly ReportColumn<Month>[] = [
  txt('Month', (m) => m.month),
  num('Quotes sent', (m) => m.quotesSent),
  num('Quoted value', (m) => m.quotedValue),
  num('Won', (m) => m.won),
  num('Won value', (m) => m.wonValue),
  num('Invoiced', (m) => m.invoiced),
  num('Received', (m) => m.received),
  num('Surcharges', (m) => m.surcharges),
];
interface Line {
  label: string;
  amount: CsvValue;
}
const LINE_COLUMNS: readonly ReportColumn<Line>[] = [
  txt('Item', (l) => l.label),
  num('Amount', (l) => l.amount),
];
const rate = (bp: string | null) => {
  const p = pct(bp);
  return p === null ? null : `${p}%`;
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text fw={700}>{value}</Text>
    </div>
  );
}

export function QuotesTab() {
  const { from, to } = usePeriod();
  const { data, error } = useQuery(quoteReportQuery({ from, to }));
  const span = `${from}-${to}`;
  const s = data?.summary;
  const f = data?.forecast;
  return (
    <Stack>
      <Filters kind="period" error={error} />
      {!data || !s || !f ? (
        <Waiting error={error} />
      ) : (
        <>
          <SimpleGrid
            cols={{ base: 2, sm: 4 }}
            spacing="xs"
            aria-label="Quote summary"
            role="group"
          >
            <Stat label="Sent" value={String(s.sent)} />
            <Stat label="Won" value={String(s.won)} />
            <Stat label="Lost" value={String(s.lost)} />
            <Stat label="Expired" value={String(s.expired)} />
            <Stat label="Open" value={String(s.open)} />
            <Stat label="Win rate" value={rate(s.winRateBp) ?? '—'} />
            <Stat
              label="Median enquiry → sent"
              value={
                s.medianEnquiryToSentDays === null
                  ? '—'
                  : `${String(s.medianEnquiryToSentDays)} days`
              }
            />
            <Stat
              label="Median sent → accepted"
              value={
                s.medianSentToAcceptedDays === null
                  ? '—'
                  : `${String(s.medianSentToAcceptedDays)} days`
              }
            />
          </SimpleGrid>
          <ReportTable
            caption="Quotes"
            columns={QUOTE_COLUMNS}
            rows={data.quotes}
            filename={`quotes-${span}.csv`}
          />
          <ReportTable
            caption="By type"
            columns={OUTCOME_COLUMNS}
            rows={data.byType}
            filename={`quotes-by-type-${span}.csv`}
          />
          <ReportTable
            caption="By source"
            columns={OUTCOME_COLUMNS}
            rows={data.bySource}
            filename={`quotes-by-source-${span}.csv`}
          />
          <ReportTable
            caption="Months"
            columns={MONTH_COLUMNS}
            rows={data.months}
            filename={`quote-months-${span}.csv`}
          />
          <ReportTable
            caption="Forecast"
            columns={LINE_COLUMNS}
            rows={[
              { label: `Backlog as of ${f.asOf}`, amount: f.backlog },
              { label: 'Open pipeline', amount: f.openPipeline },
              { label: 'Win rate', amount: rate(f.winRateBp) },
              { label: 'Weighted pipeline', amount: f.weightedPipeline },
              { label: 'Total', amount: f.total },
            ]}
          />
        </>
      )}
    </Stack>
  );
}

interface Bucket {
  label: string;
  invoices: Money | null;
  accepted: Money | null;
  total: Money;
}
const BUCKET_COLUMNS: readonly ReportColumn<Bucket>[] = [
  txt('When', (b) => b.label),
  num('Invoices', (b) => b.invoices),
  num('Accepted work', (b) => b.accepted),
  num('Total', (b) => b.total),
];
type Item = CashFlow['items'][number];
const ITEM_COLUMNS: readonly ReportColumn<Item>[] = [
  {
    header: 'Kind',
    value: (i) => i.kind,
    cell: (i) => (i.kind === 'invoice' ? 'Invoice' : 'Accepted work'),
  },
  txt('Document', (i) => i.label),
  txt('Job', (i) => i.jobNumber),
  txt('Customer', (i) => i.customerName),
  txt('Expected', (i) => i.expectedOn),
  num('Amount', (i) => i.amount),
  { header: 'Overdue', value: (i) => i.overdue, cell: (i) => (i.overdue ? 'Overdue' : '') },
];

export function CashFlowTab() {
  const { asOf } = usePeriod();
  const { data, error } = useQuery(cashFlowQuery({ asOf }));
  const buckets: Bucket[] = data
    ? [
        { label: 'Overdue', invoices: null, accepted: null, total: data.overdue },
        ...data.weeks.map((w) => ({ ...w, label: `Week of ${w.start}` })),
        { label: 'Later', invoices: null, accepted: null, total: data.later },
        { label: 'Unscheduled', invoices: null, accepted: null, total: data.unscheduled },
        { label: 'Total', invoices: null, accepted: null, total: data.total },
      ]
    : [];
  return (
    <Stack>
      <Filters kind="as-of" error={error} />
      {!data ? (
        <Waiting error={error} />
      ) : (
        <>
          <Text size="sm" c="dimmed">
            Money coming in, tax included: open invoice balances by due date and accepted work not
            yet invoiced.
          </Text>
          <ReportTable
            caption="Cash flow"
            columns={BUCKET_COLUMNS}
            rows={buckets}
            filename={`cash-flow-${data.asOf}.csv`}
          />
          <ReportTable
            caption="Expected payments"
            columns={ITEM_COLUMNS}
            rows={data.items}
            filename={`cash-flow-items-${data.asOf}.csv`}
          />
        </>
      )}
    </Stack>
  );
}

type Customer = CustomerReport['customers'][number];
const CUSTOMER_COLUMNS: readonly ReportColumn<Customer>[] = [
  {
    header: 'Customer',
    value: (c) => c.name,
    cell: (c) => (
      <RouterAnchor to="/customers/$id" params={{ id: c.customerId }}>
        {c.name}
      </RouterAnchor>
    ),
  },
  { header: 'Type', value: (c) => c.type, cell: (c) => title(c.type) },
  num('Jobs', (c) => c.jobs),
  num('Invoiced jobs', (c) => c.invoicedJobs),
  { header: 'Kind', value: (c) => c.kind, cell: (c) => title(c.kind) },
  txt('First job', (c) => c.firstJobOn),
  txt('Last job', (c) => c.lastJobOn),
  num('Lifetime value', (c) => c.lifetimeValue),
  num('Invoiced', (c) => c.invoiced),
  num('Paid', (c) => c.paid),
  num('Balance', (c) => c.balance),
  num('Overdue', (c) => c.overdue),
  num('Paid invoices', (c) => c.paidInvoices),
  num('Paid on time', (c) => c.paidOnTime),
  pctColumn('On time %', (c) => c.onTimeBp),
  num('Median days to pay', (c) => c.medianDaysToPay),
];

export function CustomersTab() {
  const { data, error } = useQuery(customerReportQuery);
  return (
    <Stack>
      <Filters kind="lifetime" error={error} />
      {!data ? (
        <Waiting error={error} />
      ) : (
        <>
          <Text>{`Repeat ${String(data.summary.repeat)} · One-off ${String(data.summary.oneOff)} · Prospects ${String(data.summary.prospects)}`}</Text>
          <ReportTable
            caption="Customers"
            columns={CUSTOMER_COLUMNS}
            rows={data.customers}
            filename="customers.csv"
          />
        </>
      )}
    </Stack>
  );
}

type Supplier = SupplierReport['suppliers'][number];
const SUPPLIER_COLUMNS: readonly ReportColumn<Supplier>[] = [
  txt('Supplier', (s) => s.name),
  { header: 'Kind', value: (s) => s.kind, cell: (s) => title(s.kind) },
  num('Lead days', (s) => s.leadDays),
  num('POs', (s) => s.pos),
  num('Received', (s) => s.received),
  num('Open', (s) => s.open),
  num('Overdue open', (s) => s.overdueOpen),
  num('On time', (s) => s.onTime),
  pctColumn('On time %', (s) => s.onTimeBp),
  num('Median lead days', (s) => s.medianLeadDays),
  num('Ordered', (s) => s.ordered),
  num('Received cost', (s) => s.receivedCost),
  num('Cost variance', (s) => s.variance),
  num('Reworks: supplier', (s) => s.reworks.supplier),
  num('Reworks: mine', (s) => s.reworks.me),
  num('Reworks: site', (s) => s.reworks.site_condition),
];

export function SuppliersTab() {
  const { from, to } = usePeriod();
  const { data, error } = useQuery(supplierReportQuery({ from, to }));
  return (
    <Stack>
      <Filters kind="period" error={error} />
      {!data ? (
        <Waiting error={error} />
      ) : (
        <ReportTable
          caption="Suppliers"
          columns={SUPPLIER_COLUMNS}
          rows={data.suppliers}
          filename={`suppliers-${from}-${to}.csv`}
        />
      )}
    </Stack>
  );
}

type Visit = VisitReport['visits'][number];
const VISIT_COLUMNS: readonly ReportColumn<Visit>[] = [
  jobLink('Job', (v) => ({ id: v.jobId, number: v.jobNumber })),
  { header: 'Kind', value: (v) => v.kind, cell: (v) => title(v.kind) },
  txt('Starts', (v) => v.startsOn),
  num('Crew', (v) => v.crew),
  num('Booked min', (v) => v.bookedMinutes),
  num('Logged min', (v) => v.loggedMinutes),
  num('Variance min', (v) => v.varianceMinutes),
  num('Reschedules', (v) => v.reschedules),
];
type VisitTotals = VisitReport['totals'];
const VISIT_TOTAL_COLUMNS: readonly ReportColumn<VisitTotals>[] = [
  num('Visits', (t) => t.visits),
  num('Booked min', (t) => t.bookedMinutes),
  num('Logged min', (t) => t.loggedMinutes),
  num('Variance min', (t) => t.varianceMinutes),
  num('Reschedules', (t) => t.reschedules),
  num('Rescheduled visits', (t) => t.rescheduledVisits),
];

export function VisitsTab() {
  const { from, to } = usePeriod();
  const { data, error } = useQuery(visitReportQuery({ from, to }));
  return (
    <Stack>
      <Filters kind="period" error={error} />
      {!data ? (
        <Waiting error={error} />
      ) : (
        <>
          <ReportTable
            caption="Visits"
            columns={VISIT_COLUMNS}
            rows={data.visits}
            filename={`visits-${from}-${to}.csv`}
          />
          <ReportTable caption="Visit totals" columns={VISIT_TOTAL_COLUMNS} rows={[data.totals]} />
        </>
      )}
    </Stack>
  );
}
