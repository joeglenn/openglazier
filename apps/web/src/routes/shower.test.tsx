import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';

describe('/designs/shower', () => {
  it('is behind the sign-in guard', async () => {
    resetMockDb(seededOwner({ session: false }));
    const { router } = renderApp('/designs/shower');
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('loads lazily with the template from the url, its measures and a disabled Save', async () => {
    resetMockDb(seededOwner());
    renderApp('/designs/shower?template=door-panel-return-90');
    expect(await screen.findByRole('heading', { name: 'Shower designer' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('90° corner: door + panel + return')).toBeInTheDocument();
    expect(screen.getByLabelText('Return r1 depth')).toHaveValue('36"');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('Coming with the design API')).toBeInTheDocument();
    // jsdom has no Worker.
    expect(await screen.findByText(/The solver could not start/)).toBeInTheDocument();
  });

  it('shows metric measures on a metric install', async () => {
    resetMockDb(
      seededOwner({
        company: {
          name: 'Example Glass Co',
          units: 'metric',
          currency: 'CAD',
          timezone: 'America/Edmonton',
        },
      }),
    );
    renderApp('/designs/shower?template=door-panel');
    const width = await screen.findByLabelText('Width at top');
    await waitFor(() => {
      expect(width).toHaveValue('1524 mm');
    });
  });
});
