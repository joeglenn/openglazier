import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';

const table = (name: string) => screen.findByRole('table', { name });
const row = async (tableName: string, text: string) =>
  within(await table(tableName)).getByRole('row', { name: new RegExp(text) });

describe('/reports (SYNTHETIC fixture via the mock)', () => {
  it('jobs: SYN-J1 at 25.94% actual margin and $4,300.00 invoiced in total', async () => {
    resetMockDb(seededOwner());
    renderApp('/reports?from=2025-01-01&to=2025-03-31');
    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(within(await row('Jobs', 'SYN-J1')).getByText('25.94%')).toBeInTheDocument();
    expect(within(await row('Totals', 'Total')).getByText('$4,300.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'SYN-J1' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/jobs\/[0-9a-f-]{36}$/),
    );
  });

  it('quotes: the forecast totals $2,220.00', async () => {
    resetMockDb(seededOwner());
    renderApp('/reports?from=2025-01-01&to=2025-03-31');
    await userEvent.click(await screen.findByRole('tab', { name: 'Quotes' }));
    expect(within(await row('Forecast', 'Total')).getByText('$2,220.00')).toBeInTheDocument();
  });

  it('cash flow as of 2025-03-31: $200.00 overdue and $1,575.00 in the week of 2025-04-07', async () => {
    resetMockDb(seededOwner());
    renderApp('/reports?tab=cash-flow&asOf=2025-03-31');
    expect(within(await row('Cash flow', 'Overdue')).getByText('$200.00')).toBeInTheDocument();
    expect(
      within(await row('Cash flow', 'Week of 2025-04-07')).getAllByText('$1,575.00'),
    ).toHaveLength(2); // accepted and the week's total
  });

  it('a reversed period shows the api message under To', async () => {
    resetMockDb(seededOwner());
    renderApp('/reports?from=2025-03-31&to=2025-01-01');
    expect(await screen.findByText('The end is before the start')).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toHaveAttribute('aria-invalid', 'true');
  });
});
