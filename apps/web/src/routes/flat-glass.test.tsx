import type { DesignCreate } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as LiveSolve from '../features/design/useLiveSolve.js';
import { describe, expect, it, vi } from 'vitest';
import { designApi } from '../features/design/api.js';
import { flatApi } from '../features/design/flat-api.js';
import { designWorkerApi } from '../workers/design-api.js';
import { resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';
import { server } from '../test/server.js';

// jsdom has no WebGL.
vi.mock('../features/design/Viewer3D.js', () => ({ Viewer3D: () => null }));
// jsdom has no Worker: solve in-process with the worker's own code.
vi.mock('../features/design/useLiveSolve.js', async (importOriginal) => {
  const real = await importOriginal<typeof LiveSolve>();
  const startWorker = () => ({
    solve: (...args: Parameters<typeof designWorkerApi.solve>) =>
      Promise.resolve(designWorkerApi.solve(...args)),
    terminate: () => undefined,
  });
  return {
    ...real,
    useLiveSolve: (...[m, i, c]: Parameters<typeof real.useLiveSolve>) =>
      real.useLiveSolve(m, i, c, { startWorker }),
  };
});

const flat = (id: string) => {
  const t = DESIGN_MODULES['flat-glass'].templates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t.input as unknown as DesignCreate['input'];
};
const rows = async () => {
  const table = await screen.findByRole('table', { name: 'Cut list' });
  await waitFor(() => {
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
  });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) =>
      within(r)
        .getAllByRole('cell')
        .slice(1, 3)
        .map((c) => c.textContent),
    );
};
const button = (label: string) => screen.getByText(label).closest('button') as HTMLElement;

describe('/designs/flat-glass', () => {
  it('backsplash template: three panels 31 7/8" × 17 3/4" and nothing blocking', async () => {
    resetMockDb(seededOwner());
    renderApp('/designs/flat-glass?template=backsplash-96x18');
    expect(await screen.findByRole('heading', { name: 'Flat-glass designer' })).toBeInTheDocument();
    expect(await rows()).toEqual([
      ['31 7/8"', '17 3/4"'],
      ['31 7/8"', '17 3/4"'],
      ['31 7/8"', '17 3/4"'],
    ]);
    expect(screen.queryByText('Blocking')).not.toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /^Panel p\d$/ })).toHaveLength(3);
  });

  it('typing wall width "100" makes each panel 33 3/16" (cut sizes round down)', async () => {
    resetMockDb(seededOwner());
    renderApp('/designs/flat-glass?template=backsplash-96x18');
    await rows();
    const user = userEvent.setup();
    const width = screen.getByLabelText('Wall width');
    await user.clear(width);
    await user.type(width, '100');
    await waitFor(async () => {
      expect((await rows()).map(([w]) => w)).toEqual(['33 3/16"', '33 3/16"', '33 3/16"']);
    });
  });

  it('pieces: add a piece, save one to the library, add it back from the library', async () => {
    resetMockDb(seededOwner());
    localStorage.removeItem('og-mock-flat-glass');
    renderApp('/designs/flat-glass?template=lite-24x36');
    expect(await rows()).toEqual([['24"', '36"']]);
    const user = userEvent.setup();
    await user.click(button('Add piece'));
    await waitFor(async () => {
      expect(await rows()).toHaveLength(2);
    });
    await user.click(screen.getAllByText('Save to library')[0]?.closest('button') as HTMLElement);
    await waitFor(async () => {
      expect((await flatApi.library()).map((i) => i.name)).toEqual(['l1']);
    });
    await user.click(await screen.findByRole('combobox', { name: 'Add from library' }));
    await user.click(await screen.findByText('l1')); // byText: role queries are slow in jsdom
    await waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    });
  });

  it('opens a stored design at its url; Save sends PUT with its version', async () => {
    resetMockDb(seededOwner());
    localStorage.removeItem('og-mock-designs');
    const d = await designApi.create({
      moduleId: 'flat-glass',
      name: 'Kitchen backsplash',
      input: flat('backsplash-96x18'),
    });
    const puts: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') puts.push(request.clone().json());
    });
    renderApp(`/designs/flat-glass/${d.id}`);
    expect(await screen.findByLabelText('Design name')).toHaveValue('Kitchen backsplash');
    await rows();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Design name'), ' 2');
    await waitFor(() => {
      expect(button('Save')).toBeEnabled();
    });
    await user.click(button('Save'));
    await screen.findByText('Saved');
    expect(await Promise.all(puts)).toMatchObject([{ version: 0, name: 'Kitchen backsplash 2' }]);
    server.events.removeAllListeners();
  });

  it('/designs links flat-glass rows to their designer and offers flat-glass templates', async () => {
    resetMockDb(seededOwner());
    localStorage.removeItem('og-mock-designs');
    const d = await designApi.create({
      moduleId: 'flat-glass',
      name: 'Hall mirror',
      input: flat('arch-top-mirror'),
    });
    const { router } = renderApp('/designs');
    expect(await screen.findByRole('link', { name: 'Hall mirror' })).toHaveAttribute(
      'href',
      `/designs/flat-glass/${d.id}`,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'New design from template' }));
    await user.click(await screen.findByText('Backsplash 96" × 18" (2 outlets)'));
    await user.click(button('New design'));
    await waitFor(() => {
      expect(router.state.location.href).toBe('/designs/flat-glass?template=backsplash-96x18');
    });
  });
});
