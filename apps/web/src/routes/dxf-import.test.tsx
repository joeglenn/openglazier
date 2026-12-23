import { File as NodeFile } from 'node:buffer';
import { DXF_MAX_BYTES } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ARCH from '../../../../fixtures/dxf/lwpoly-arch-in.dxf?raw';
import OPEN_CORNER from '../../../../fixtures/dxf/open-corner-in.dxf?raw';
import R12_MM from '../../../../fixtures/dxf/polyline-r12-mm.dxf?raw';
import VERTICAL from '../../../../fixtures/dxf/vertical-plane-in.dxf?raw';
import { resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';

// jsdom cannot send its own Blobs in a fetch body; Node's File and FormData can.
beforeEach(async () => {
  const form = await new Response(new URLSearchParams('a=1')).formData();
  vi.stubGlobal('FormData', form.constructor);
  resetMockDb(seededOwner());
  localStorage.removeItem('og-mock-flat-glass');
  localStorage.removeItem('og-mock-designs');
});
vi.mock('../features/design/Viewer3D.js', () => ({ Viewer3D: () => null }));

async function upload(name: string, text: string) {
  const { router } = renderApp('/designs/import-dxf');
  await screen.findByRole('heading', { name: 'Import a DXF' });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('no file input');
  const user = userEvent.setup();
  await user.upload(input, new NodeFile([text], name) as unknown as File);
  return { user, router };
}
const create = () => screen.getByText('Create design').closest('button') as HTMLElement;
/** Width, height and shape of each cut-list row, once the preview has some. */
const cutList = async () => {
  const table = await screen.findByRole('table', { name: 'Cut list' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) =>
      within(r)
        .getAllByRole('cell')
        .slice(1)
        .map((c) => c.textContent),
    );
};
async function role(user: ReturnType<typeof userEvent.setup>, layer: string, label: string) {
  const box = screen.getByRole('combobox', { name: `Role of ${layer}` });
  await user.click(box);
  const list = document.getElementById(box.getAttribute('aria-controls') ?? '');
  if (!list) throw new Error(`no options for ${layer}`);
  await user.click(within(list).getByText(label));
}

describe('/designs/import-dxf', () => {
  it('lwpoly-arch-in.dxf with holes and cut-out layers → 1 panel 36" × 66", Create enabled; CUTOUTS ignored drops the cut-out', async () => {
    const { user } = await upload('lwpoly-arch-in.dxf', ARCH);
    expect(await screen.findByRole('table', { name: 'Layers' })).toHaveTextContent('LWPOLYLINE');
    await role(user, 'HOLES', 'Drilled holes');
    await role(user, 'CUTOUTS', 'Cut-outs');
    await waitFor(async () => {
      expect(await cutList()).toEqual([['36"', '66"', 'shaped, 1 cut-out']]);
    });
    expect(create()).toBeEnabled();
    await role(user, 'CUTOUTS', 'Ignore');
    await waitFor(async () => {
      expect(await cutList()).toEqual([['36"', '66"', 'shaped']]);
    });
  });

  it('polyline-r12-mm.dxf: units unknown blocks Create; picking mm → 23 9/16" × 15 11/16"', async () => {
    const { user } = await upload('polyline-r12-mm.dxf', R12_MM);
    expect(await screen.findByText('Choose the units')).toBeInTheDocument();
    expect(create()).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: 'Units' }));
    await user.click(await screen.findByText('Millimetres'));
    await waitFor(async () => {
      expect((await cutList()).map(([w, h]) => [w, h])).toEqual([['23 9/16"', '15 11/16"']]);
    });
    expect(screen.queryByText('Choose the units')).not.toBeInTheDocument();
    expect(create()).toBeEnabled();
  });

  it('a file over 10 MB is refused before upload and drops the last preview', async () => {
    const { user } = await upload('lwpoly-arch-in.dxf', ARCH);
    await waitFor(() => {
      expect(create()).toBeEnabled();
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('no file input');
    const big = new NodeFile([new Uint8Array(DXF_MAX_BYTES + 1)], 'big.dxf');
    await user.upload(input, big as unknown as File);
    expect(await screen.findByText('The file is larger than 10 MB.')).toBeInTheDocument();
    expect(create()).toBeDisabled();
    expect(screen.queryByRole('table', { name: 'Layers' })).not.toBeInTheDocument();
  });

  it('a DWG is refused with what to do instead', async () => {
    await upload('pane.dxf', 'AC1032\0\0binary'); // a DWG renamed
    expect(
      await screen.findByText(/Export a DXF from your measuring software/),
    ).toBeInTheDocument();
    expect(create()).toBeDisabled();
  });

  it('a wall exported upright says which FlexiCAD options flatten it', async () => {
    await upload('vertical-plane-in.dxf', VERTICAL);
    expect(await screen.findByText('The drawing is not flat')).toBeInTheDocument();
    expect(
      screen.getByText(/"Turn all elements to horizontal" and "Project elements to Z=0"/),
    ).toBeInTheDocument();
    expect(create()).toBeDisabled();
  });

  it('an open corner is extended and marked; save as profile; Create opens the designer', async () => {
    const { user, router } = await upload('open-corner-in.dxf', OPEN_CORNER);
    expect(await screen.findByText('A corner was joined')).toBeInTheDocument();
    const drawing = screen.getByRole('img', { name: 'Drawing' });
    expect(decodeURIComponent(drawing.getAttribute('src') ?? '')).toContain(
      '<circle class="warning"',
    );

    await user.type(screen.getByLabelText('Profile name'), 'Site laser');
    await user.click(screen.getByText('Save as profile').closest('button') as HTMLElement);
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Profile' })).toHaveValue('Site laser');
    });

    await waitFor(() => {
      expect(create()).toBeEnabled();
    });
    await user.click(create());
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/designs\/flat-glass\/[0-9a-f-]{36}$/);
    });
    expect(await screen.findByLabelText('Design name')).toHaveValue('open-corner-in');
  });
});
