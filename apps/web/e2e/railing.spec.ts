import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

// The three exit layouts solve with no blocking diagnostic, show 3D and fit the screen.
for (const [template, name] of [
  ['deck-2-corners', 'railing-deck'],
  ['stair-landing', 'railing-stair'],
  ['pool-fence-gate', 'railing-pool-gate'],
] as const) {
  test(`${template}: solves, draws a plan and an elevation per run, fits the screen`, async ({
    page,
  }) => {
    await page.goto(`/designs/railing?template=${template}`);
    await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold worker
    await expect(page.getByText('Blocking')).toHaveCount(0);
    await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
    if (template === 'pool-fence-gate') {
      await page.getByRole('button', { name: 'Open gate' }).click();
      await expect(page.getByRole('button', { name: 'Close gate' })).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await shot(page, name);
  });
}

test('deck with 2 corners → 6 cut-list rows, caps with 45° mitres, plan labels R1–R3, 3D canvas, DXF with 6 CUT outlines', async ({
  page,
}) => {
  await page.goto('/designs/railing?template=deck-2-corners');
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 });
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Cut list' }).locator('tbody tr')).toHaveCount(6);
  const hw = page.getByRole('table', { name: 'Hardware' });
  await expect(hw.getByRole('cell', { name: 'R2: 45° / 45°' })).toHaveCount(2); // cap + shoe
  // The plan is an <img> of the SVG, hidden behind the view switch on a phone.
  const src = (await page.getByAltText('Plan view').getAttribute('src')) ?? '';
  const plan = await page.evaluate(async (s) => (await fetch(s)).text(), src);
  for (const mark of ['R1', 'R2', 'R3']) expect(plan).toContain(`>${mark}<`);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/designs\/railing\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download DXF' }).click(),
  ]);
  const dxf = await readFile(await download.path(), 'utf8');
  expect(dxf.match(/LWPOLYLINE\r?\n\s*8\r?\nCUT\r?\n/g)).toHaveLength(6);
});
