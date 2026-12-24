import { AccountantExportSchema } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';
import { server } from '../../test/server.js';

describe('accountant export page (MSW, SYNTHETIC ledger)', () => {
  it('shows the period, the green tie, the suggested lines and the six links', async () => {
    resetMockDb(seededOwner());
    renderApp('/accountant-export');
    expect(await screen.findByLabelText('From')).toHaveValue('2027-01-01');
    expect(screen.getByLabelText('To')).toHaveValue('2027-03-31');
    expect(screen.getByText('Ties to the ledger')).toBeInTheDocument();
    expect(screen.queryByText(/DOES NOT TIE/)).not.toBeInTheDocument();
    const lines = screen.getByRole('table', { name: 'Suggested return lines' });
    expect(within(lines).getByText(/^Suggested line 101/).nextSibling).toHaveTextContent('$628.12');
    expect(screen.getByText(/have your accountant confirm every line/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Invoices CSV' })).toHaveAttribute(
      'href',
      '/api/accountant-export/invoices.csv?from=2027-01-01&to=2027-03-31',
    );
    expect(screen.getByRole('link', { name: 'PDF' })).toHaveAttribute(
      'href',
      '/api/accountant-export.pdf?from=2027-01-01&to=2027-03-31',
    );
    expect(within(screen.getByLabelText('Downloads')).getAllByRole('link')).toHaveLength(6);
  });

  it('To before From: Show puts the server’s message under To', async () => {
    resetMockDb(seededOwner());
    renderApp('/accountant-export');
    const user = userEvent.setup();
    const to = await screen.findByLabelText('To');
    await user.clear(to);
    await user.type(to, '2026-12-01');
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('On or after the start date')).toBeInTheDocument();
  });

  it('another period refetches and still ties', async () => {
    resetMockDb(seededOwner());
    renderApp('/accountant-export');
    const user = userEvent.setup();
    const from = await screen.findByLabelText('From');
    const to = screen.getByLabelText('To');
    await user.clear(from);
    await user.type(from, '2026-12-01');
    await user.clear(to);
    await user.type(to, '2026-12-31');
    await user.click(screen.getByRole('button', { name: 'Show' }));
    await waitFor(() => {
      expect(screen.getByText(/^Invoices: /)).toHaveTextContent('Invoices: INV-000001');
    });
    expect(screen.getByText('Ties to the ledger')).toBeInTheDocument();
  });

  it('a failed tie is shown prominently, never hidden', async () => {
    resetMockDb(seededOwner());
    const good = await apiFetch('/accountant-export', { schema: AccountantExportSchema });
    server.use(
      http.get('/api/accountant-export', () =>
        HttpResponse.json({ ...good, ties: { ...good.ties, aging: false } }),
      ),
    );
    renderApp('/accountant-export');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'DOES NOT TIE: do not file from this export',
    );
    expect(screen.getByText(/Aging buckets = closing receivables/)).toHaveTextContent('✗');
    expect(screen.queryByText('Ties to the ledger')).not.toBeInTheDocument();
  });

  it('the Invoices page links to it', async () => {
    resetMockDb(seededOwner());
    renderApp('/invoices');
    expect(await screen.findByRole('link', { name: 'Accountant export' })).toHaveAttribute(
      'href',
      '/accountant-export',
    );
  });
});
