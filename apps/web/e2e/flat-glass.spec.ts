import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/dxf/${name}`, import.meta.url));
const rows = (page: Page) =>
  page.getByRole('table', { name: 'Cut list' }).getByRole('row').filter({ hasNotText: 'Width' });

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

async function importDxf(page: Page, name: string) {
  await page.goto('/designs/import-dxf');
  await page.locator('input[type=file]').setInputFiles(fixture(name));
  await expect(page.getByRole('table', { name: 'Layers' })).toBeVisible();
}

test('wall mode: a 96" backsplash with 2 outlets is 3 panels of 31 7/8" with the outlets cut', async ({
  page,
}) => {
  await page.goto('/designs/flat-glass?template=backsplash-96x18');
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold worker
  await expect(rows(page)).toHaveText([
    /^p1 \(lite\)31 7\/8"17 3\/4"rectangle, 1 cut-out$/,
    /^p2 \(lite\)31 7\/8"17 3\/4"rectangle$/,
    /^p3 \(lite\)31 7\/8"17 3\/4"rectangle, 1 cut-out$/,
  ]);
  await expect(page.getByText('Blocking')).toHaveCount(0);
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, 'flat-backsplash');
});

test('import a SYNTHETIC Flexijet export with an open corner: extended, then Create opens the designer', async ({
  page,
}) => {
  await importDxf(page, 'open-corner-in.dxf');
  await expect(page.getByText('A corner was joined')).toBeVisible();
  expect(
    decodeURIComponent((await page.getByAltText('Drawing').getAttribute('src')) ?? ''),
  ).toContain('<circle class="warning"');
  await expect(rows(page)).toHaveText([/^dxf-1 \(lite\)10"10"rectangle$/]);
  await shot(page, 'dxf-import-open-corner');

  await page.getByRole('button', { name: 'Create design' }).click();
  await expect(page).toHaveURL(/\/designs\/flat-glass\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel('Design name')).toHaveValue('open-corner-in');
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await expect(rows(page)).toHaveText([/^dxf-1 \(lite\)10"10"rectangle$/]);
  await shot(page, 'flat-imported');
});

test('a file with no units blocks Create until the units are picked', async ({ page }) => {
  await importDxf(page, 'polyline-r12-mm.dxf');
  await expect(page.getByText('Choose the units', { exact: true })).toBeVisible();
  const create = page.getByRole('button', { name: 'Create design' });
  await expect(create).toBeDisabled();
  await shot(page, 'dxf-import-units-unknown');
  await page.getByRole('combobox', { name: 'Units' }).click();
  await page.getByRole('option', { name: 'Millimetres' }).click();
  await expect(rows(page)).toHaveText([/^dxf-1 \(lite\)23 9\/16"15 11\/16"shaped$/]);
  await expect(create).toBeEnabled();
});
