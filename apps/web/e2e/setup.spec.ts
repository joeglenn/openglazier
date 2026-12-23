import { expect, test } from '@playwright/test';
import { MOCK_SETUP_TOKEN } from '../src/mocks/db.js';
import { shot } from './helpers.js';

test('setup wizard runs from token to dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  const next = page.getByRole('button', { name: 'Next' });

  await expect(page.getByRole('heading', { name: 'Setup token' })).toBeVisible();
  await shot(page, 'wizard-1-token');
  await page.getByLabel('Setup token').fill(MOCK_SETUP_TOKEN);
  await next.click();

  await expect(page.getByRole('heading', { name: 'Owner account' })).toBeFocused();
  await page.getByLabel(/^Email/).fill('owner@example.com');
  await page.getByLabel(/^Password/).fill('correct horse battery');
  await page.getByLabel(/^Confirm password/).fill('correct horse battery');
  await shot(page, 'wizard-2-owner');
  await next.click();

  await expect(page.getByRole('heading', { name: 'Company' })).toBeFocused();
  await page.getByLabel(/^Company name/).fill('Example Glass Co');
  await shot(page, 'wizard-3-company');
  await next.click();

  await expect(page.getByRole('heading', { name: 'Preferences' })).toBeFocused();
  await expect(page.getByRole('radio', { name: /Imperial/ })).toBeChecked();
  await page.getByRole('combobox', { name: /Time zone/ }).fill('Vancouver');
  await page.getByRole('option', { name: 'America/Vancouver' }).click();
  await shot(page, 'wizard-4-preferences');
  await next.click();

  await expect(page.getByRole('heading', { name: 'Domain' })).toBeFocused();
  await expect(page.getByText(/can be set later in Settings/)).toBeVisible();
  await page.getByLabel(/^Domain/).fill('glass.example.com');
  await shot(page, 'wizard-5-domain');
  await next.click();

  await expect(page.getByRole('heading', { name: 'Review' })).toBeFocused();
  await expect(page.getByRole('cell', { name: 'America/Vancouver' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'glass.example.com' })).toBeVisible();
  await shot(page, 'wizard-6-review');
  await page.getByRole('button', { name: 'Finish setup' }).click();

  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await shot(page, 'dashboard');
});
