import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

/** Calls the mock api from inside the page, where the MSW worker answers. */
async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(`/api${p}`, {
        method: m,
        headers: { 'content-type': 'application/json', 'x-csrf-token': 'seeded-csrf' },
        ...(b === undefined ? {} : { body: JSON.stringify(b) }),
      });
      if (!res.ok) throw new Error(`${m} ${p}: ${String(res.status)} ${await res.text()}`);
      return (await res.json()) as T;
    },
    [method, path, body] as const,
  );
}
const shotTop = async (page: Page, name: string) => {
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await shot(page, name);
};

/** At 390 px the row's last button scrolls into view while its first cell stays on screen. */
async function expectRowUsable(page: Page, table: string, button: string) {
  const row = page
    .getByRole('table', { name: table })
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: button }) })
    .first();
  await row.getByRole('button', { name: button }).scrollIntoViewIfNeeded();
  await expect(row.getByRole('button', { name: button })).toBeInViewport({ ratio: 0.95 }); // subpixel edge
  await expect(row.getByRole('cell').first()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

interface Row {
  id: string;
  version: number;
}

/** SYNTHETIC: a customer's shower job with an accepted quote for one door-and-panel design. */
async function acceptedJob(page: Page) {
  const input = DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')?.input;
  const c = await api<Row>(page, 'POST', '/customers', { name: 'Jo Smith', type: 'residential' });
  const job = await api<Row>(page, 'POST', '/jobs', { customerId: c.id, title: 'Ensuite shower' });
  const d = await api<Row>(page, 'POST', '/designs', {
    moduleId: 'shower',
    name: 'Smith ensuite',
    input,
  });
  const item = await api<Row>(page, 'POST', `/jobs/${job.id}/items`, {
    description: 'Smith ensuite',
    designId: d.id,
  });
  const q = await api<Row & { revision: { options: Row[] } }>(
    page,
    'POST',
    `/jobs/${job.id}/quotes`,
  );
  const optionId = q.revision.options[0]?.id ?? '';
  const withLine = await api<Row>(page, 'POST', `/quote-options/${optionId}/lines`, {
    version: q.version,
    line: { kind: 'item', jobItemId: item.id },
  });
  const sent = await api<{ portalUrl: string }>(page, 'POST', `/quotes/${q.id}/send`, {
    version: withLine.version,
  });
  const token = sent.portalUrl.split('/p/')[1] ?? '';
  await api(page, 'POST', `/portal/${token}/accept`, { optionId, name: 'Jo Smith', notes: '' });
  const measure = await api<Row>(page, 'POST', `/jobs/${job.id}/tasks`, {
    title: 'Book the measure',
  });
  await api(page, 'POST', `/jobs/${job.id}/tasks`, {
    title: 'Order glass',
    dependsOn: [measure.id],
    dueOn: '2026-12-01',
  });
  const wo = await api<Row>(page, 'POST', `/jobs/${job.id}/work-orders`, { kind: 'install' });
  await api(page, 'POST', `/work-orders/${wo.id}/issue`, { version: wo.version });
  return job;
}

test('accepted quote → New PO → Send disabled → tick 3 boxes → Send → Receive all → dashboard install-ready lists the job', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const job = await acceptedJob(page);

  await page.goto(`/jobs/${job.id}`);
  await expect(page.getByText('Accepted', { exact: true })).toBeVisible();
  await expectRowUsable(page, 'Items', 'Delete');
  await expect(page.getByText('Waiting on: Book the measure')).toBeVisible();
  await shotTop(page, 'job-workflow');

  const orders = page.getByRole('region', { name: 'Purchase orders' });
  await orders.getByLabel('Supplier').click();
  await page.getByRole('option', { name: /Prairie Glass/ }).click();
  await orders.getByRole('button', { name: 'New PO' }).click();
  await expect(page.getByRole('heading', { name: /PO-000001/ })).toBeVisible();
  const send = page.getByRole('button', { name: 'Send' });
  await expect(send).toBeDisabled();
  for (const box of [
    'I checked the drawings and cut sizes',
    'No size on this order comes from an approximate measure',
    'I checked every quantity',
  ]) {
    await page.getByRole('checkbox', { name: box }).check();
    await expect(page.getByRole('checkbox', { name: box })).toBeChecked();
  }
  await expectRowUsable(page, 'Lines', 'Remove');
  await shotTop(page, 'po-draft');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText('sent', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Receive' }).click();
  const dialog = page.getByRole('dialog', { name: 'Receive PO-000001' });
  await dialog.getByRole('button', { name: 'Receive all' }).click();
  await dialog.getByRole('button', { name: 'Save receipt' }).click();
  await expect(page.getByText('received', { exact: true })).toBeVisible();
  await shotTop(page, 'po-received');

  await page.goto('/');
  const ready = page.getByRole('region', { name: 'Ready to install' });
  await expect(ready.getByRole('link', { name: 'J-000001 · Ensuite shower' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Tasks due' })).toContainText('Order glass');
  await shotTop(page, 'dashboard-cards'); // 'dashboard' is the setup spec's empty one
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
