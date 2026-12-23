import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from './api.js';

describe('customers, leads and the enquiry form', () => {
  it('creating a customer with a bad phone shows the error on the phone field', async () => {
    resetMockDb(seededOwner());
    renderApp('/customers');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New customer' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Smith & Sons <Ltd>');
    await user.type(within(dialog).getByLabelText(/^Phone/), '403-555-0100');
    await user.click(within(dialog).getByRole('button', { name: 'Save customer' }));
    expect(await within(dialog).findByText(/International format/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Phone/)).toHaveAttribute('aria-invalid', 'true');
    expect(loadWork().customers).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText(/^Phone/));
    await user.type(within(dialog).getByLabelText(/^Phone/), '+14035550100');
    await user.click(within(dialog).getByRole('button', { name: 'Save customer' }));
    expect(await screen.findByRole('link', { name: 'Smith & Sons <Ltd>' })).toBeInTheDocument();
    expect(loadWork().customers[0]?.phone).toBe('+14035550100');
  });

  it('converting a lead opens the new job page', async () => {
    resetMockDb(seededOwner());
    await crmApi.createLead({ source: 'phone', name: 'Jo Smith', jobType: 'Shower' });
    const { router } = renderApp('/leads');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Convert' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Convert to a job' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/jobs\/[0-9a-f-]{36}$/);
    });
    expect(await screen.findByRole('heading', { name: /J-000001/ })).toBeInTheDocument();
    expect(loadWork().customers[0]?.name).toBe('Jo Smith');
  });

  it('the enquiry form refuses a 6th photo before sending and thanks the customer after', async () => {
    resetMockDb(seededOwner({ session: false }));
    renderApp('/enquire');
    const user = userEvent.setup();
    const photos = Array.from(
      { length: 6 },
      (_, i) => new File([new Uint8Array([0xff, 0xd8, 0xff])], `p${i}.jpg`, { type: 'image/jpeg' }),
    );
    await screen.findByRole('button', { name: /^Photos/ });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('no file input');
    await user.upload(input, photos);
    // Refused on selection, so none of the six is sent; jsdom cannot send file bodies anyway.
    expect(await screen.findByText('At most 5 photos')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Your name/), 'Jo Smith');
    await user.type(screen.getByLabelText(/^Email/), 'jo@example.com');
    await user.click(screen.getByRole('button', { name: 'Send enquiry' }));
    expect(await screen.findByRole('heading', { name: /Thank you/ })).toBeInTheDocument();
    expect(loadWork().leads[0]).toMatchObject({ name: 'Jo Smith', source: 'web_form' });
  });
});
