import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { resetMockDb, seededOwner } from './mocks/db.js';
import { renderApp } from './test/render.js';
import { server } from './test/server.js';

describe('boot guard', () => {
  it('sends an unconfigured instance to /setup', async () => {
    const { router } = renderApp('/');
    expect(await screen.findByRole('heading', { name: /setup token/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/setup');
  });

  it('sends a signed-out owner to /login', async () => {
    resetMockDb(seededOwner({ session: false }));
    const { router } = renderApp('/settings');
    expect(await screen.findByRole('heading', { name: /sign in/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('shows the dashboard to a signed-in owner', async () => {
    resetMockDb(seededOwner());
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /dashboard/i })).toBeInTheDocument();
  });

  it('keeps /setup closed once configured', async () => {
    resetMockDb(seededOwner());
    const { router } = renderApp('/setup');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
  });
});

describe('shell', () => {
  it('shows one shared placeholder for sections not built yet', async () => {
    resetMockDb(seededOwner());
    renderApp('/schedule');
    expect(
      await screen.findByRole('heading', { name: /schedule is coming in phase 7/i }),
    ).toBeInTheDocument();
  });

  it('answers unknown sections with not found', async () => {
    resetMockDb(seededOwner());
    renderApp('/nope');
    expect(await screen.findByText(/page not found/i)).toBeInTheDocument();
  });

  it('sends SETUP_REQUIRED from any request to /setup', async () => {
    resetMockDb(seededOwner());
    const { router } = renderApp('/');
    await screen.findByRole('heading', { name: /dashboard/i });
    resetMockDb(); // the instance was reset behind the open tab
    await router.navigate({ to: '/settings', search: { tab: 'company' } });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/setup');
    });
  });

  it('shows the route error boundary when a page fails', async () => {
    resetMockDb(seededOwner());
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // the router logs the failure
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    server.use(http.get('*/api/auth/me', () => new HttpResponse('boom', { status: 400 })));
    renderApp('/');
    expect(await screen.findByRole('alert')).toHaveTextContent(/server answered 400/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
