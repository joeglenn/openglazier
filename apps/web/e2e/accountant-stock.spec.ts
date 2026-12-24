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
const fits = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
};

test('I13: Invoices → Accountant export shows the tie, the suggested lines and six links', async ({
  page,
}) => {
  await page.goto('/invoices');
  await page.getByRole('link', { name: 'Accountant export' }).click();
  await expect(page.getByLabel('From')).toHaveValue('2027-01-01');
  await expect(page.getByText('Ties to the ledger')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Suggested return lines' })).toContainText(
    '$628.12',
  );
  const links = page.getByLabel('Downloads').getByRole('link');
  await expect(links).toHaveCount(6);
  for (const l of await links.all())
    expect((await l.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const href = (await page.getByRole('link', { name: 'Invoices CSV' }).getAttribute('href')) ?? '';
  // Fetched inside the page: the MSW worker, not the Vite server, answers it.
  const csv = await page.evaluate(async (h) => (await fetch(h)).text(), href);
  expect(csv).toContain('INV-000002');
  expect(csv).toContain(`"'=HYPERLINK(""http://example.com"")"`);
  await fits(page);
  await shot(page, 'accountant-export');
});

test('A8: stock dialog → Low stock card → use from stock on a job → diary line', async ({
  page,
}) => {
  await page.goto('/catalog?tab=hardware');
  await page.getByLabel('SKU').fill('SYN-HINGE');
  await page.getByLabel('Name').fill('SYNTHETIC hinge');
  await page.getByRole('button', { name: 'Add hardware' }).click();
  await page.getByRole('button', { name: 'Stock of SYN-HINGE' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('On hand').fill('3');
  await dialog.getByLabel('Reorder at').fill('2');
  await dialog.getByRole('button', { name: 'Save stock' }).click();
  await expect(dialog).toBeHidden();

  const c = await api<{ id: string }>(page, 'POST', '/customers', {
    name: 'SYNTHETIC Jo',
    type: 'residential',
  });
  const job = await api<{ id: string }>(page, 'POST', '/jobs', {
    customerId: c.id,
    title: 'Ensuite',
  });
  await page.goto(`/jobs/${job.id}`);
  const panel = page.getByRole('region', { name: 'Use from stock' });
  await panel.getByRole('combobox', { name: 'Item' }).click();
  await page.getByRole('option', { name: /SYN-HINGE · SYNTHETIC hinge \(on hand 3\)/ }).click();
  await panel.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(
    page.getByText('Used from stock: 1 × SYN-HINGE SYNTHETIC hinge (2 left)'),
  ).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await fits(page);
  await shot(page, 'use-from-stock', 'mock', false);

  await page.goto('/');
  const card = page.getByRole('region', { name: 'Low stock' });
  await expect(card).toContainText('On hand 2 · reorder at 2');
  await card.getByRole('link', { name: 'SYN-HINGE · SYNTHETIC hinge' }).click();
  await expect(page.getByRole('table', { name: 'Hardware' })).toContainText('SYN-HINGE');
});
