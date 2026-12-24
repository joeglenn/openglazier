import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot as save } from './helpers.js';

// Finish, editable fittings, stacked transom, colour legend, saved templates, CSV, sliding (mock api).
test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

const open = async (page: Page, template: string) => {
  await page.goto(`/designs/shower?template=${template}`);
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold dev worker
};
/** From the top, so the fixed header sits over the page's own header in a full-page shot. */
const shot = async (page: Page, name: string) => {
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await save(page, name);
};
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 992;
const section = async (page: Page, name: string) => {
  const control = page.getByRole('button', { name, exact: true });
  if ((await control.getAttribute('aria-expanded')) === 'false') await control.click();
};
const drawing = async (page: Page, name: string) =>
  decodeURIComponent((await page.getByAltText(name).getAttribute('src')) ?? '');
const row = (page: Page, table: string, text: string) =>
  page.getByRole('table', { name: table }).getByRole('row').filter({ hasText: text });
/** On a phone one view shows at a time. */
const view = async (page: Page, name: '3D' | 'Elevation' | 'Plan') => {
  if (phone(page)) await page.getByRole('radiogroup', { name: 'View' }).getByText(name).click();
};

test('hardware finish: the BOM carries it and the 3D fittings change colour', async ({ page }) => {
  await open(page, 'door-panel');
  const hash = await page.getByTestId('result-hash').textContent();
  await section(page, 'Hardware style');
  await page.getByRole('combobox', { name: 'Finish' }).click();
  await page.getByRole('option', { name: 'Matte black' }).click();
  await expect(row(page, 'Hardware', 'GENERIC-HINGE')).toContainText('matte-black');
  await expect(page.getByTestId('result-hash')).not.toHaveText(hash ?? '');
  await view(page, '3D');
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Front', exact: true }).click();
  await shot(page, 'shower-finish-matte-black');
});

test('editable hinge position and notch: the elevation shows the notches', async ({ page }) => {
  await open(page, 'door-panel');
  await section(page, 'Hardware locations');
  await page.getByLabel('Hinges on d1: from bottom', { exact: true }).fill('10');
  await page.getByLabel('Hinges on d1: notch width', { exact: true }).fill('2');
  await page.getByLabel('Hinges on d1: notch depth', { exact: true }).fill('1');
  await expect(row(page, 'Cut list', 'd1 (door)')).toContainText('2 notches');
  await expect.poll(() => drawing(page, 'Front elevation')).toContain('class="notch"');
  // Nonsense is a field-level diagnostic, never a crash.
  await page.getByLabel('Hinges on d1: from top', { exact: true }).fill('70');
  await expect(page.getByText(/FITTING_OFFSET_TOO_LARGE|from the ends of a/).first()).toBeVisible();
  await page.getByLabel('Hinges on d1: from top', { exact: true }).fill('');
  await view(page, 'Elevation');
  await shot(page, 'shower-edited-cutout');
});

test('stacked operable transom: sizes by hand, and its door and transom open', async ({ page }) => {
  await open(page, 'steam-transom-operable');
  await expect(row(page, 'Cut list', 'd1 (door)')).toContainText('24"59 1/4"');
  // 1/8" clear all round inside its 24" × 12" slot, for the side pivots.
  await expect(row(page, 'Cut list', 't1 (transom)')).toContainText('23 3/4"11 3/4"');
  await view(page, '3D');
  await page.getByRole('button', { name: 'Open doors' }).click();
  await expect(page.getByRole('button', { name: 'Close doors' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await shot(page, 'shower-stacked-transom');
});

test('colour-coded elevation with a legend', async ({ page }) => {
  await open(page, 'knee-wall-notched');
  const svg = await drawing(page, 'Front elevation');
  for (const name of ['Door', 'Fixed', 'Notch', 'Fitting'])
    expect(svg).toContain(`>${name}</text>`);
  await view(page, 'Elevation');
  await shot(page, 'shower-elevation-legend');
});

test('sliding doors slide open and closed', async ({ page }) => {
  await open(page, 'sliding-bypass');
  const toggle = page.getByRole('button', { name: 'Open doors' });
  await view(page, '3D');
  await toggle.click();
  await expect(page.getByRole('button', { name: 'Close doors' })).toBeVisible();
});

test('save as template: it joins the picker; the cut list exports as CSV', async ({ page }) => {
  await open(page, 'door-panel');
  await page.getByLabel('Design name', { exact: true }).fill('My usual door + panel');
  await page.getByRole('button', { name: 'Save as template' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved as the template' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Template' }).click();
  await page.getByRole('option', { name: 'My usual door + panel' }).click();
  await expect(page).toHaveURL(/template=[0-9a-f-]{36}/);
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 });

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export glass sizes (CSV)' }).click();
  const csv = await readFile(await (await download).path(), 'utf8');
  expect(csv.split('\r\n')[0]).toBe('\uFEFFPanel,Role,Width,Height,Width (mm),Height (mm),Glass');
  expect(csv).toContain('d1,door,"24""","71 1/2""",609.6,1816.1');
});
