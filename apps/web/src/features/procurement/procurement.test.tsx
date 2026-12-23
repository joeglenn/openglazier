import { SupplierSchema, type DesignCreate } from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { designApi } from '../design/api.js';
import { jobsApi } from '../jobs/api.js';
import { procurementApi } from './api.js';

const TICKED = { drawingsConfirmed: true, noApproximateMeasures: true, quantitiesChecked: true };
const BOXES = [
  'I checked the drawings and cut sizes',
  'No size on this order comes from an approximate measure',
  'I checked every quantity',
];

async function draftPo(approximate = false) {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const t = DESIGN_MODULES.shower.templates().find((x) => x.id === 'door-panel');
  const json = JSON.stringify(t?.input);
  const input = JSON.parse(
    approximate ? json.replaceAll('"accurate"', '"approximate"') : json,
  ) as DesignCreate['input'];
  const design = await designApi.create({ moduleId: 'shower', name: 'Smith ensuite', input });
  await jobsApi.addItem(job.id, { description: 'Smith ensuite', designId: design.id });
  const [supplier] = await apiFetch('/catalog/suppliers', { schema: SupplierSchema.array() });
  const po = await procurementApi.createFromJob(job.id, { supplierId: supplier?.id ?? '' });
  return { job, po };
}
async function sentPo() {
  const { job, po } = await draftPo();
  const p = await procurementApi.setSelfCheck(po.id, { version: po.version, ...TICKED });
  return { job, po: (await procurementApi.send(po.id, p.version)).po };
}

describe('purchase orders', () => {
  it('Send stays disabled until all three boxes are ticked, and a line edit unticks them', async () => {
    const { po } = await draftPo();
    renderApp(`/purchase-orders/${po.id}`);
    const user = userEvent.setup();
    const send = await screen.findByRole('button', { name: 'Send' });
    for (const box of BOXES) {
      expect(send).toBeDisabled();
      await user.click(screen.getByRole('checkbox', { name: box }));
    }
    await waitFor(() => {
      expect(send).toBeEnabled();
    });
    const first = po.lines[0]?.description ?? '';
    const qty = screen.getByLabelText(`Qty of ${first}`);
    await user.clear(qty);
    await user.type(qty, '2');
    await user.tab();
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: 'I checked every quantity' })).not.toBeChecked();
    });
    expect(send).toBeDisabled();
  });

  it('an approximate-measure refusal marks the line with "Re-measure before ordering"', async () => {
    const { po } = await draftPo(true);
    await procurementApi.setSelfCheck(po.id, { version: po.version, ...TICKED });
    renderApp(`/purchase-orders/${po.id}`);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Send' }));
    const lines = screen.getByRole('table', { name: 'Lines' });
    expect((await within(lines).findAllByText('Re-measure before ordering')).length).toBe(
      po.lines.length,
    );
  });

  it('Receive all moves the PO to Received and the job badge to Awaiting install', async () => {
    const { job, po } = await sentPo();
    renderApp(`/purchase-orders/${po.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Receive' }));
    const dialog = await screen.findByRole('dialog', { name: `Receive ${po.number}` });
    await user.click(within(dialog).getByRole('button', { name: 'Receive all' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save receipt' }));
    expect(await screen.findByText('received')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: job.number }));
    expect(await screen.findByText('Awaiting install')).toBeInTheDocument();
  });

  it('Rework opens the new draft PO with the REWORK line', async () => {
    const { po } = await sentPo();
    const first = po.lines[0];
    renderApp(`/purchase-orders/${po.id}`);
    const user = userEvent.setup();
    const name = (first?.description ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const row = await screen.findByRole('row', { name: new RegExp(name) });
    await user.click(within(row).getByRole('button', { name: 'Rework' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rework' });
    await user.type(within(dialog).getByLabelText('Reason'), 'Chipped on delivery');
    await user.click(within(dialog).getByRole('button', { name: 'Create rework' }));
    expect(await screen.findByRole('heading', { name: /PO-000002/ })).toBeInTheDocument();
    expect(await screen.findByDisplayValue(`REWORK: ${first?.description ?? ''}`)).toBeVisible();
  });
});
