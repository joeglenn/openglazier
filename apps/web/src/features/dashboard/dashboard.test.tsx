import { SupplierSchema, type DesignCreate } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { designApi } from '../design/api.js';
import { jobsApi } from '../jobs/api.js';
import { procurementApi } from '../procurement/api.js';

const TICKED = { drawingsConfirmed: true, noApproximateMeasures: true, quantitiesChecked: true };

/** A job whose only PO is sent and received in full. */
async function receivedJob() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const input = DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')
    ?.input as unknown as DesignCreate['input'];
  const design = await designApi.create({ moduleId: 'shower', name: 'Smith ensuite', input });
  await jobsApi.addItem(job.id, { description: 'Smith ensuite', designId: design.id });
  const [supplier] = await apiFetch('/catalog/suppliers', { schema: SupplierSchema.array() });
  let po = await procurementApi.createFromJob(job.id, { supplierId: supplier?.id ?? '' });
  po = await procurementApi.setSelfCheck(po.id, { version: po.version, ...TICKED });
  po = (await procurementApi.send(po.id, po.version)).po;
  const lines = po.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty }));
  return procurementApi.receive(po.id, { version: po.version, lines });
}

const cardNames = () =>
  screen.getAllByRole('region').map((r) => r.getAttribute('aria-label') ?? '');

describe('dashboard', () => {
  it('shows the install-ready job with "since" its receipt date', async () => {
    const po = await receivedJob();
    renderApp('/');
    const card = await screen.findByRole('region', { name: 'Ready to install' });
    expect(
      await within(card).findByRole('link', { name: 'J-000001 · Ensuite shower' }),
    ).toBeInTheDocument();
    const received = new Date(po.receivedAt ?? '').toLocaleDateString('en-CA');
    expect(within(card).getByText(`since ${received}`)).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Overdue invoices' })).getByText(
        'Invoices arrive in a later phase.',
      ),
    ).toBeInTheDocument();
  });

  it('hiding a card and moving another up persists after reload', async () => {
    resetMockDb(seededOwner());
    renderApp('/');
    const user = userEvent.setup();
    await screen.findByRole('region', { name: 'Tasks due' });
    await user.click(screen.getByRole('button', { name: 'Customise' }));
    await user.click(screen.getByRole('button', { name: 'Hide Quotes to follow up' }));
    await user.click(screen.getByRole('button', { name: 'Move Tasks due up' }));
    await user.click(screen.getByRole('button', { name: 'Save layout' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Quotes to follow up' })).not.toBeInTheDocument();
    });
    cleanup();
    renderApp('/');
    await screen.findByRole('region', { name: 'Tasks due' });
    const names = cardNames();
    expect(names).not.toContain('Quotes to follow up');
    expect(names.slice(-3)).toEqual(['Tasks due', 'Overdue invoices', 'Low stock']);
  });
});
