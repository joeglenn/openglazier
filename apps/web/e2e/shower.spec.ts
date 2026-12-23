import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

const open = async (page: Page, template: string) => {
  await page.goto(`/designs/shower?template=${template}`);
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold dev worker
};
const row = (page: Page, panel: string) =>
  page.getByRole('table', { name: 'Cut list' }).getByRole('row').filter({ hasText: panel });
const drawing = async (page: Page, name: string) =>
  decodeURIComponent((await page.getByRole('img', { name }).getAttribute('src')) ?? '');
const frames = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __ogViewerInfo: { render: { frame: number } } }).__ogViewerInfo.render
        .frame,
  );

test('template → change the width → cut sizes, drawing and 3D follow; fits a phone', async ({
  page,
}) => {
  await open(page, 'door-panel');
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await expect(row(page, 'd1 (door)')).toContainText('24"71 1/2"rectangle');
  await expect(row(page, 'p1 (fixed)')).toContainText('35 1/4"72"');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, 'shower-door-panel');

  for (const label of ['Width at top', 'Width at middle', 'Width at bottom']) {
    await page.getByLabel(label, { exact: true }).fill('64');
  }
  await expect(row(page, 'p1 (fixed)')).toContainText('39 1/4"72"');
  await expect.poll(() => drawing(page, 'Front elevation')).toContain('39 1/4" × 72"');
  expect(await drawing(page, 'Plan view')).toContain('class="swing"');
});

test('an out-of-plumb wall gives a trapezoid panel', async ({ page }) => {
  await open(page, 'door-panel');
  await page.getByLabel('Width at top', { exact: true }).fill('60 1/2');
  await expect(row(page, 'p1 (fixed)')).toContainText('trapezoid');
  await expect(row(page, 'd1 (door)')).toContainText('rectangle');
  await shot(page, 'shower-out-of-plumb');
});

test('a door too heavy for its hinges is blocking', async ({ page }) => {
  await open(page, 'door-panel');
  await page.getByLabel('Door width').fill('36');
  await page.getByRole('combobox', { name: 'Glass thickness' }).click();
  await page.getByRole('option', { name: '1/2"' }).click();
  await expect(page.getByText('DOOR_TOO_HEAVY')).toBeVisible();
  await expect(page.getByText('Blocking', { exact: true })).toBeVisible();
  await shot(page, 'shower-door-too-heavy');
});

test('a knee wall with a bench renders the triple notch', async ({ page }) => {
  await open(page, 'knee-wall-notched');
  await expect(row(page, 'p1 (fixed)')).toContainText('3 notches');
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await expect(page.getByText('No problems found.')).toBeVisible();
  await shot(page, 'shower-triple-notch');
});

test('the door swings open, then the render loop stops; reduced motion jumps', async ({ page }) => {
  await open(page, 'door-panel-return-90');
  const viewer = page.getByTestId('viewer3d');
  await expect(viewer.locator('canvas')).toBeVisible();
  await viewer.scrollIntoViewIfNeeded();
  const before = await frames(page);
  await page.getByRole('button', { name: 'Open door' }).click();
  await expect(page.getByRole('button', { name: 'Close door' })).toBeVisible();
  // Wait for the frame count to settle: the swing ends and nothing renders while idle.
  let swung = await frames(page);
  await expect
    .poll(
      async () => {
        const prev = swung;
        await page.waitForTimeout(300);
        swung = await frames(page);
        return swung - prev;
      },
      { timeout: 10_000 },
    )
    .toBe(0);
  expect(swung).toBeGreaterThanOrEqual(before + 2); // animated: more than one frame (SwiftShader is slow)
  await shot(page, 'shower-door-open');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Close door' }).click();
  await expect(page.getByRole('button', { name: 'Open door' })).toBeVisible();
  await page.waitForTimeout(300);
  expect(await frames(page)).toBeLessThanOrEqual(swung + 2);
});

test('save creates then updates the design; the server agrees with the browser; DXF downloads', async ({
  page,
}) => {
  await open(page, 'door-panel');
  const save = page.getByRole('button', { name: 'Save' });
  await save.click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  await page.getByLabel('Door width').fill('26');
  await expect(row(page, 'd1 (door)')).toContainText('26"');
  await save.click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  await expect(page.getByText(/Developer warning/)).toHaveCount(0); // clientHashMatches: true

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download DXF' }).click(),
  ]);
  const path = await download.path();
  const dxf = await readFile(path, 'utf8');
  expect(dxf).toContain('LWPOLYLINE');
  await shot(page, 'shower-saved');
});
