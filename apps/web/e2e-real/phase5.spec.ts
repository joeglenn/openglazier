import { expect, test, type Browser, type Page, type Response } from '@playwright/test';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 5a against the real api, real Caddy and real Chromium (PDF): customer → job → quote from a
 * saved shower design → send → the portal link in fresh contexts → accept. Runs after phase1.spec.ts,
 * as its signed-in owner (TOTP on); e2e-real.sh loads the SAMPLE catalogue that prices the design.
 */
test.use({ storageState: OWNER_STATE });

const shot = (page: Page, name: string) => saveShot(page, name, 'real');
// 1x1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Every page's text, as in apps/api's pdf-text.test-support.ts (apps never import each other). */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const task = getDocument({ data: bytes, verbosity: VerbosityLevel.ERRORS });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
    }
    return pages.join(' ');
  } finally {
    await task.destroy();
  }
}

/** Every object key in a JSON value, at any depth. */
function keys(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(keys);
  if (v === null || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]);
}

/** The customer must never see what the glass cost or the margin (spec §6, plan Global Constraints). */
async function expectNoCost(res: Response) {
  const found = keys(await res.json()).filter((k) => /cost|margin/i.test(k));
  expect(found, res.url()).toEqual([]);
}

/** A browser with no owner cookies (the runner applies `test.use` to `browser.newContext()` too). */
const stranger = async (browser: Browser) =>
  (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();

const portalAnswer = (page: Page, method: string) =>
  page.waitForResponse((r) => r.url().includes('/api/portal/') && r.request().method() === method);

test('a quote from a saved shower design: send, open the link, accept, PDF', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await test.step('a saved shower design', async () => {
    await page.goto('/designs/shower?template=door-panel');
    await page.getByLabel('Design name').fill('Smith ensuite');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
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
  let id = '';
  let total = '';
  await test.step('quote with the design line (pinned hash) and send', async () => {
    await page.getByRole('button', { name: 'New quote' }).click();
    await page.getByRole('combobox', { name: 'Job item' }).click();
    await page.getByRole('option', { name: 'Smith ensuite' }).click();
    await page.getByRole('button', { name: 'Add item line' }).click();
    await expect(page.getByLabel('Description of Smith ensuite')).toBeVisible();
    const totalRow = page
      .getByRole('table', { name: 'Totals' })
      .getByRole('row', { name: /^Total/ });
    await expect(totalRow).toContainText(/\$[\d,]+\.\d\d/);
    // e2e-real.sh seeds SAMPLE suppliers only, so the quote warns its prices are made up.
    await expect(page.getByRole('alert', { name: 'SAMPLE prices in this option' })).toBeVisible();
    total = /\$[\d,]+\.\d\d/.exec(await totalRow.innerText())?.[0] ?? '';
    id = page.url().split('/quotes/')[1] ?? '';
    await page.evaluate(() => {
      scrollTo(0, 0);
    });
    await shot(page, 'quote-editor');
    await page.getByRole('button', { name: 'Send' }).click();
    link = await page.getByRole('dialog').getByLabel('Customer link').inputValue();
    expect(link).toMatch(/\/p\/[\w-]{43}$/);
    await shot(page, 'quote-sent');
    await page.keyboard.press('Escape');
  });

  const status = async () =>
    ((await (await page.request.get(`/api/quotes/${id}`)).json()) as { status: string }).status;
  expect(await status()).toBe('SENT');

  const first = await stranger(browser);
  const second = await stranger(browser);
  await test.step('the customer opens the link: VIEWED, and no cost or margin in the answer', async () => {
    const viewed = portalAnswer(first, 'GET');
    await first.goto(new URL(link).pathname);
    await expectNoCost(await viewed);
    await expect(first.getByText('Smith & Sons <Ltd>')).toBeVisible();
    await expect(first.getByRole('table', { name: 'Option A totals' })).toContainText(total);
    expect(await status()).toBe('VIEWED');
    // A second tab or device, open before the first accept.
    await second.goto(new URL(link).pathname);
    await expect(second.getByRole('button', { name: 'Accept quote' })).toBeVisible();
  });

  await test.step('accept; a second accept from another browser is refused', async () => {
    await first.getByLabel('Your full name').fill('Jo Smith');
    const accepted = portalAnswer(first, 'POST');
    await first.getByRole('button', { name: 'Accept quote' }).click();
    await expectNoCost(await accepted);
    await expect(first.getByText(/Accepted by Jo Smith/)).toBeVisible();
    await shot(first, 'portal-accepted');

    await second.getByLabel('Your full name').fill('Someone Else');
    const refused = portalAnswer(second, 'POST');
    await second.getByRole('button', { name: 'Accept quote' }).click();
    expect((await refused).status()).toBe(409);
    await expect(second.getByText(/already accepted/i)).toBeVisible();
    await expect(second.getByRole('button', { name: 'Accept quote' })).toHaveCount(0);
    await shot(second, 'portal-already-accepted');
    expect(await status()).toBe('ACCEPTED');
  });

  await test.step('the quote PDF (real Chromium) carries the customer and the total', async () => {
    const owner = await page.request.get(`/api/quotes/${id}/pdf`);
    expect([owner.status(), owner.headers()['content-type']]).toEqual([200, 'application/pdf']);
    const portal = await first.request.get(
      new URL(link).pathname.replace('/p/', '/api/portal/') + '/pdf',
    );
    expect([portal.status(), portal.headers()['content-type']]).toEqual([200, 'application/pdf']);
    for (const res of [owner, portal]) {
      const body = await res.body();
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');
      const text = await pdfText(new Uint8Array(body));
      expect(text).toContain('Smith & Sons <Ltd>');
      expect(text).toContain(total);
    }
  });

  await test.step('the job diary shows the acceptance', async () => {
    await page.goto(`/quotes/${id}`);
    await page.getByRole('link', { name: /^J-/ }).click();
    await expect(page.getByText(/Accepted by Jo Smith/).first()).toBeVisible();
  });
});

test('the public enquiry form makes a lead that converts to a job', async ({ page, browser }) => {
  const visitor = await stranger(browser);
  await visitor.goto('/enquire');
  await visitor.getByLabel('Message').fill('A mirror for the hall');
  await visitor.getByLabel(/^Your name/).fill('Pat Lee');
  await visitor.getByLabel('Phone').fill('+14035550100');
  await visitor.locator('input[type=file]').setInputFiles({
    name: 'hall.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await visitor.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(visitor.getByRole('heading', { name: 'Thank you' })).toBeVisible();

  await page.goto('/leads');
  const row = page.getByRole('row', { name: /Pat Lee/ });
  await expect(row).toContainText('1 photo(s)');
  await row.getByRole('button', { name: 'Convert' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Convert to a job' }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: /^J-\d{6} · .* for Pat Lee$/ })).toBeVisible();
});
