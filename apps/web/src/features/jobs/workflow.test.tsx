import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { jobsApi, statusesApi, tasksApi, workOrdersApi } from './api.js';

async function job() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  return jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
}

describe('job workflow', () => {
  it('a custom status shows its name and colour; the automatic one is its tooltip', async () => {
    const j = await job();
    const s = await statusesApi.create({ name: 'Waiting on builder', color: '#aa5500' });
    await jobsApi.update(j.id, { ...j, customStatusId: s.id });
    renderApp(`/jobs/${j.id}`);
    const badge = await screen.findByText('Waiting on builder', { selector: '[title] *' });
    const titled = badge.closest('[title]');
    expect(titled?.getAttribute('title')).toMatch(/^New since \d{4}-\d{2}-\d{2}$/);
    expect(titled?.getAttribute('style')).toContain('#aa5500');
  });

  it('a blocked task cannot be ticked and names its dependency', async () => {
    const j = await job();
    const a = await tasksApi.create(j.id, { title: 'Measure' });
    await tasksApi.create(j.id, { title: 'Order glass', dependsOn: [a.id] });
    renderApp(`/jobs/${j.id}`);
    expect(await screen.findByRole('checkbox', { name: 'Order glass' })).toBeDisabled();
    expect(screen.getByText('Waiting on: Measure')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'Measure' }));
    expect(await screen.findByRole('checkbox', { name: 'Order glass' })).toBeEnabled();
  });

  it('completing a measure work order changes the badge to Measured', async () => {
    const j = await job();
    const wo = await workOrdersApi.create(j.id, { kind: 'measure' });
    await workOrdersApi.issue(wo.id, wo.version);
    renderApp(`/jobs/${j.id}`);
    const panel = await screen.findByRole('region', { name: 'Work orders' });
    expect(await screen.findByTitle(/^since /)).toHaveTextContent('New');
    await userEvent.setup().click(within(panel).getByRole('button', { name: 'Complete' }));
    expect(await screen.findByText('Measured')).toBeInTheDocument();
  });

  it('an accepted quote offers "Start variation"', async () => {
    const j = await job();
    const q = await jobsApi.newQuote(j.id);
    const db = loadWork();
    for (const x of db.quotes) x.status = 'ACCEPTED';
    saveWork(db);
    renderApp(`/quotes/${q.id}`);
    expect(await screen.findByRole('button', { name: 'Start variation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revise' })).not.toBeInTheDocument();
  });
});
