import type { Design } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as LiveSolve from '../features/design/useLiveSolve.js';
import { describe, expect, it, vi } from 'vitest';
import { designWorkerApi } from '../workers/design-api.js';
import { resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';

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
        .slice(0, 3)
        .map((c) => c.textContent),
    );
};
const button = (label: string) => screen.getByText(label).closest('button') as HTMLElement;
const open = (template: string) => {
  resetMockDb(seededOwner());
  localStorage.removeItem('og-mock-designs');
  renderApp(`/designs/entrance?template=${template}`);
};

describe('/designs/entrance', () => {
  it('door + 2 sidelites + transom template → cut list 29 3/4" × 107 3/4" ×2, 36" × 83 9/16", 36" × 23 7/8"', async () => {
    open('door-2-sidelites-transom');
    expect(
      await screen.findByRole('heading', { name: 'Entrance & partition designer' }),
    ).toBeInTheDocument();
    expect(await rows()).toEqual([
      ['s1 (fixed)', '29 3/4"', '107 3/4"'],
      ['d1 (door)', '36"', '83 9/16"'],
      ['s2 (fixed)', '29 3/4"', '107 3/4"'],
      ['transom (transom)', '36"', '23 7/8"'],
    ]);
    expect(screen.queryByText('Blocking')).not.toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /^Panel / })).toHaveLength(4);
  });

  it('typing a 44" door width shows DOOR_TOO_WIDE and blocks nothing else', async () => {
    open('door-2-sidelites-transom');
    await rows();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Door d1 width'), '44');
    expect(await screen.findByText('DOOR_TOO_WIDE')).toBeInTheDocument();
    expect(screen.getByText('1 problem to fix before ordering glass')).toBeInTheDocument();
    // The sidelites share what the 44" door leaves.
    expect((await rows()).map(([, w]) => w)).toEqual(['25 3/4"', '44"', '25 3/4"', '44"']);
  });

  it('adds a door to the run and saves the design at its own url', async () => {
    open('single-door');
    await rows();
    const user = userEvent.setup();
    await user.click(button('Add door'));
    expect(await screen.findByLabelText('Door d2 width')).toBeInTheDocument();
    await waitFor(() => {
      expect(button('Save')).toBeEnabled();
    });
    await user.click(button('Save'));
    await waitFor(() => {
      expect(screen.queryByText('Template')).not.toBeInTheDocument();
    });
    const stored = Object.values(
      JSON.parse(localStorage.getItem('og-mock-designs') ?? '{}') as Record<string, Design>,
    );
    expect(stored.map((d) => [d.moduleId, d.result.panels.map((p) => p.id)])).toEqual([
      ['entrance', ['d1', 'd2']],
    ]);
  });
});
