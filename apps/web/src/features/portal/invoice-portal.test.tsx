import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { acceptedJob, integrations, surchargeOn } from '../../test/billing.js';
import { renderApp } from '../../test/render.js';
import { billingApi } from '../billing/api.js';

// Stripe.js mocked at the module boundary with the fake Payment Element the mock api pairs with.
const loadStripe = vi.hoisted(() => vi.fn());
vi.mock('@stripe/stripe-js/pure', async () => {
  const fake = await import('../../mocks/stripe-mock.js');
  loadStripe.mockImplementation(fake.loadStripe);
  return { loadStripe };
});

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** An issued $753.11 deposit; the customer opens its link without a session. */
async function customerPage(setup: (jobId: string) => void = () => undefined) {
  const { job } = await acceptedJob();
  const draft = await billingApi.create(job.id, { kind: 'deposit', percentBp: 5000 });
  const issued = await billingApi.issue(draft.id, draft.version, false);
  setup(job.id);
  resetMockDb(seededOwner({ session: false }));
  return { path: new URL(issued.portalUrl).pathname, invoice: issued.invoice };
}

async function review(card: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Pay by card' }));
  await user.selectOptions(await screen.findByLabelText('Test card'), card);
  await user.click(screen.getByRole('button', { name: 'Review payment' }));
  return user;
}

describe('customer invoice page', () => {
  beforeEach(() => {
    loadStripe.mockClear();
  });

  it('shows only tagged photos and the balance; no Pay card for a credit note', async () => {
    const { path, invoice } = await customerPage((jobId) => {
      const db = loadWork();
      for (const tags of [
        ['before', 'show_customer'],
        ['before'],
        ['after', 'show_customer'],
      ] as const)
        db.diary.push({
          id: crypto.randomUUID(),
          jobId,
          kind: 'photo',
          body: '',
          pinned: false,
          tags: [],
          createdAt: new Date().toISOString(),
          attachments: [
            { id: crypto.randomUUID(), mime: 'image/png', bytes: 68, tags: [...tags], url: PNG },
          ],
        });
      saveWork(db);
    });
    renderApp(path);
    expect(await screen.findByRole('heading', { name: 'Deposit INV-000001' })).toBeInTheDocument();
    expect(screen.getByText('Balance').parentElement).toHaveTextContent('$753.11');
    const photos = within(screen.getByRole('region', { name: 'Before and after' })).getAllByRole(
      'img',
    );
    expect(photos.map((p) => p.getAttribute('alt'))).toEqual(['After photo 1', 'Before photo 2']);
    expect(photos.every((p) => p.getAttribute('loading') === 'lazy')).toBe(true);
    expect(screen.getByRole('button', { name: 'Pay by card' })).toBeInTheDocument();

    resetMockDb(seededOwner());
    const cn = await billingApi.creditNote(invoice.id, { mode: 'full' });
    await billingApi.issue(cn.id, cn.version, false);
    const { url } = await billingApi.link(cn.id);
    resetMockDb(seededOwner({ session: false }));
    cleanup();
    renderApp(new URL(url).pathname);
    expect(
      await screen.findByRole('heading', { name: 'Credit note CN-000001' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay by card' })).not.toBeInTheDocument();
    expect(screen.queryByText('How to pay')).not.toBeInTheDocument();
  });

  it('credit card: the breakdown shows the $18.07 surcharge and the statements before the Pay button (Review Focus 3)', async () => {
    const { path } = await customerPage(surchargeOn);
    renderApp(path);
    const user = await review('ctoken_mockcredit');
    const breakdown = await screen.findByRole('group', { name: 'Payment breakdown' });
    expect(within(breakdown).getByText('Credit card surcharge').parentElement).toHaveTextContent(
      '$18.07',
    );
    expect(within(breakdown).getByText('Total').parentElement).toHaveTextContent('$771.18');
    const statement = within(breakdown).getByText(/not greater than our cost of acceptance/);
    const pay = within(breakdown).getByRole('button', { name: 'Pay $771.18' });
    expect(statement.compareDocumentPosition(pay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(pay);
    expect(
      await screen.findByText('Your payment was received. A receipt is on its way by email.'),
    ).toBeInTheDocument();
    expect(loadWork().payments[0]).toMatchObject({
      amount: { cents: '75311' },
      surcharge: { cents: '1807' },
    });
  });

  it('debit: no surcharge line, Pay $753.11; a declined card shows its message', async () => {
    const { path } = await customerPage(surchargeOn);
    renderApp(path);
    const user = await review('ctoken_mockdebit');
    const breakdown = await screen.findByRole('group', { name: 'Payment breakdown' });
    expect(within(breakdown).queryByText('Credit card surcharge')).not.toBeInTheDocument();
    expect(within(breakdown).getByRole('button', { name: 'Pay $753.11' })).toBeInTheDocument();
    await user.click(
      within(breakdown).getByRole('button', { name: 'Use another card or pay another way' }),
    );
    await user.selectOptions(screen.getByLabelText('Test card'), 'ctoken_mockdeclined');
    await user.click(screen.getByRole('button', { name: 'Review payment' }));
    await user.click(await screen.findByRole('button', { name: 'Pay $771.18' }));
    expect(await screen.findByText('Your card was declined.')).toBeInTheDocument();
    expect(loadWork().payments).toHaveLength(0);
  });

  it('a 409 SURCHARGE_CHANGED re-shows the new total and charges nothing until confirmed again', async () => {
    const { path } = await customerPage(surchargeOn);
    renderApp(path);
    const user = await review('ctoken_mockcredit');
    const pay = await screen.findByRole('button', { name: 'Pay $771.18' });
    const db = loadWork();
    if (db.billing) db.billing.surcharge.enabled = false; // the owner turns it off meanwhile
    saveWork(db);
    await user.click(pay);
    expect(
      await screen.findByText('The surcharge changed. Check the new total.'),
    ).toBeInTheDocument();
    expect(loadWork().payments).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Pay $753.11' }));
    await waitFor(() => {
      expect(loadWork().payments).toHaveLength(1);
    });
    expect(loadWork().payments[0]?.surcharge.cents).toBe('0');
  });

  it('Stripe.js is not loaded until "Pay by card" is clicked', async () => {
    const { path } = await customerPage();
    renderApp(path);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Pay by card' });
    expect(loadStripe).not.toHaveBeenCalled();
    await user.click(button);
    await waitFor(() => {
      expect(loadStripe).toHaveBeenCalledWith('pk_test_mock');
    });
  });

  it('with no Stripe keys the page says card payment is not available and how to pay otherwise', async () => {
    const { path } = await customerPage(() => {
      integrations({ stripe: null });
    });
    renderApp(path);
    expect(
      await screen.findByText('Online card payment isn’t available for this invoice.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/contact Example Glass Co\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay by card' })).not.toBeInTheDocument();
  });
});
