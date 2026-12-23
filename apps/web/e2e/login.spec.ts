import { expect, test } from '@playwright/test';
import { MOCK_TOTP_CODE, seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test('logout, then login with a TOTP code', async ({ page }) => {
  await seed(page, seededOwner({ totpEnabled: true }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await shot(page, 'login');

  await page.getByLabel(/^Email/).fill('owner@example.com');
  await page.getByLabel(/^Password/).fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in' }).click();

  const code = page.getByLabel(/^Authenticator code/);
  await expect(code).toBeFocused();
  await shot(page, 'login-totp');
  await code.fill(MOCK_TOTP_CODE);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});
