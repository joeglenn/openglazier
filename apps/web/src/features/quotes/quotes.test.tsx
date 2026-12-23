import type { DesignCreate } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { designApi } from '../design/api.js';
import { jobsApi } from '../jobs/api.js';
import { quotesApi } from './api.js';

async function draft() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Smith & Sons <Ltd>', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  return { job, quote: await jobsApi.newQuote(job.id) };
}

async function addManual(
  user: ReturnType<typeof userEvent.setup>,
  d: string,
  qty: string,
  price: string,
) {
  const form = screen.getByRole('form', { name: 'Add a line' });
  await user.type(within(form).getByLabelText('Description'), d);
  await user.clear(within(form).getByLabelText('Qty'));
  await user.type(within(form).getByLabelText('Qty'), qty);
  await user.type(within(form).getByLabelText('Unit price'), price);
  await user.click(within(form).getByRole('button', { name: 'Add line' }));
  await within(screen.getByRole('table', { name: 'Lines' })).findByDisplayValue(d);
}

describe('quote editor', () => {
  it('adding two manual lines shows subtotal $1,434.50, GST $71.73, total $1,506.23', async () => {
    const { quote } = await draft();
    renderApp(`/quotes/${quote.id}`);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /Q-000001/ });
    await addManual(user, 'Frameless shower', '1', '1234.50');
    await addManual(user, 'Install, per hour', '2', '$100');
    const totals = screen.getByRole('table', { name: 'Totals' });
    await waitFor(() => {
      expect(within(totals).getByRole('row', { name: /Subtotal/ })).toHaveTextContent('$1,434.50');
    });
    expect(within(totals).getByRole('row', { name: /GST/ })).toHaveTextContent('$71.73');
    expect(within(totals).getByRole('row', { name: /^Total/ })).toHaveTextContent('$1,506.23');
  });

  it('typing a quantity updates the totals before it is saved', async () => {
    const { quote } = await draft();
    renderApp(`/quotes/${quote.id}`);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /Q-000001/ });
    await addManual(user, 'Install, per hour', '1', '100');
    const qty = within(screen.getByRole('table', { name: 'Lines' })).getByLabelText(
      'Qty of Install, per hour',
    );
    await user.clear(qty);
    await user.type(qty, '3');
    // 3 × $100 + 5% GST, computed in the browser while the field still has focus.
    expect(screen.getByRole('row', { name: /^Total/ })).toHaveTextContent('$315.00');
  });

  it('a blur-save and a click right after both land, in order', async () => {
    const { quote } = await draft();
    renderApp(`/quotes/${quote.id}`);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /Q-000001/ });
    await addManual(user, 'Install, per hour', '1', '100');
    const qty = screen.getByLabelText('Qty of Install, per hour');
    await user.clear(qty);
    await user.type(qty, '4');
    await user.click(screen.getByRole('button', { name: 'Add option' })); // blurs the qty first
    expect(await screen.findByRole('tab', { name: 'Option B' })).toBeInTheDocument();
    expect(screen.queryByText('Changed on another device')).not.toBeInTheDocument();
    expect(loadWork().quotes[0]?.revisions[0]?.options[0]?.lines[0]?.qty).toBe(4);
  });

  it('a stale write shows "Changed on another device" with Reload', async () => {
    const { quote } = await draft();
    renderApp(`/quotes/${quote.id}`);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /Q-000001/ });
    const db = loadWork();
    for (const q of db.quotes) q.version += 1; // another device saved meanwhile
    saveWork(db);
    await user.click(screen.getByRole('button', { name: 'Add option' }));
    expect(await screen.findByText('Changed on another device')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => {
      expect(screen.queryByText('Changed on another device')).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Add option' }));
    expect(await screen.findByRole('tab', { name: 'Option B' })).toBeInTheDocument();
  });

  it('after Send the editor is read-only and the dialog offers Copy link, Email and Text', async () => {
    const { quote } = await draft();
    renderApp(`/quotes/${quote.id}`);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /Q-000001/ });
    await addManual(user, 'Install, per hour', '1', '100');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send Q-000001' });
    expect(within(dialog).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    const email = within(dialog).getByRole('link', { name: 'Email' });
    expect(email.getAttribute('href')).toMatch(/^mailto:\?subject=Quote%20Q-000001/);
    expect(decodeURIComponent(email.getAttribute('href') ?? '')).toMatch(/\/p\/[\w-]{43}/);
    expect(within(dialog).getByRole('link', { name: 'Text' }).getAttribute('href')).toMatch(
      /^sms:\?&body=/,
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Add a line' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revise' })).toBeInTheDocument();
    expect(await screen.findByText('Install, per hour')).toBeInTheDocument();
  });

  it('a design line whose design changed shows the stale badge', async () => {
    const { job, quote } = await draft();
    const input = (id: string) =>
      DESIGN_MODULES.shower.templates().find((x) => x.id === id)
        ?.input as unknown as DesignCreate['input'];
    const design = await designApi.create({
      moduleId: 'shower',
      name: 'Smith ensuite',
      input: input('door-panel'),
    });
    const item = await jobsApi.addItem(job.id, {
      description: 'Smith ensuite',
      designId: design.id,
    });
    const optionId = quote.revision.options[0]?.id ?? '';
    await quotesApi.addLine(optionId, {
      version: quote.version,
      line: { kind: 'item', jobItemId: item.id },
    });
    await designApi.update(design.id, {
      version: design.version,
      input: input('door-panel-return-90'),
    });
    renderApp(`/quotes/${quote.id}`);
    expect(await screen.findByText('Design changed since added')).toBeInTheDocument();
    // Cut sizes print rounded down.
    expect(screen.getByText(/24" × 71 1\/2"/)).toBeInTheDocument();
  });
});
