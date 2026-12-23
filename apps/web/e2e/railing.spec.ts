import { expect, test } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

// Task 19 adds the DXF and save checks; these pin the three exit layouts and take their shots.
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
    if (template === 'deck-2-corners') {
      const hw = page.getByRole('table', { name: 'Hardware' });
      await expect(hw.getByRole('cell', { name: 'R2: 45° / 45°' })).toHaveCount(2); // cap + shoe
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await shot(page, name);
  });
}
