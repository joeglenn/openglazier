import type { Design } from '@openglazier/contracts';
import { SHOWER_DEFAULT_RULES } from '@openglazier/core/design-modules';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';
import { server } from '../test/server.js';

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
    expect(screen.getByRole('button', { name: 'Download DXF' })).toBeDisabled();
    // jsdom has no Worker.
    expect(await screen.findByText(/The solver could not start/)).toBeInTheDocument();
  });

  it('the Designs section opens the shower designer', async () => {
    resetMockDb(seededOwner());
    const { router } = renderApp('/designs');
    expect(await screen.findByRole('heading', { name: 'Shower designer' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/designs/shower');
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

  describe('Save', () => {
    const stored = () =>
      Object.values(
        JSON.parse(localStorage.getItem('og-mock-designs') ?? '{}') as Record<string, Design>,
      );
    // getByRole is slow on this large page; buttons are found by their label text.
    const button = (label: string) => screen.getByText(label).closest('button') as HTMLElement;
    const findButton = async (label: string) =>
      (await screen.findByText(label)).closest('button') as HTMLElement;
    /** Save waits for the live solve after an edit (here: the worker failing to start). */
    const save = async (user: ReturnType<typeof userEvent.setup>) => {
      await waitFor(() => {
        expect(button('Save')).toBeEnabled();
      });
      await user.click(button('Save'));
    };
    const ready = async () => {
      resetMockDb(seededOwner());
      localStorage.removeItem('og-mock-designs');
      renderApp('/designs/shower?template=door-panel');
      await screen.findByText(/The solver could not start/); // jsdom: no worker, so no client hash
      return userEvent.setup();
    };

    it('creates the design, then saves new versions of it', async () => {
      const user = await ready();
      await save(user);
      expect(await findButton('Saved')).toBeDisabled();
      expect(button('Download DXF')).toBeEnabled();
      expect(stored().map((d) => [d.moduleId, d.version])).toEqual([['shower', 0]]);

      await user.type(screen.getByLabelText('Door width'), '30');
      expect(button('Download DXF')).toBeDisabled();
      await save(user);
      await findButton('Saved');
      const [d] = stored();
      expect([d?.version, d?.result.panels.map((p) => p.id)]).toEqual([1, ['d1', 'p1']]);
      expect(JSON.stringify(d?.input)).toContain(String(30 * 8128));
    });

    it('a 409 says it changed elsewhere; Reload brings the stored copy back', async () => {
      const user = await ready();
      await save(user);
      await findButton('Saved');
      const [d] = stored();
      if (!d) throw new Error('not stored');
      // Another device saves version 1.
      localStorage.setItem('og-mock-designs', JSON.stringify({ [d.id]: { ...d, version: 1 } }));
      await user.type(screen.getByLabelText('Door width'), '30');
      await save(user);
      expect(await screen.findByText('Changed elsewhere — reload')).toBeInTheDocument();
      await user.click(button('Reload'));
      await waitFor(() => {
        expect(screen.queryByText('Changed elsewhere — reload')).not.toBeInTheDocument();
      });
      expect(screen.getByLabelText('Door width')).toHaveValue('');
      expect(button('Saved')).toBeDisabled();
    });

    it('clientHashMatches=false shows a developer warning and the server result', async () => {
      const user = await ready();
      server.use(
        http.post('/api/designs', async ({ request }) => {
          const { input } = (await request.json()) as { input: object };
          return HttpResponse.json(
            {
              id: '00000000-0000-4000-8000-000000000001',
              version: 0,
              moduleId: 'shower',
              moduleVersion: 1,
              rules: SHOWER_DEFAULT_RULES,
              input,
              result: {
                panels: [],
                hardware: [],
                labour: [],
                diagnostics: [],
                scene: { panels: [] },
                plan: { segments: [] },
              },
              resultHash: 'abcdefabcdefabcd',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              clientHashMatches: false,
            },
            { status: 201 },
          );
        }),
      );
      await save(user);
      expect(await screen.findByText(/Developer warning/)).toBeInTheDocument();
      expect(screen.getByTestId('result-hash')).toHaveTextContent('abcdefabcdefabcd');
    });
  });
});
