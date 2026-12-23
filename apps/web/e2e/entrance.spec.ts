import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

const rows = (page: Page) =>
  page.getByRole('table', { name: 'Cut list' }).getByRole('row').filter({ hasNotText: 'Width' });

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

test('door, 2 sidelites and a transom: the hand-calc cut list, 3D, and the door opens', async ({
  page,
}) => {
  await page.goto('/designs/entrance?template=door-2-sidelites-transom');
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold worker
  await expect(rows(page)).toHaveText([
    /^s1 \(fixed\)29 3\/4"107 3\/4"/,
    /^d1 \(door\)36"83 9\/16"/,
    /^s2 \(fixed\)29 3\/4"107 3\/4"/,
    /^transom \(transom\)36"23 7\/8"/,
  ]);
  await expect(page.getByText('Blocking')).toHaveCount(0);
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Open door' }).click();
  await expect(page.getByRole('button', { name: 'Close door' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, 'entrance-exit');

  await page.getByLabel('Design name').fill('Lobby entrance');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/designs\/entrance\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download DXF' }).click(),
  ]);
  const dxf = await readFile(await download.path(), 'utf8');
  // One CUT outline per glass panel: 2 sidelites, the door and the transom.
  expect(dxf.match(/LWPOLYLINE\r?\n\s*8\r?\nCUT\r?\n/g)).toHaveLength(4);
});
