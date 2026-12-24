import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { SYNTHETIC_REPORTS } from '@openglazier/contracts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 10 against the real api, Postgres views and Caddy: `seed-report-fixture` (the CLI, run twice)
 * loads the SYNTHETIC Q1 2025 dataset into an `America/Edmonton` instance, and every report equals
 * `SYNTHETIC_REPORTS`, which the api tests computed in `America/Regina`, so the period edges follow
 * the company zone. The pages show the same numbers, a downloaded CSV matches its table and defuses
 * formulas, and no tab scrolls the page sideways at 390 px. Runs last (project `reports`), so the
 * fixture never shows in the earlier specs' dashboards and aging.
 */
test.use({ storageState: OWNER_STATE });

const PERIOD = 'from=2025-01-01&to=2025-03-31';
const shot = (page: Page, name: string) => saveShot(page, name, 'real');
const table = (page: Page, name: string) => page.getByRole('table', { name, exact: true });
const row = (page: Page, name: string, text: string) =>
  table(page, name).getByRole('row', { name: new RegExp(text) });

async function report(page: Page, path: string): Promise<unknown> {
  const res = await page.request.get(`/api/reports/${path}`);
  expect(res.ok(), `${path}: ${String(res.status())}`).toBe(true);
  return res.json();
}

/** RFC 4180 rows (quoted fields may hold commas, quotes and line breaks), BOM stripped. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let [cell, line, quoted] = ['', [] as string[], false];
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"' && text.charAt(i + 1) === '"') [cell, i] = [cell + '"', i + 1];
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') [line, cell] = [[...line, cell], ''];
    else if (ch === '\r' && text.charAt(i + 1) === '\n') {
      rows.push([...line, cell]);
      [line, cell, i] = [[], '', i + 1];
    } else cell += ch;
  }
  return rows;
}

async function download(page: Page, button: string, filename: string): Promise<string> {
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const d = await file;
  expect(d.suggestedFilename()).toBe(filename);
  return readFile(await d.path(), 'utf8');
}

/** Every numeric CSV cell equals its table cell once `$`, `,` and `%` are dropped (`—` = empty, `−` = `-`). */
async function csvMatchesTable(t: Locator, csv: string) {
  const [header, ...data] = parseCsv(csv);
  const bodyRows = t.locator('tbody tr');
  await expect(bodyRows).toHaveCount(data.length);
  expect(await t.locator('thead th').allInnerTexts()).toEqual(header);
  for (const [i, cells] of data.entries()) {
    const shown = await bodyRows.nth(i).locator('td, th').allInnerTexts();
    expect(shown).toHaveLength(cells.length);
    cells.forEach((c, j) => {
      const s = (shown[j] ?? '').replace(/[$,%]/g, '').replace(/^—$/, '').replace('\u2212', '-'); // the screen's minus sign
      if (c === '' || /^-?\d+(\.\d+)?$/.test(c))
        expect(s, `${header?.[j] ?? ''} row ${String(i)}`).toBe(c);
    });
  }
}

/** The page itself never scrolls sideways; wide tables scroll inside their own container. */
const fits = async (page: Page, what: string) => {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `${what} scrolls sideways`,
  ).toBe(true);
};

// The image run has no database access from here, so the CLI cannot seed the fixture.
test.skip(Boolean(process.env['E2E_IMAGE']), 'seeds the fixture with the CLI');

test('P1–P8: the SYNTHETIC fixture loads once and every report equals the hand-computed answers', async ({
  page,
}) => {
  const seed = () =>
    execFileSync('node', ['../api/dist/cli.js', 'seed-report-fixture'], { encoding: 'utf8' });
  expect(seed()).toContain('SYNTHETIC report fixture loaded (Q1 2025).');
  expect(seed()).toContain('SYNTHETIC report fixture already loaded.');

  await page.goto('/');
  const company = (await (await page.request.get('/api/settings/company')).json()) as {
    timezone: string;
  };
  // The setup default; the api tests computed SYNTHETIC_REPORTS in America/Regina.
  expect(company.timezone).toBe('America/Edmonton');

  expect(await report(page, `jobs?${PERIOD}`)).toEqual(SYNTHETIC_REPORTS.jobs);
  expect(await report(page, `quotes?${PERIOD}`)).toEqual(SYNTHETIC_REPORTS.quotes);
  expect(await report(page, 'cash-flow?asOf=2025-03-31')).toEqual(SYNTHETIC_REPORTS.cashFlow);
  expect(await report(page, `suppliers?${PERIOD}`)).toEqual(SYNTHETIC_REPORTS.suppliers);
  expect(await report(page, `visits?${PERIOD}`)).toEqual(SYNTHETIC_REPORTS.visits);
  const { customers } = (await report(page, 'customers')) as {
    customers: { customerId: string }[];
  };
  // The fixture's own rows: earlier specs on this instance add SYNTHETIC customers too (phase11).
  const fixtureIds = new Set(SYNTHETIC_REPORTS.customers.map((c) => c.customerId));
  expect(customers.filter((c) => fixtureIds.has(c.customerId))).toEqual(
    SYNTHETIC_REPORTS.customers,
  );

  // Period edges are company-local days (Review Focus 1): SYN-Q1 accepted at local 01-10 23:30,
  // SYN-Q4 sent at local 01-31 23:30 (UTC already says the next day).
  const numbers = (r: unknown, key: 'jobs' | 'quotes') =>
    (r as Record<typeof key, { number: string }[]>)[key].map((x) => x.number);
  expect(numbers(await report(page, 'jobs?from=2025-01-01&to=2025-01-10'), 'jobs')).toEqual([
    'SYN-J1',
  ]);
  expect(numbers(await report(page, 'quotes?from=2025-01-01&to=2025-01-31'), 'quotes')).toEqual([
    'SYN-Q1',
    'SYN-Q4',
  ]);
  expect(numbers(await report(page, 'quotes?from=2025-02-01&to=2025-02-28'), 'quotes')).toEqual([
    'SYN-Q2',
    'SYN-Q5',
  ]);
});

