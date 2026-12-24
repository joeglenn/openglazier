import { SupplierSchema, type DesignCreate } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { acceptedJob } from '../../test/billing.js';
import { renderApp } from '../../test/render.js';
import { billingApi } from '../billing/api.js';
import { crmApi } from '../crm/api.js';
import { downloadCsv } from '../design/cut-list-csv.js';
import { designApi } from '../design/api.js';
import { jobsApi } from '../jobs/api.js';
import { procurementApi } from '../procurement/api.js';

vi.mock(import('../design/cut-list-csv.js'), async (original) => ({
  ...(await original()),
  downloadCsv: vi.fn(),
}));

const doorPanel = () =>
  DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')
    ?.input as unknown as DesignCreate['input'];

/** Clicks the button and checks the CSV: header row, then one line per row of the table. */
async function exported(
  table: string,
  header: string,
  filename: RegExp | string,
  button = 'Export CSV',
) {
  const rows =
    within(await screen.findByRole('table', { name: table })).getAllByRole('row').length - 1;
  await userEvent.click(screen.getByRole('button', { name: button }));
  const [csv, name] = vi.mocked(downloadCsv).mock.lastCall ?? ['', ''];
  const lines = csv.split('\r\n');
  expect(lines[0]).toBe(`\uFEFF${header}`);
  expect(lines.length - 2).toBe(rows); // the last \r\n leaves an empty string
  expect(name).toMatch(filename);
  return lines;
}

beforeEach(() => {
  vi.mocked(downloadCsv).mockClear();
});

describe('P7: every list page exports the rows it shows', () => {
  it('customers', async () => {
    resetMockDb(seededOwner());
    await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential', phone: '+14035550100' });
    await crmApi.createCustomer({ name: '=Evil Co', type: 'commercial' });
    renderApp('/customers');
    const lines = await exported('Customers', 'Name,Type,Phone,Email', 'customers.csv');
    expect(lines).toContain('"\'=Evil Co",commercial,,');
    expect(
      screen.getByText('Shows up to 50; the Customers report exports all.'),
    ).toBeInTheDocument();
  });

  it('leads', async () => {
    resetMockDb(seededOwner());
    await crmApi.createLead({
      source: 'phone',
      name: 'Pat Lead',
      email: null,
      phone: null,
      jobType: 'Shower',
      roughSize: '',
      message: '',
      address: '',
    });
    renderApp('/leads');
    await exported(
      'Leads',
      'Name,Phone,Email,Job type,Rough size,Photos,Source,Received,Status',
      'leads.csv',
    );
  });

  it('jobs', async () => {
    await acceptedJob();
    renderApp('/jobs');
    await exported('Jobs', 'Number,Customer,Title,Status', 'jobs.csv');
  });

  it('quotes', async () => {
    await acceptedJob();
    renderApp('/quotes');
    await exported('Quotes', 'Number,Customer,Job,Status,Flags,Total', 'quotes.csv');
  });

  it('diary search', async () => {
    await acceptedJob();
    renderApp('/diary');
    await screen.findByRole('list', { name: 'Results' });
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    const [csv, name] = vi.mocked(downloadCsv).mock.lastCall ?? ['', ''];
    const items = within(screen.getByRole('list', { name: 'Results' })).getAllByRole('listitem');
    expect([csv.split('\r\n')[0], csv.split('\r\n').length - 2, name]).toEqual([
      '\uFEFFJob,Kind,Created,Body,Pinned,Tags',
      items.length,
      'diary-search.csv',
    ]);
  });

  it('invoices and the aging strip', async () => {
    const { job } = await acceptedJob();
    const draft = await billingApi.create(job.id, { kind: 'deposit', percentBp: 5000 });
    await billingApi.issue(draft.id, draft.version, false);
    renderApp('/invoices');
    await exported(
      'Invoices list',
      'Number,Kind,Job,Customer,Status,Overdue,Due,Total,Balance',
      'invoices.csv',
      'Export CSV: Invoices',
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV: Aging' }));
    const [csv, name] = vi.mocked(downloadCsv).mock.lastCall ?? ['', ''];
    expect(csv.split('\r\n').slice(0, 2)).toEqual(['\uFEFFBucket,Total', 'current,753.11']);
    expect(name).toMatch(/^aging-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it('purchase orders', async () => {
    resetMockDb(seededOwner());
    const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
    const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
    const design = await designApi.create({
      moduleId: 'shower',
      name: 'Smith',
      input: doorPanel(),
    });
    await jobsApi.addItem(job.id, { description: 'Smith', designId: design.id });
    const [supplier] = await apiFetch('/catalog/suppliers', { schema: SupplierSchema.array() });
    await procurementApi.createFromJob(job.id, { supplierId: supplier?.id ?? '' });
    renderApp('/purchase-orders');
    await exported(
      'Purchase orders',
      'Number,Supplier,Job,Status,Overdue,Expected,Total',
      'purchase-orders.csv',
    );
  });

  it('designs', async () => {
    resetMockDb(seededOwner());
    await designApi.create({ moduleId: 'shower', name: 'Smith ensuite', input: doorPanel() });
    renderApp('/designs');
    await exported('Designs', 'Name,Module,Updated,Price', 'designs.csv');
  });

  it('price books and the picked book’s lines', async () => {
    resetMockDb(seededOwner());
    renderApp('/catalog?tab=price-books');
    await exported(
      'Prices',
      'Kind,Key,Item,Cost,Unit',
      /^price-book-[a-z0-9-]+-v\d+\.csv$/,
      'Export CSV: Prices',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV: Price books' }));
    const [csv, name] = vi.mocked(downloadCsv).mock.lastCall ?? ['', ''];
    expect([csv.split('\r\n')[0], name]).toEqual([
      '\uFEFFSupplier,Version,Status,Effective from,Prices',
      'price-books.csv',
    ]);
  });
});
