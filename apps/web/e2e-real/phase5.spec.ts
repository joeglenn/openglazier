import { expect, test } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';

/**
 * Phase 5a against the real api, real Caddy and real Chromium: customer → job → quote from a saved
 * shower design → send → the portal link in a fresh context → accept.
 * TODO(Task 18): unskip once the crm (lane A) and sales/portal (lane C) routes are on main, and sign
 * in the owner phase1.spec.ts leaves behind (it ends with TOTP on).
 */
test.skip(true, 'Phase 5a crm/sales/portal routes are not on main yet (Task 18)');

test('a quote from a saved shower design: send, open the link, accept', async ({
  page,
  browser,
}) => {
  await test.step('a saved shower design', async () => {
    await page.goto('/designs/shower?template=door-panel');
    await page.getByLabel('Design name').fill('Smith ensuite');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  });

  await test.step('customer and job, with the design as a job item', async () => {
    await page.goto('/customers');
    await page.getByRole('button', { name: 'New customer' }).click();
    await page.getByRole('dialog').getByLabel('Name').fill('Smith & Sons <Ltd>');
    await page.getByRole('dialog').getByRole('button', { name: 'Save customer' }).click();
    await page.getByRole('link', { name: 'Smith & Sons <Ltd>' }).click();
    await page.getByRole('button', { name: 'New job' }).click();
    await page.getByRole('dialog').getByLabel('Job title').fill('Ensuite shower');
    await page.getByRole('dialog').getByRole('button', { name: 'Create job' }).click();
    await page.getByRole('combobox', { name: 'Design' }).click();
    await page.getByRole('option', { name: 'Smith ensuite' }).click();
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.getByRole('table', { name: 'Items' })).toContainText('Smith ensuite');
  });

  let link = '';
  let quoteUrl = '';
  await test.step('quote with the design line (pinned hash) and send', async () => {
    await page.getByRole('button', { name: 'New quote' }).click();
    await page.getByRole('combobox', { name: 'Job item' }).click();
    await page.getByRole('option', { name: 'Smith ensuite' }).click();
    await page.getByRole('button', { name: 'Add item line' }).click();
    await expect(page.getByLabel('Description of Smith ensuite')).toBeVisible();
    await expect(page.getByText('24" × 71 1/2"')).toBeVisible();
    quoteUrl = page.url();
    await page.getByRole('button', { name: 'Send' }).click();
    link = await page.getByRole('dialog').getByLabel('Customer link').inputValue();
    expect(link).toMatch(/\/p\/[\w-]{43}$/);
    await saveShot(page, 'quote-sent', 'real');
  });

  await test.step('the customer opens the link and accepts', async () => {
    const customer = await (await browser.newContext()).newPage();
    await customer.goto(new URL(link).pathname);
    await expect(customer.getByText('Smith & Sons <Ltd>')).toBeVisible();
    await customer.getByLabel('Your full name').fill('Jo Smith');
    await customer.getByRole('button', { name: 'Accept quote' }).click();
    await expect(customer.getByText(/Accepted by Jo Smith/)).toBeVisible();
    await saveShot(customer, 'portal-accepted', 'real');
  });

  await test.step('the owner sees ACCEPTED and the diary entry', async () => {
    const id = quoteUrl.split('/quotes/')[1] ?? '';
    const res = await page.request.get(`/api/quotes/${id}`); // the owner's cookies
    expect(((await res.json()) as { status: string }).status).toBe('ACCEPTED');
    await page.goto(quoteUrl);
    await page.getByRole('link', { name: /^J-/ }).click();
    await expect(page.getByText(/Accepted by Jo Smith/)).toBeVisible();
  });
});
