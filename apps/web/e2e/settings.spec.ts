import { expect, test } from '@playwright/test';
import { MOCK_TOTP_CODE, seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

test('domain: failing check, passing check, save shows the public address', async ({ page }) => {
  await page.goto('/settings?tab=domain');
  const domain = page.getByRole('textbox', { name: 'Domain' });
  const check = page.getByRole('button', { name: 'Check DNS' });
  await expect(page.getByText(/HTTPS turns on automatically/)).toBeVisible();

  await domain.fill('wrong.example.com');
  await check.click();
  await expect(
    page.getByText('Fail: wrong.example.com does not point to this server yet'),
  ).toBeVisible();
  await expect(page.getByText(/resolves to: 198\.51\.100\.7/)).toBeVisible();
  await shot(page, 'settings-domain-fail');

  await domain.fill('Shop.Example.com');
  await check.click();
  await expect(page.getByText('Pass: shop.example.com points to this server')).toBeVisible();
  await page.getByRole('button', { name: 'Save domain' }).click();
  await expect(page.getByRole('link', { name: 'https://shop.example.com' })).toBeVisible();
  await shot(page, 'settings-domain-saved');
});

test('company: SVG logo is refused by the client and by the api', async ({ page }) => {
  await page.goto('/settings?tab=company');
  await expect(page.getByLabel(/^Company name/)).toHaveValue('Example Glass Co');
  await page.locator('input[type=file]').setInputFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });
  await expect(page.getByText(/must be a PNG or JPEG/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload logo' })).toBeDisabled();
  await shot(page, 'settings-company');

  const status = await page.evaluate(async () => {
    const body = new FormData();
    body.set(
      'file',
      new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/png' }),
    );
    const csrf = document.cookie.replace(/(?:^|.*;\s*)og_csrf=([^;]*).*$/, '$1');
    const res = await fetch('/api/settings/company/logo', {
      method: 'PUT',
      body,
      headers: { 'x-csrf-token': csrf },
    });
    return res.status;
  });
  expect(status).toBe(400);
});

test('security: turn on two-factor with the QR code', async ({ page }) => {
  await page.goto('/settings?tab=security');
  await page.getByRole('button', { name: 'Set up two-factor sign-in' }).click();
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  await shot(page, 'settings-security-qr');
  await page.getByLabel(/^Code from your app/).fill(MOCK_TOTP_CODE);
  await page.getByRole('button', { name: 'Turn on two-factor' }).click();
  await expect(page.getByText(/^On\. Sign-in asks for a code/)).toBeVisible();
});

test('units: switch to metric and it sticks after reload', async ({ page }) => {
  await page.goto('/settings?tab=units');
  await page.getByRole('radio', { name: /Metric/ }).check();
  await shot(page, 'settings-units');
  await page.reload();
  await expect(page.getByRole('radio', { name: /Metric/ })).toBeChecked();
});
