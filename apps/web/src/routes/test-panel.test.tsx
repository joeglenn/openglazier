import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';

describe('/designs/_test-panel', () => {
  it('is behind the sign-in guard', async () => {
    resetMockDb(seededOwner({ session: false }));
    const { router } = renderApp('/designs/_test-panel');
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('loads the page lazily and shows a solver that cannot start as a retryable error', async () => {
    resetMockDb(seededOwner());
    renderApp('/designs/_test-panel');
    expect(await screen.findByRole('heading', { name: 'Test panel' })).toBeInTheDocument();
    // jsdom has no Worker.
    expect(await screen.findByText(/The solver could not start/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
