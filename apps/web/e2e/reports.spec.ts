import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

const PERIOD = 'from=2025-01-01&to=2025-03-31';
const row = (page: Page, table: string, text: string) =>
  page
    .getByRole('table', { name: table, exact: true })
    .getByRole('row', { name: new RegExp(text) });
const fits = async (page: Page, what: string) => {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `${what} scrolls sideways`,
  ).toBe(true);
};

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

test('P1/P4/P5: each report shows the SYNTHETIC answers and never scrolls the page sideways', async ({
  page,
}) => {
  await page.goto(`/reports?${PERIOD}`);
  await expect(row(page, 'Jobs', 'SYN-J1')).toContainText('25.94%');
  await expect(row(page, 'Totals', 'Total')).toContainText('$4,300.00');
  await fits(page, 'jobs');
  await shot(page, 'reports-jobs');

  await page.getByRole('tab', { name: 'Quotes' }).click();
  await expect(row(page, 'Forecast', 'Total')).toContainText('$2,220.00');
  await expect(row(page, 'Months', '2025-01')).toContainText('$25.20');
  await fits(page, 'quotes');
  await shot(page, 'reports-quotes');

  await page.goto('/reports?tab=cash-flow&asOf=2025-03-31');
  await expect(row(page, 'Cash flow', 'Overdue')).toContainText('$200.00');
  await expect(row(page, 'Cash flow', 'Week of 2025-04-07')).toContainText('$1,575.00');
  await fits(page, 'cash flow');
  await shot(page, 'reports-cash-flow');

  await page.getByRole('tab', { name: 'Customers' }).click();
  await expect(row(page, 'Customers', 'SYNTHETIC Foothills Builders')).toContainText('66.67%');
  await fits(page, 'customers');
  await shot(page, 'reports-customers');

  await page.goto(`/reports?tab=suppliers&${PERIOD}`);
  await expect(row(page, 'Suppliers', 'SYNTHETIC Glass Co')).toContainText('33.33%');
  await fits(page, 'suppliers');
  await shot(page, 'reports-suppliers');

  await page.getByRole('tab', { name: 'Visits' }).click();
  await expect(page.getByRole('table', { name: 'Visit totals' })).toContainText('420');
  await expect(page.getByRole('table', { name: 'Visit totals' })).toContainText('445');
  await fits(page, 'visits');
  await shot(page, 'reports-visits');
});

test('P7: the Quotes CSV has its header and a defused formula cell', async ({ page }) => {
  await page.goto(`/reports?tab=quotes&${PERIOD}`);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV: Quotes', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('quotes-2025-01-01-2025-03-31.csv');
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv.split('\r\n')[0]).toBe(
    '\uFEFFQuote,Job,Customer,Type,Source,Status,Sent,Accepted,Value,Lost reason,Enquiry → sent (days),Sent → accepted (days)',
  );
  expect(csv).toContain('"\'=HYPERLINK(""https://example.com"",""Price"")"');
});
