import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { jobsApi } from './api.js';

async function job() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  return jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
}

describe('jobs, items and the diary', () => {
  it('a pinned note stays on top until unpinned', async () => {
    const j = await job();
    await jobsApi.addNote(j.id, { body: 'Gate code 4321', pinned: true });
    await jobsApi.addNote(j.id, { body: 'Measured the opening' });
    renderApp(`/jobs/${j.id}`);
    const pinned = await screen.findByRole('region', { name: 'Pinned' });
    expect(within(pinned).getByText('Gate code 4321')).toBeInTheDocument();
    expect(within(pinned).queryByText('Measured the opening')).not.toBeInTheDocument();
    await userEvent.setup().click(within(pinned).getByRole('button', { name: 'Unpin' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Pinned' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('Gate code 4321')).toBeInTheDocument();
  });

  it('a new note with "Pin" lands in the pinned block', async () => {
    const j = await job();
    renderApp(`/jobs/${j.id}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('New note'), 'Call before arriving');
    await user.click(screen.getByRole('checkbox', { name: 'Pin' }));
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    const pinned = await screen.findByRole('region', { name: 'Pinned' });
    expect(within(pinned).getByText('Call before arriving')).toBeInTheDocument();
  });

  it('a framed-shower item takes 36 1/2" and shows it back as 36 1/2"', async () => {
    const j = await job();
    renderApp(`/jobs/${j.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Item category' }));
    await user.click(screen.getByRole('combobox', { name: 'Category' }));
    // byText: a role query over the whole page is too slow in jsdom.
    await user.click(await screen.findByText('Framed shower (SYNTHETIC)'));
    await user.type(screen.getByLabelText('Description'), 'Framed bypass');
    await user.type(screen.getByLabelText('Width'), '36 1/2');
    await user.type(screen.getByLabelText('Height'), '72');
    await user.click(screen.getByRole('button', { name: 'Add item' }));
    const items = await screen.findByRole('table', { name: 'Items' });
    expect(await within(items).findByText(/Width 36 1\/2"/)).toBeInTheDocument();
    expect(loadWork().items[0]?.fields).toEqual({ width: 296_672, height: 585_216 });
  });

  it('diary search for "temper" lists the matching entry with its job number', async () => {
    const j = await job();
    await jobsApi.addNote(j.id, { body: 'Tempered glass ordered from the supplier' });
    await jobsApi.addNote(j.id, { body: 'Site visit booked' });
    renderApp('/diary');
    await userEvent.setup().type(await screen.findByLabelText('Search the diary'), 'temper');
    const results = await screen.findByRole('list', { name: 'Results' });
    await waitFor(() => {
      expect(within(results).getAllByRole('listitem')).toHaveLength(1);
    });
    expect(within(results).getByText(/Tempered glass ordered/)).toBeInTheDocument();
    expect(within(results).getByRole('link', { name: 'J-000001' })).toBeInTheDocument();
  });
});
