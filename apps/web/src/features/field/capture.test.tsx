import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { designApi } from '../design/api.js';
import { visitsApi } from '../schedule/api.js';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { fieldVisit, send } from '../../test/field.js';
import { renderApp } from '../../test/render.js';
import { server } from '../../test/server.js';
import { tx } from './idb.js';
import { syncNow } from './api.js';
import { items } from './outbox.js';

// jsdom has no canvas or image decoding; shrinking is covered by the e2e.
vi.mock('./photo.js', () => ({ shrinkPhoto: (b: Blob) => Promise.resolve(b) }));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const offline = (method: 'post' | 'put', path: string) => {
  server.use(http[method](`/api${path}`, () => HttpResponse.error()));
};

beforeEach(async () => {
  await syncNow(); // the last test's drain finishes before its queue is wiped
  for (const s of ['outbox', 'snapshots', 'meta']) await tx(s, 'readwrite', (o) => o.clear());
  resetMockDb(seededOwner());
});

async function openVisit() {
  const f = await fieldVisit();
  renderApp(`/field/visits/${f.visit.id}`);
  await screen.findByRole('region', { name: 'Tasks' });
  return f;
}

describe('field capture and sync', () => {
  it('Unsuccessful: Save is disabled until a note is typed; the queued item carries the note (roadmap exit, Review Focus 6)', async () => {
    offline('put', '/field/visit-tasks/:id/outcome');
    await openVisit();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Set outcome: Ensuite shower' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByText('Unsuccessful'));
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(within(dialog).getByLabelText('What happened'), 'No access: customer away');
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(async () => {
      expect((await items())[0]?.body).toEqual({
        json: { outcome: 'unsuccessful', note: 'No access: customer away' },
      });
    });
    expect(await screen.findByText('Waiting to sync')).toBeInTheDocument();
  });

  it('offline: note + clock-out are queued and shown "Waiting to sync"; back online they drain and the bar says All synced', async () => {
    const f = await fieldVisit();
    const logId = crypto.randomUUID();
    await send('POST', `/field/visits/${f.visit.id}/clock-in`, {
      id: logId,
      at: new Date(Date.now() - 60 * 60_000).toISOString(),
    });
    renderApp(`/field/visits/${f.visit.id}`);
    const user = userEvent.setup();
    const out = await screen.findByRole('button', { name: /^Clock out \(/ });
    server.use(http.post('/api/field/*', () => HttpResponse.error()));
    await user.type(screen.getByLabelText('Note'), 'Old caulk removed');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await user.click(out);
    expect(
      await screen.findByRole('button', { name: 'Sync status: 2 waiting' }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText('Waiting to sync')).toHaveLength(2);
    });
    expect(screen.getByText('Old caulk removed')).toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(
      await screen.findByRole('button', { name: 'Sync status: All synced' }),
    ).toBeInTheDocument();
    const logs = (await (
      await fetch(new URL(`/api/jobs/${f.job.id}/time-logs`, location.origin))
    ).json()) as { clockOut: string | null }[];
    expect(logs).toHaveLength(1);
    expect(logs[0]?.clockOut).not.toBeNull();
  });

  it('a measures 409 opens the conflict dialog; Use mine resends with the new version and a new key', async () => {
    const f = await openVisit();
    const office = await designApi.get(f.design.id);
    const widthTop = (office.input as { opening: { widthTop: { valueTicks: number } } }).opening
      .widthTop;
    await designApi.update(office.id, {
      version: office.version,
      input: {
        ...office.input,
        opening: {
          ...(office.input as { opening: object }).opening,
          widthTop: { valueTicks: widthTop.valueTicks + 127, accuracy: 'accurate' },
        },
      },
    });
    const keys: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.url.endsWith('/measures'))
        keys.push(request.headers.get('idempotency-key') ?? '');
    });
    const user = userEvent.setup();
    const input = screen.getByLabelText('opening.widthTop');
    await user.clear(input);
    await user.type(input, '40');
    await user.click(screen.getByRole('button', { name: 'Save measures' }));
    await waitFor(async () => {
      expect((await items())[0]?.status).toBe('conflict');
    });
    await user.click(await screen.findByRole('button', { name: /^Sync status/ }));
    await user.click(await screen.findByRole('button', { name: 'Resolve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Changed in the office' });
    expect(within(dialog).getByText(/Yours: 40"/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Use mine' }));
    await waitFor(async () => {
      expect(await items()).toEqual([]);
    });
    const after = await designApi.get(f.design.id);
    expect(after.version).toBe(office.version + 2);
    expect(
      (after.input as { opening: { widthTop: { valueTicks: number } } }).opening.widthTop
        .valueTicks,
    ).toBe(40 * 8128);
    expect(new Set(keys).size).toBe(2);
    server.events.removeAllListeners();
  });

  it('a dropped ILLEGAL_TRANSITION item shows the "office cancelled this visit" notice once (Review Focus 7)', async () => {
    const f = await openVisit();
    await visitsApi.cancel(f.visit.id, (await visitsApi.get(f.visit.id)).version);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Set outcome: Ensuite shower' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }),
    );
    expect(
      await screen.findByText('The office cancelled this visit. Your notes and photos were kept.'),
    ).toBeInTheDocument();
    await waitFor(async () => {
      expect(await items()).toEqual([]);
    });
    expect(
      screen.getAllByText('The office cancelled this visit. Your notes and photos were kept.'),
    ).toHaveLength(1);
  });

  it('an outcome refused because the visit is already done says so, not "cancelled"', async () => {
    const f = await openVisit();
    const bundle = (await (
      await fetch(new URL(`/api/field/visits/${f.visit.id}`, location.origin))
    ).json()) as {
      tasks: { id: string }[];
    };
    for (const t of bundle.tasks)
      await send('PUT', `/field/visit-tasks/${t.id}/outcome`, { outcome: 'complete' });
    await send('POST', `/field/visits/${f.visit.id}/done`, { at: new Date().toISOString() });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Set outcome: Ensuite shower' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }),
    );
    expect(
      await screen.findByText('This visit is already done. Your notes and photos were kept.'),
    ).toBeInTheDocument();
  });

  it('storage full: the photo is refused before queueing and the message says so', async () => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: () => Promise.resolve({ quota: 30 * 1024 * 1024, usage: 15 * 1024 * 1024 }),
        persist: () => Promise.resolve(false),
      },
    });
    await openVisit();
    const user = userEvent.setup();
    await user.upload(
      screen.getByLabelText('Photo files'),
      new File([PNG], 'site.png', { type: 'image/png' }),
    );
    expect(
      await screen.findByText('Phone storage is full: sync or free some space'),
    ).toBeInTheDocument();
    expect(await items()).toEqual([]);
    Reflect.deleteProperty(navigator, 'storage');
  });

  it('Done is disabled with a pending task; with a name and signature it queues one done item with signedBy and signaturePng', async () => {
    HTMLCanvasElement.prototype.setPointerCapture = () => undefined;
    HTMLCanvasElement.prototype.getContext = () => null;
    HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) {
      cb(new Blob([PNG], { type: 'image/png' }));
    };
    offline('post', '/field/visits/:id/done');
    await openVisit();
    const user = userEvent.setup();
    const done = screen.getByRole('button', { name: 'Mark visit done' });
    expect(done).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Set outcome: Ensuite shower' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }),
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mark visit done' })).toBeEnabled();
    });
    await user.type(screen.getByLabelText(/Customer name/), 'Jo Smith');
    fireEvent.pointerDown(screen.getByLabelText('Signature pad: sign with a finger'));
    await user.click(screen.getByRole('button', { name: 'Mark visit done' }));
    await waitFor(async () => {
      const queued = (await items()).filter((i) => i.path.endsWith('/done'));
      expect(queued).toHaveLength(1);
      expect(queued[0]?.body).toMatchObject({
        json: { signedBy: 'Jo Smith', signaturePng: btoa(String.fromCharCode(...Array.from(PNG))) },
      });
    });
  });
});
