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

const table = async (name: string) => {
  const t = await screen.findByRole('table', { name });
  await waitFor(() => {
    expect(within(t).getAllByRole('row').length).toBeGreaterThan(1);
  });
  return within(t)
    .getAllByRole('row')
    .slice(1)
    .map((r) =>
      within(r)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    );
};
const button = (label: string) => screen.getByText(label).closest('button') as HTMLElement;
const open = (template: string) => {
  resetMockDb(seededOwner());
  localStorage.removeItem('og-mock-designs');
  renderApp(`/designs/railing?template=${template}`);
};

describe('/designs/railing', () => {
  it('the deck template shows cut-list caps R1 119 3/4" 0° / 45°, R2 96" 45° / 45°, R3 119 3/4" 45° / 0°', async () => {
    open('deck-2-corners');
    expect(
      await screen.findByRole('heading', { name: 'Railing & pool fence designer' }),
    ).toBeInTheDocument();
    const caps = (await table('Hardware'))
      .filter(([sku]) => sku === 'GENERIC-CAP-SQUARE')
      .map(([, , , length, cut]) => [length, cut]);
    expect(caps).toEqual([
      ['119 3/4"', 'R1: 0° / 45°'],
      ['96"', 'R2: 45° / 45°'],
      ['119 3/4"', 'R3: 45° / 0°'],
    ]);
    expect((await table('Cut list')).map(([id]) => id)).toEqual([
      'R1-1 (fixed)',
      'R1-2 (fixed)',
      'R2-1 (fixed)',
      'R2-2 (fixed)',
      'R3-1 (fixed)',
      'R3-2 (fixed)',
    ]);
    expect(screen.getAllByRole('img', { name: /^Run R\d elevation$/ })).toHaveLength(3);
    expect(screen.queryByText('Blocking')).not.toBeInTheDocument();
  });

  it('typing a 42" height shows GUARD_TOO_LOW with "NBC 2020 9.8.8.3" and blocks nothing', async () => {
    open('deck-2-corners');
    await table('Cut list');
    const user = userEvent.setup();
    const height = screen.getByLabelText('Guard height');
    await user.clear(height);
    await user.type(height, '42');
    const [warning] = await screen.findAllByText('GUARD_TOO_LOW');
    const alert = warning?.closest('[role="alert"]') as HTMLElement;
    expect(alert).toHaveTextContent('NBC 2020 9.8.8.3(1)');
    expect(alert).toHaveTextContent('authority having jurisdiction');
    expect(screen.queryByText('Blocking')).not.toBeInTheDocument();
  });

  it('a stair steeper than 45° is a field error on its rise', async () => {
    open('stair-landing');
    await table('Cut list');
    expect(screen.getByText('32.5°', { exact: false })).toBeInTheDocument();
    const user = userEvent.setup();
    const rise = screen.getByLabelText('R2 stair rise');
    await user.clear(rise);
    await user.type(rise, '12');
    expect(
      await screen.findByText('a stair rake is at most 45° (rise no more than going)'),
    ).toBeInTheDocument();
  });

  it('adds a gate after R1 and saves the design at its own url', async () => {
    open('deck-2-corners');
    await table('Cut list');
    const user = userEvent.setup();
    await user.click(button('Add gate'));
    expect(await screen.findByLabelText('Gate G1 opening')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Move G1 earlier' }));
    await user.click(screen.getByRole('button', { name: 'Move G1 earlier' }));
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
    expect(
      stored.map((d) => [
        d.moduleId,
        (d.input as { runs: { id: string }[] }).runs.map((r) => r.id),
        d.result.panels.some((p) => p.id === 'G1'),
      ]),
    ).toEqual([['railing', ['R1', 'G1', 'R2', 'R3'], true]]);
  });
});
