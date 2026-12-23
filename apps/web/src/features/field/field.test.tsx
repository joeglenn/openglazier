import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { clock } from './ui.js';
import { crewApi } from '../schedule/api.js';
import { loadDb, resetMockDb, seededOwner } from '../../mocks/db.js';
import { fieldVisit, send } from '../../test/field.js';
import { renderApp } from '../../test/render.js';
import { server } from '../../test/server.js';

const tz = () => loadDb().company.timezone;

describe('field app (read)', () => {
  it('today lists the day’s visits in the company timezone with directions links and a Done badge', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    const task = (await (
      await fetch(new URL(`/api/field/visits/${visit.id}`, location.origin))
    ).json()) as {
      tasks: { id: string }[];
    };
    await send('PUT', `/field/visit-tasks/${task.tasks[0]?.id ?? ''}/outcome`, {
      outcome: 'complete',
    });
    await send('POST', `/field/visits/${visit.id}/done`, { at: new Date().toISOString() });
    renderApp('/field');
    const link = await screen.findByRole('link', {
      name: `${clock(visit.startsAt, tz())}–${clock(visit.endsAt, tz())} · Jo Smith`,
    });
    const card = link.closest<HTMLElement>('.mantine-Card-root');
    if (!card) throw new Error('a visit card');
    expect(within(card).getByText('Done ✓')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Directions' })).toHaveAttribute(
      'href',
      visit.directionsUrl ?? 'no directions',
    );
    expect(await within(card).findByText('Ready offline')).toBeInTheDocument();
  });

  it('the visit page shows glass rows with formatCut sizes, picking rows, and drawings as <img> data URLs (no inline <svg>) (Review Focus 9)', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    renderApp(`/field/visits/${visit.id}`);
    const glass = await screen.findByRole('region', { name: 'Glass' });
    expect(
      within(glass).getAllByText(/^\d+( \d+\/\d+)?" × \d+( \d+\/\d+)?"$/).length,
    ).toBeGreaterThan(0);
    const picking = screen.getByRole('region', { name: 'Picking' });
    expect(within(picking).getAllByRole('checkbox').length).toBeGreaterThan(0);
    const plan = screen.getByRole('img', { name: 'Plan of Ensuite shower' });
    expect(plan.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/);
    expect(screen.getByRole('region', { name: 'Drawings' }).querySelector('svg')).toBeNull();
    expect(screen.getByText('Access: Side door, dog in yard')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call/ })).toHaveAttribute('href', 'tel:+14035550123');
  });

  it('a customer named "<script>x</script>" renders as text', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit([], '<script>x</script>');
    renderApp(`/field/visits/${visit.id}`);
    expect(await screen.findByRole('heading', { name: '<script>x</script>' })).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
  });

  it('offline: the visit page renders the saved snapshot and says "Offline copy"', async () => {
    resetMockDb(seededOwner());
    const { visit } = await fieldVisit();
    renderApp(`/field/visits/${visit.id}`);
    await screen.findByRole('region', { name: 'Glass' });
    cleanup();
    // No signal: every request fails, the root's setup check too (a fresh app open offline).
    server.use(http.get('/api/*', () => HttpResponse.error()));
    renderApp(`/field/visits/${visit.id}`);
    expect(await screen.findByText(/^Offline copy from /)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Glass' })).toBeInTheDocument();
  });

  it('pair page: posts the fragment token, clears the hash, shows the crew name', async () => {
    resetMockDb(seededOwner());
    const sam = await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    const link = (await (await send('POST', `/crew-members/${sam.id}/devices`, {})).json()) as {
      url: string;
    };
    const token = link.url.split('#')[1] ?? '';
    resetMockDb({ ...seededOwner(), session: false });
    history.replaceState(null, '', `/pair#${token}`);
    renderApp('/pair');
    expect(await screen.findByText('Paired as Sam')).toBeInTheDocument();
    expect(location.hash).toBe('');
  });

  it('unpaired and signed out: shows the pairing hint, not the login redirect loop', async () => {
    resetMockDb({ ...seededOwner(), session: false });
    const { router } = renderApp('/field');
    expect(
      await screen.findByText('Owner: sign in. Crew: ask for a pairing link.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?next=/field',
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/field');
    });
  });
});
