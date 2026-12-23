import { addDays, zonedToUtc } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { loadDb } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { acceptedJob, companyToday } from '../../test/billing.js';
import { renderApp } from '../../test/render.js';
import { server } from '../../test/server.js';
import { billingApi } from './api.js';

async function issuedDeposit() {
  const { job, customer } = await acceptedJob();
  const draft = await billingApi.create(job.id, { kind: 'deposit', percentBp: 5000 });
  const { invoice } = await billingApi.issue(draft.id, draft.version, false);
  return { job, customer, invoice };
}

describe('invoices', () => {
  it('Deposit 50% from the job creates a $753.11 draft; Issue shows INV-000001 and locks the lines', async () => {
    const { job } = await acceptedJob();
    renderApp(`/jobs/${job.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'Invoices' });
    await user.click(within(panel).getByRole('button', { name: 'Deposit invoice' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deposit invoice' });
    expect(within(dialog).getByLabelText('Percent of the accepted quote')).toHaveValue('50%');
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    expect(await screen.findByRole('heading', { name: 'Draft deposit' })).toBeInTheDocument();
    expect(screen.getByText('$753.11')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue(
      'Deposit 50% of Quote Q-000001 Option A',
    );
    await user.click(screen.getByRole('button', { name: 'Issue invoice' }));
    expect(await screen.findByRole('heading', { name: 'Deposit INV-000001' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Description')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Save$/ })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'Invoice totals' })).getByText('$753.11'),
    ).toBeInTheDocument();
  });

  it('Record payment $300.00 cash → Partial, balance $453.11; a second submit of the same dialog sends the same Idempotency-Key', async () => {
    const { invoice } = await issuedDeposit();
    const keys: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/payments'))
        keys.push(request.headers.get('idempotency-key') ?? '');
    });
    // The first answer is lost on the way back, as on a dropped connection.
    server.use(http.post('/api/invoices/:id/payments', () => HttpResponse.error(), { once: true }));
    renderApp(`/invoices/${invoice.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a payment on INV-000001' });
    const amount = within(dialog).getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '300.00');
    await user.click(within(dialog).getByRole('button', { name: 'Save payment' }));
    expect(await within(dialog).findByText(/Cannot reach/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save payment' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Partial')).toBeInTheDocument();
    expect(screen.getByText('$453.11')).toBeInTheDocument();
    server.events.removeAllListeners();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(loadWork().payments).toHaveLength(1);
  });

  it('Void asks "Issue a credit note for $753.11?" and the invoice becomes Credited', async () => {
    const { invoice } = await issuedDeposit();
    renderApp(`/invoices/${invoice.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Void' }));
    const dialog = await screen.findByRole('dialog', { name: 'Void INV-000001' });
    expect(within(dialog).getByText('Issue a credit note for $753.11?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Issue credit note' }));
    expect(await screen.findByText('Credited')).toBeInTheDocument();
    expect(loadWork().invoices.find((i) => i.kind === 'credit')?.number).toBe('CN-000001');
  });

  it('the aging strip shows the mock buckets and filters the list', async () => {
    const { job } = await issuedDeposit();
    const second = await billingApi.create(job.id, { kind: 'progress', percentBp: 3000 });
    await billingApi.issue(second.id, second.version, false);
    // The deposit fell due 12 days ago.
    const db = loadWork();
    const dep = db.invoices.find((i) => i.kind === 'deposit');
    if (!dep) throw new Error('issued above');
    dep.dueOn = addDays(companyToday(), -12);
    dep.overdueAt = zonedToUtc(
      addDays(dep.dueOn, 1),
      '00:00',
      loadDb().company.timezone,
    ).toISOString();
    saveWork(db);
    renderApp('/invoices');
    const user = userEvent.setup();
    const list = await screen.findByRole('table', { name: 'Invoices list' });
    await waitFor(() => {
      expect(within(list).getAllByRole('row')).toHaveLength(3);
    });
    expect(within(list).getByText('12 days overdue')).toBeInTheDocument();
    const late = screen.getByRole('button', { name: /1–30 days/ });
    expect(late).toHaveTextContent('$753.11');
    expect(screen.getByRole('button', { name: /Current/ })).toHaveTextContent('$451.87');
    await user.click(late);
    expect(late).toHaveAttribute('aria-pressed', 'true');
    expect(within(list).getAllByRole('row')).toHaveLength(2);
    expect(within(list).getByText('INV-000001')).toBeInTheDocument();
  });
});
