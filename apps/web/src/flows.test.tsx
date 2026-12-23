import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { loadDb, resetMockDb, seededOwner } from './mocks/db.js';
import { renderApp } from './test/render.js';

describe('signed-in flows', () => {
  it('logs out to /login', async () => {
    resetMockDb(seededOwner());
    const { router } = renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: /log out/i }));
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(loadDb().session).toBe(false);
  });

  it('saves the units toggle', async () => {
    resetMockDb(seededOwner());
    renderApp('/settings?tab=units');
    await userEvent.click(await screen.findByRole('radio', { name: /metric/i }));
    await waitFor(() => {
      expect(loadDb().company.units).toBe('metric');
    });
    expect(screen.getByRole('radio', { name: /metric/i })).toBeChecked();
  });
});