test('P1/P4/P5/P2/P6/S10: each tab shows the SYNTHETIC numbers and its CSV matches the table', async ({
  page,
}) => {
  await page.goto(`/reports?${PERIOD}`);
  await expect(row(page, 'Jobs', 'SYN-J1')).toContainText('25.94%');
  await expect(row(page, 'Totals', 'Total')).toContainText('$4,300.00');
  await csvMatchesTable(
    table(page, 'Jobs'),
    await download(page, 'Export CSV: Jobs', 'jobs-2025-01-01-2025-03-31.csv'),
  );
  await shot(page, 'reports-jobs');

  await page.getByRole('tab', { name: 'Quotes' }).click();
  await expect(row(page, 'Forecast', 'Total')).toContainText('$2,220.00');
  await expect(row(page, 'Months', '2025-01')).toContainText('$1,050.00');
  await expect(row(page, 'Months', '2025-01')).toContainText('$25.20');
  const quotes = await download(page, 'Export CSV: Quotes', 'quotes-2025-01-01-2025-03-31.csv');
  // Review Focus 7: SYN-Q4's lost reason cannot run as a formula.
  expect(quotes).toContain('"\'=HYPERLINK(""https://example.com"",""Price"")"');
  await csvMatchesTable(table(page, 'Quotes'), quotes);
  await csvMatchesTable(
    table(page, 'Months'),
    await download(page, 'Export CSV: Months', 'quote-months-2025-01-01-2025-03-31.csv'),
  );
  await shot(page, 'reports-quotes');

  await page.goto('/reports?tab=cash-flow&asOf=2025-03-31');
  await expect(row(page, 'Cash flow', 'Overdue')).toContainText('$200.00');
  await expect(row(page, 'Cash flow', 'Week of 2025-04-07')).toContainText('$1,575.00');
  await csvMatchesTable(
    table(page, 'Cash flow'),
    await download(page, 'Export CSV: Cash flow', 'cash-flow-2025-03-31.csv'),
  );
  await shot(page, 'reports-cash-flow');

  await page.getByRole('tab', { name: 'Customers' }).click();
  await expect(row(page, 'Customers', 'SYNTHETIC Foothills Builders')).toContainText('66.67%');
  await expect(row(page, 'Customers', 'SYNTHETIC Jo Example')).toContainText('$200.00');
  await expect(row(page, 'Customers', 'SYNTHETIC Bow Dental')).toContainText('Prospect');

  await page.goto(`/reports?tab=suppliers&${PERIOD}`);
  await expect(row(page, 'Suppliers', 'SYNTHETIC Glass Co')).toContainText('33.33%');
  await expect(row(page, 'Suppliers', 'SYNTHETIC Hardware Supply')).toContainText('100.00%');
  await csvMatchesTable(
    table(page, 'Suppliers'),
    await download(page, 'Export CSV: Suppliers', 'suppliers-2025-01-01-2025-03-31.csv'),
  );

  await page.getByRole('tab', { name: 'Visits' }).click();
  await expect(table(page, 'Visit totals')).toContainText('420');
  await expect(table(page, 'Visit totals')).toContainText('445');
  await csvMatchesTable(
    table(page, 'Visits'),
    await download(page, 'Export CSV: Visits', 'visits-2025-01-01-2025-03-31.csv'),
  );

  // P7: a list page's CSV (the customers list, up to 50 rows).
  await page.goto('/customers');
  const list = await download(page, 'Export CSV', 'customers.csv');
  expect(list.startsWith('\uFEFFName,Type,Phone,Email\r\n')).toBe(true);
  expect(list).toContain('SYNTHETIC Foothills Builders,builder,');
});

test('no report tab scrolls the page sideways at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ['jobs', 'quotes', 'cash-flow', 'customers', 'suppliers', 'visits']) {
    await page.goto(`/reports?tab=${tab}&${PERIOD}&asOf=2025-03-31`);
    await expect(page.getByRole('tabpanel').getByRole('table').first()).toBeVisible();
    await expect(page.getByRole('tabpanel')).toContainText('SYN');
    await fits(page, tab);
    await shot(page, `reports-${tab}`);
  }
});
