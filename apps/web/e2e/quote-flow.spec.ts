import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

const modal = (page: Page) => page.getByRole('dialog');
/** From the top: a full-page shot of a scrolled page repeats the fixed header mid-page. */
const shotTop = async (page: Page, name: string) => {
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await shot(page, name);
};

async function addLine(page: Page, description: string, qty: string, price: string) {
  const form = page.getByRole('form', { name: 'Add a line' });
  await form.getByLabel('Description').fill(description);
  await form.getByLabel('Qty').fill(qty);
  await form.getByLabel('Unit price').fill(price);
  await form.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByLabel(`Description of ${description}`)).toBeVisible();
}

test('customer → job → quote with 2 lines → send → portal in a new page → accept → diary shows the acceptance', async ({
  page,
  context,
}) => {
  await page.goto('/customers');
  await page.getByRole('button', { name: 'New customer' }).click();
  await modal(page).getByLabel('Name').fill('Smith & Sons <Ltd>');
  await modal(page).getByLabel('Phone').fill('+14035550100');
  await modal(page).getByRole('button', { name: 'Save customer' }).click();
  await page.getByRole('link', { name: 'Smith & Sons <Ltd>' }).click();
  await page.getByRole('button', { name: 'New job' }).click();
  await modal(page).getByLabel('Job title').fill('Ensuite shower');
  await modal(page).getByRole('button', { name: 'Create job' }).click();
  await expect(page.getByRole('heading', { name: 'J-000001 · Ensuite shower' })).toBeVisible();

  await page.getByRole('button', { name: 'New quote' }).click();
  await expect(page.getByRole('heading', { name: /Q-000001/ })).toBeVisible();
  await page.getByLabel('Cover note').fill('Thanks for having us out to measure.');
  await page.getByRole('button', { name: 'Save details' }).click();
  await addLine(page, 'Frameless shower, 3/8" clear', '1', '1,234.50');
  await addLine(page, 'Install, per hour', '2', '100');
  const totals = page.getByRole('table', { name: 'Totals' });
  await expect(totals.getByRole('row', { name: /^Total/ })).toContainText('$1,506.23');
  await expect(totals.getByRole('row', { name: /GST/ })).toContainText('$71.73');
  await shotTop(page, 'quote-editor');

  await page.getByRole('button', { name: 'Send' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Q-000001' });
  await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeVisible();
  const link = await dialog.getByLabel('Customer link').inputValue();
  expect(link).toMatch(/\/p\/[\w-]{43}$/);
  await expect(dialog.getByRole('link', { name: 'Email' })).toHaveAttribute('href', /Q-000001/);
  await shot(page, 'quote-send-dialog');
  await page.keyboard.press('Escape');

  const customer = await context.newPage();
  await customer.goto(new URL(link).pathname);
  await expect(customer.getByText('Smith & Sons <Ltd>')).toBeVisible();
  await expect(customer.getByRole('table', { name: 'Option A totals' })).toContainText('$1,506.23');
  await expect(customer.getByRole('navigation')).toHaveCount(0); // no app chrome
  await shotTop(customer, 'portal');
  await customer.getByRole('button', { name: 'Accept quote' }).click();
  await expect(customer.getByText('Type your full name')).toBeVisible();
  await customer.getByLabel('Your full name').fill('Jo Smith');
  await customer.getByRole('button', { name: 'Accept quote' }).click();
  await expect(customer.getByText(/Accepted by Jo Smith on/)).toBeVisible();
  await shotTop(customer, 'portal-accepted');

  await page.reload();
  await expect(page.getByText('Accepted by Jo Smith', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'J-000001' }).click();
  await expect(page.getByText(/Accepted by Jo Smith: Q-000001/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
