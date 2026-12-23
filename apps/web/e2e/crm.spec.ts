import { expect, test } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

test('public enquiry → lead → convert → job page', async ({ page }) => {
  await page.goto('/enquire');
  await page.getByLabel('Message').fill('A mirror for the hall');
  await page.getByLabel(/^Your name/).fill('Pat Lee');
  await page.getByLabel('Phone').fill('+14035550100');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();

  await page.goto('/leads');
  const row = page.getByRole('row', { name: /Pat Lee/ });
  await row.getByRole('button', { name: 'Convert' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Convert to a job' }).click();
  await expect(page.getByRole('heading', { name: /^J-\d{6} · .* for Pat Lee$/ })).toBeVisible();
  await shot(page, 'lead-converted');
});
