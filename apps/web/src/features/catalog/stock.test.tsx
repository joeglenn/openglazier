import { HardwareItemSchema, SupplierSchema, type HardwareItem } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { MOCK_CATALOG_KEY } from '../../mocks/catalog-db.js';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';
import { server } from '../../test/server.js';
import { crmApi } from '../crm/api.js';
import { jobsApi } from '../jobs/api.js';
import { procurementApi } from '../procurement/api.js';

/** SYNTHETIC hinge: on hand 1, reorder at 2. */
const hinge = () =>
  apiFetch('/catalog/hardware', {
    method: 'POST',
    body: { sku: 'SYN-HINGE', name: 'SYNTHETIC hinge', onHand: 1, reorderPoint: 2 },
    schema: HardwareItemSchema,
  });
const onHand = async () =>
  (await apiFetch('/catalog/hardware', { schema: HardwareItemSchema.array() }))[0]?.onHand;
/** Bodies and Idempotency-Keys of the stock uses the page sends. */
function recordUses() {
  const sent: { key: string | null; qty: number }[] = [];
  server.events.on('request:start', ({ request }) => {
    if (!request.url.endsWith('/stock-uses')) return;
    void request
      .clone()
      .json()
      .then((b: { qty: number }) =>
        sent.push({ key: request.headers.get('idempotency-key'), qty: b.qty }),
      );
  });
  return sent;
}
const openSelect = async (
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: RegExp,
) => {
  const [input] = screen.getAllByLabelText(label); // the input, then its listbox
  if (input) await user.click(input);
  const o = [...document.querySelectorAll('[role="option"]')].find((x) =>
    option.test(x.textContent),
  );
  if (!(o instanceof HTMLElement)) throw new Error(`no option ${String(option)}`);
  await user.click(o);
};

beforeEach(() => {
  localStorage.removeItem(MOCK_CATALOG_KEY);
  resetMockDb(seededOwner());
  server.events.removeAllListeners();
});

describe('hardware stock in the catalogue', () => {
  it('Stock saves the counts with the row version and the table shows them', async () => {
    const item: HardwareItem = await hinge();
    const puts: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT')
        void request
          .clone()
          .json()
          .then((b: unknown) => puts.push(b));
    });
    renderApp('/catalog?tab=hardware');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Stock of SYN-HINGE' }));
    const dialog = await screen.findByRole('dialog');
    const count = within(dialog).getByLabelText('On hand');
    await user.clear(count);
    await user.type(count, '7');
    await user.click(within(dialog).getByRole('button', { name: 'Save stock' }));
    const table = screen.getByRole('table', { name: 'Hardware' });
    await waitFor(() => {
      expect(within(table).getByText('7')).toBeInTheDocument();
    });
    expect(puts).toEqual([
      expect.objectContaining({ onHand: 7, reorderPoint: 2, version: item.version }),
    ]);
  });

  it('a stale version (stock moved meanwhile) says so and refetches', async () => {
    await hinge();
    server.use(
      http.put('/api/catalog/hardware/:id', () =>
        HttpResponse.json(
          {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: 'Stale',
            code: 'CONFLICT',
            traceId: '',
            errors: [],
          },
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    renderApp('/catalog?tab=hardware');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Stock of SYN-HINGE' }));
    await user.click(await screen.findByRole('button', { name: 'Save stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Changed on another device (stock was received or used). Reload and try again.',
    );
  });
});

describe('use from stock on a job', () => {
  async function jobPage() {
    await hinge();
    const c = await crmApi.createCustomer({ name: 'SYNTHETIC Jo', type: 'residential' });
    const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite' });
    renderApp(`/jobs/${job.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'Use from stock' });
    await openSelect(user, 'Item', /SYN-HINGE · SYNTHETIC hinge \(on hand 1\)/);
    return { user, panel };
  }

  it('a double click on Use sends one key and takes one off; the diary records it', async () => {
    const sent = recordUses();
    const { user, panel } = await jobPage();
    await user.dblClick(within(panel).getByRole('button', { name: 'Use' }));
    expect(
      await screen.findByText(/Used from stock: 1 × SYN-HINGE SYNTHETIC hinge \(0 left\)/),
    ).toBeInTheDocument();
    expect(new Set(sent.map((s) => s.key)).size).toBe(1);
    expect(await onHand()).toBe(0);
  });

  it('after a dropped connection the next press resends the same key, so a use that landed is not doubled', async () => {
    const sent = recordUses();
    const { user, panel } = await jobPage();
    server.use(http.post('/api/jobs/:id/stock-uses', () => HttpResponse.error(), { once: true }));
    await user.click(within(panel).getByRole('button', { name: 'Use' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent(/Cannot reach/);
    await user.click(within(panel).getByRole('button', { name: 'Use' }));
    expect(await screen.findByText(/Used from stock: 1 × SYN-HINGE/)).toBeInTheDocument();
    expect(sent).toHaveLength(2);
    expect(sent[0]?.key).toBe(sent[1]?.key);
  });

  it('Put back sends a negative quantity', async () => {
    const sent = recordUses();
    const { user, panel } = await jobPage();
    const qty = within(panel).getByLabelText('Quantity');
    await user.clear(qty);
    await user.type(qty, '2');
    await user.click(within(panel).getByRole('button', { name: 'Put back' }));
    expect(await screen.findByText(/Returned to stock: 2 × SYN-HINGE/)).toBeInTheDocument();
    expect(sent.map((s) => s.qty)).toEqual([-2]);
    expect(await onHand()).toBe(3);
  });
});

describe('SKU on purchase order lines', () => {
  it('a hardware line can pick a catalogue SKU; a glass line has no SKU field', async () => {
    await hinge();
    const [supplier] = await apiFetch('/catalog/suppliers', { schema: SupplierSchema.array() });
    const po = await procurementApi.create(supplier?.id ?? '');
    renderApp(`/purchase-orders/${po.id}`);
    const user = userEvent.setup();
    await screen.findByLabelText('Kind');
    await user.selectOptions(screen.getByLabelText('Kind'), 'glass');
    expect(screen.queryByLabelText('Catalogue SKU')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Kind'), 'hardware');
    await openSelect(user, 'Catalogue SKU', /^SYN-HINGE/);
    expect(screen.getByLabelText('Description')).toHaveValue('SYNTHETIC hinge');
    await user.type(screen.getByLabelText('Unit cost'), '12.50');
    await user.click(screen.getByRole('button', { name: 'Add line' }));
    expect(await screen.findByText('SKU SYN-HINGE')).toBeInTheDocument();
    expect((await procurementApi.get(po.id)).lines[0]).toMatchObject({
      kind: 'hardware',
      sku: 'SYN-HINGE',
    });
  });
});

describe('the Low stock card', () => {
  it('lists an item at its reorder point, linking to the catalogue hardware tab', async () => {
    await hinge();
    renderApp('/');
    const card = await screen.findByRole('region', { name: 'Low stock' });
    expect(
      await within(card).findByRole('link', { name: 'SYN-HINGE · SYNTHETIC hinge' }),
    ).toHaveAttribute('href', '/catalog?tab=hardware');
    expect(within(card).getByText('On hand 1 · reorder at 2')).toBeInTheDocument();
  });
});
