import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

// SYNTHETIC fixture; never edited (fixtures/price-sheets/README.md).
const PRAIRIE = 'prairie-glass-supply_2026-q4_glass-grid.csv';
const sheet = readFileSync(join(import.meta.dirname, '../../../fixtures/price-sheets', PRAIRIE));

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

test('import Prairie CSV: preview flags suspicious rows, commit makes 3/8" clear $18.60/sq ft', async ({
  page,
}) => {
  await page.goto('/catalog/import');
  await page.getByRole('combobox', { name: 'Supplier import profile' }).click();
  await page.getByRole('option', { name: /Prairie glass grid/ }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: PRAIRIE,
    mimeType: 'text/csv',
    buffer: sheet,
  });
  await page.getByRole('button', { name: 'Preview' }).click();

  const rows = page.getByRole('table', { name: 'Rows not imported' });
  await expect(rows.getByRole('row', { name: /7.*NOT_AVAILABLE.*Bronze/ })).toBeVisible();
  const changed = page.getByRole('table', { name: 'Changed prices' });
  await expect(
    changed.getByRole('row', { name: /Clear 3\/8".*\$11\.20.*\$18\.60.*Suspicious change/ }),
  ).toBeVisible();
  await expect(changed.getByRole('row', { name: /notch:hinge.*Suspicious change/ })).toBeVisible();
  await shot(page, 'catalog-import-preview');

  await page.getByLabel('Price list date').fill('2026-10-01');
  await page.getByRole('button', { name: 'Commit' }).click();
  await expect(page.getByText('Version 2 active')).toBeVisible();
  await page.getByRole('link', { name: 'See the price books' }).click();
  await expect(page.getByRole('heading', { name: /Version 2 active/ })).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Prices' })
      .getByRole('row', { name: /Clear 3\/8".*\$18\.60 \/ sq ft/ }),
  ).toBeVisible();
  await shot(page, 'catalog-price-book');
});

test('retire a price book after a confirmation, then restore it', async ({ page }) => {
  await page.goto('/catalog?tab=price-books');
  const heading = (status: string) =>
    page.getByRole('heading', { name: new RegExp(`Version 1 ${status}`) });
  await expect(heading('active')).toBeVisible();
  await page.getByRole('button', { name: 'Retire price book' }).click();
  const retire = page.getByRole('dialog', { name: 'Retire version 1?' });
  await expect(retire).toContainText('you can restore it later');
  await page.waitForFunction(() => document.getAnimations().length === 0);
  await shot(page, 'catalog-price-book-retire');
  await retire.getByRole('button', { name: 'Retire', exact: true }).click();
  await expect(heading('retired')).toBeVisible();
  await page.getByRole('button', { name: 'Restore price book' }).click();
  await page
    .getByRole('dialog', { name: 'Restore version 1?' })
    .getByRole('button', { name: 'Restore', exact: true })
    .click();
  await expect(heading('active')).toBeVisible();
});

test('a renamed column fails the whole import with COLUMN_NOT_FOUND', async ({ page }) => {
  await page.goto('/catalog/import');
  await page.getByRole('combobox', { name: 'Supplier import profile' }).click();
  await page.getByRole('option', { name: /Prairie glass grid/ }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'renamed.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(sheet.toString('utf8').replace('Low-Iron', 'Starphire')),
  });
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('alert')).toContainText('column "Low-Iron" is not in the header row');
  await shot(page, 'catalog-import-column-missing');
});

test('profile editor: live JSON validation and a sample-sheet check', async ({ page }) => {
  await page.goto('/catalog?tab=profiles');
  await page.getByRole('combobox', { name: 'Import profile' }).click();
  await page.getByRole('option', { name: /Prairie glass grid/ }).click();
  await expect(page.getByText(/visual column mapper is not built yet/)).toBeVisible();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: PRAIRIE, mimeType: 'text/csv', buffer: sheet });
  await expect(page.getByText('21 prices read, 2 rows not imported.')).toBeVisible();

  const json = page.getByRole('textbox', { name: 'Profile JSON' });
  await json.fill('{"source": "csv", "tables": [{"layout": "list", "headerMatch": []}]}');
  await expect(page.getByRole('list', { name: 'Profile problems' })).toContainText(
    'tables.0.headerMatch',
  );
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await shot(page, 'catalog-profile-editor');
});
