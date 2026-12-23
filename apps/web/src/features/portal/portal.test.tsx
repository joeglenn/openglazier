import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { jobsApi } from '../jobs/api.js';
import { quotesApi } from '../quotes/api.js';
import { portalApi } from './api.js';

/** A sent SYNTHETIC quote; the customer opens its link without a session. */
async function sentQuote() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Smith & Sons <Ltd>', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: "O'Brien 🪟 ensuite" });
  const q = await jobsApi.newQuote(job.id);
  const withLine = await quotesApi.addLine(q.revision.options[0]?.id ?? '', {
    version: q.version,
    line: {
      kind: 'manual',
      description: '<b>Frameless</b> shower',
      qty: 1,
      unitPrice: { cents: '123450' },
    },
  });
  const { portalUrl } = await quotesApi.send(q.id, withLine.version);
  resetMockDb(seededOwner({ session: false }));
  return new URL(portalUrl).pathname;
}

describe('customer portal', () => {
  it('accept: needs a name, then shows "Accepted by Jo Smith"', async () => {
    const path = await sentQuote();
    renderApp(path);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Accept quote' }));
    expect(await screen.findByText('Type your full name')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Your full name/), 'Jo Smith');
    await user.click(screen.getByRole('button', { name: 'Accept quote' }));
    expect(await screen.findByText(/Accepted by Jo Smith on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument();
    expect(loadWork().quotes[0]?.status).toBe('ACCEPTED');
  });

  it('a second accept (another tab got there first) says "already accepted"', async () => {
    const path = await sentQuote();
    renderApp(path);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Accept quote' });
    const token = path.slice('/p/'.length);
    const optionId = (await portalApi.get(token)).quote.options[0]?.id ?? '';
    await portalApi.accept(token, { optionId, name: 'Jo Smith' });
    await user.type(screen.getByLabelText(/^Your full name/), 'Someone Else');
    await user.click(button);
    expect(await screen.findByText(/already accepted by Jo Smith/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument();
  });

  it('renders "Smith & Sons <Ltd>" as text (Review Focus 4)', async () => {
    renderApp(await sentQuote());
    expect(await screen.findByText('Smith & Sons <Ltd>')).toBeInTheDocument();
    expect(screen.getByText("O'Brien 🪟 ensuite")).toBeInTheDocument();
    expect(screen.getByText('<b>Frameless</b> shower')).toBeInTheDocument();
    expect(document.querySelector('b')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  });

  it('an expired quote shows no accept button', async () => {
    const path = await sentQuote();
    const db = loadWork();
    for (const q of db.quotes) q.expiresAt = '2020-01-01T00:00:00.000Z';
    saveWork(db);
    renderApp(path);
    expect(await screen.findByText(/This quote has expired/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quote' })).not.toBeInTheDocument();
  });

  it('an unknown token shows the expired-link message', async () => {
    resetMockDb(seededOwner({ session: false }));
    renderApp(`/p/${'x'.repeat(43)}`);
    expect(
      await screen.findByText(/This link has expired or is no longer valid/),
    ).toBeInTheDocument();
  });

  it('a question becomes a pinned diary note', async () => {
    const path = await sentQuote();
    renderApp(path);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ask a question' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Your question/), 'Can it be bronze?');
    await user.click(within(dialog).getByRole('button', { name: 'Send question' }));
    await waitFor(() => {
      expect(loadWork().diary.find((e) => e.tags.includes('customer-question'))).toMatchObject({
        pinned: true,
      });
    });
  });
});
