import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 6 against the real api, real Caddy and real Chromium (PDF): an entrance design saved with
 * the browser's hash → a job with an accepted quote for it → a PO from that quote → a stale line
 * refuses send → refresh, self-check, send, acknowledge, receive all → Awaiting install → an install
 * work order issued and completed → the dashboard cards; the PO and WO PDFs. Runs after
 * phase1.spec.ts, as its signed-in owner; e2e-real.sh loads the SAMPLE catalogue (Prairie Glass).
 */
test.use({ storageState: OWNER_STATE });

const shot = (page: Page, name: string) => saveShot(page, name, 'real');
const shotTop = async (page: Page, name: string) => {
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await shot(page, name);
};

/** Every page's text, as in phase5.spec.ts. */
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

const csrfOf = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';

/** The owner's api, with the CSRF header the real api wants on writes. */
async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const res = await page.request.fetch(`/api${path}`, {
    method,
    headers: { 'x-csrf-token': await csrfOf(page) },
    ...(body === undefined ? {} : { data: body }),
  });
  if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
  return (await res.json()) as T;
}

/** The PDF a "Download PDF" link opens in a new tab, rendered by the api's Chromium. */
async function pdfFrom(page: Page, name: string, link: Locator): Promise<Buffer> {
  await expect(link).toHaveAttribute('target', '_blank');
  // shortcut: fetch the link's href; headless Chromium downloads an inline PDF from a popup
  // before a listener on the new tab can see it.
  const res = await page.request.get((await link.getAttribute('href')) ?? '');
  expect([res.status(), res.headers()['content-type']]).toEqual([200, 'application/pdf']);
  const bytes = await res.body();
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  const dir = process.env['OG_SHOTS'];
  if (dir) await writeFile(join(dir, `real-${name}.pdf`), bytes);
  return bytes;
}

const stranger = async (browser: Browser) =>
  (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();

interface Row {
  id: string;
  version: number;
}
interface Design extends Row {
  resultHash: string;
  input: Record<string, unknown>;
}

const cutRows = (page: Page) =>
  page.getByRole('table', { name: 'Cut list' }).getByRole('row').filter({ hasNotText: 'Width' });

let designId = '';

test('an entrance design saved through the real api keeps the browser’s hash', async ({ page }) => {
  await page.goto('/designs/entrance?template=door-2-sidelites-transom');
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 });
  await expect(cutRows(page)).toHaveText([
    /^s1 \(fixed\)29 3\/4"107 3\/4"/,
    /^d1 \(door\)36"83 9\/16"/,
    /^s2 \(fixed\)29 3\/4"107 3\/4"/,
    /^transom \(transom\)36"23 7\/8"/,
  ]);
  await page.getByLabel('Design name').fill('Lobby entrance');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/designs\/entrance\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  // clientHashMatches: the api's solve of the input gives the hash the browser sent.
  await expect(page.getByText(/Developer warning/)).toHaveCount(0);
  designId = page.url().split('/').at(-1) ?? '';
  const stored = await api<Design>(page, 'GET', `/designs/${designId}`);
  await expect(page.getByTestId('result-hash')).toHaveText(stored.resultHash);
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await shot(page, 'entrance-saved');
});

test('job → PO from the accepted quote → stale line refused → send → receive all → Awaiting install → work order → dashboard; PO and WO PDFs', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  expect(designId, 'the entrance test above saves the design').not.toBe('');

  let jobId = '';
  let jobLabel = '';
  await test.step('a customer’s job with the entrance design, quoted and accepted', async () => {
    const c = await api<Row>(page, 'POST', '/customers', {
      name: 'Lobby Holdings',
      type: 'commercial',
    });
    const job = await api<Row & { number: string }>(page, 'POST', '/jobs', {
      customerId: c.id,
      title: 'Lobby entrance',
    });
    jobId = job.id;
    jobLabel = `${job.number} · Lobby entrance`;
    const item = await api<Row>(page, 'POST', `/jobs/${job.id}/items`, {
      description: 'Lobby entrance',
      designId,
    });
    const q = await api<Row & { revision: { options: Row[] } }>(
      page,
      'POST',
      `/jobs/${job.id}/quotes`,
    );
    const optionId = q.revision.options[0]?.id ?? '';
    const lined = await api<Row>(page, 'POST', `/quote-options/${optionId}/lines`, {
      version: q.version,
      line: { kind: 'item', jobItemId: item.id },
    });
    const { portalUrl } = await api<{ portalUrl: string }>(page, 'POST', `/quotes/${q.id}/send`, {
      version: lined.version,
    });
    const customer = await stranger(browser);
    await customer.goto(new URL(portalUrl).pathname);
    await customer.getByLabel('Your full name').fill('Lee Lobby');
    await customer.getByRole('button', { name: 'Accept quote' }).click();
    await expect(customer.getByText(/Accepted by Lee Lobby/)).toBeVisible();
    await customer.context().close();
  });

  let poId = '';
  await test.step('New PO on the job page from the SAMPLE glass supplier', async () => {
    await page.goto(`/jobs/${jobId}`);
    await expect(page.getByText('Accepted', { exact: true })).toBeVisible();
    const orders = page.getByRole('region', { name: 'Purchase orders' });
    await orders.getByLabel('Supplier').click();
    await page.getByRole('option', { name: /Prairie Glass/ }).click();
    await orders.getByRole('button', { name: 'New PO' }).click();
    await expect(page).toHaveURL(/\/purchase-orders\/[0-9a-f-]{36}$/);
    poId = page.url().split('/').at(-1) ?? '';
    await expect(page.getByRole('heading', { name: /^PO-\d{6} · SAMPLE/ })).toBeVisible();
    await expect(page.getByLabel(/^Description of s1 /)).toHaveValue(/29 3\/4"/);
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  const tick = async () => {
    for (const box of [
      'I checked the drawings and cut sizes',
      'No size on this order comes from an approximate measure',
      'I checked every quantity',
    ]) {
      await page.getByRole('checkbox', { name: box }).check();
      await expect(page.getByRole('checkbox', { name: box })).toBeChecked();
    }
    await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();
  };

  await test.step('the api refuses send without the self-check, whatever the button shows', async () => {
    const po = await api<Row>(page, 'GET', `/purchase-orders/${poId}`);
    const res = await page.request.post(`/api/purchase-orders/${poId}/send`, {
      headers: { 'x-csrf-token': await csrfOf(page) },
      data: { version: po.version },
    });
    const body = (await res.json()) as { code?: string };
    expect([res.status(), body.code]).toEqual([422, 'PO_SELF_CHECK_INCOMPLETE']);
  });

  await test.step('the design changes after the lines were added: send is refused, refresh re-pins', async () => {
    const d = await api<Design>(page, 'GET', `/designs/${designId}`);
    // Pencil edges: same cut sizes, a new resultHash.
    await api(page, 'PUT', `/designs/${designId}`, {
      version: d.version,
      input: { ...d.input, edgework: 'pencil' },
    });
    await page.reload();
    await expect(page.getByText('Design changed — refresh').first()).toBeVisible();
    await tick();
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText(/changed after its line was added/)).toBeVisible();
    await shotTop(page, 'po-stale');
    expect((await api<{ status: string }>(page, 'GET', `/purchase-orders/${poId}`)).status).toBe(
      'DRAFT',
    );
    const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
    for (let n = await refresh.count(); n > 0; n--) {
      await refresh.first().click();
      await expect(refresh).toHaveCount(n - 1);
    }
    await expect(page.getByText('Design changed — refresh')).toHaveCount(0);
  });

  let total = '';
  await test.step('tick the three boxes again (refresh cleared them) and send', async () => {
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
    await tick();
    await shotTop(page, 'po-draft');
    total = /\$[\d,]+\.\d\d/.exec(await page.getByText(/^Total \$/).innerText())?.[0] ?? '';
    expect(total).toMatch(/^\$[\d,]+\.\d\d$/);
    expect(total).not.toBe('$0.00');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText('sent', { exact: true })).toBeVisible();
  });

  await test.step('acknowledge, then receive all', async () => {
    await page.getByRole('button', { name: 'Acknowledge' }).click();
    await expect(page.getByText('acknowledged', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /^Receive PO-/ });
    await dialog.getByRole('button', { name: 'Receive all' }).click();
    await dialog.getByRole('button', { name: 'Save receipt' }).click();
    await expect(page.getByText('received', { exact: true })).toBeVisible();
    await shotTop(page, 'po-received');
  });

  await test.step('the PO PDF (real Chromium) carries the PO total; the DXF has the 4 cut outlines', async () => {
    const pdf = await pdfFrom(page, 'po', page.getByRole('link', { name: 'Download PDF' }));
    const text = await pdfText(new Uint8Array(pdf));
    expect(text).toContain(total);
    expect(text).toContain(jobLabel.split(' · ')[0] ?? '');
    expect(text).toContain('29 3/4" × 107 3/4"');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download DXF' }).click(),
    ]);
    const dxf = await readFile(await download.path(), 'utf8');
    expect(dxf).toContain('SECTION');
    expect(dxf.match(/LWPOLYLINE\r?\n\s*8\r?\nCUT\r?\n/g)).toHaveLength(4);
  });

  await test.step('the job reads Awaiting install and the dashboard lists it ready to install', async () => {
    await page.getByRole('link', { name: /^J-\d{6}$/ }).click();
    await expect(page.getByText('Awaiting install', { exact: true })).toBeVisible();
    await page.goto('/');
    const ready = page.getByRole('region', { name: 'Ready to install' });
    await expect(ready.getByRole('link', { name: jobLabel })).toBeVisible();
    await shotTop(page, 'dashboard-install-ready');
  });

  await test.step('an install work order: issue, the installation report PDF, complete', async () => {
    await page.goto(`/jobs/${jobId}`);
    const wos = page.getByRole('region', { name: 'Work orders' });
    await wos.getByRole('combobox', { name: 'Kind' }).click();
    await page.getByRole('option', { name: 'Install' }).click();
    await wos.getByRole('button', { name: 'New work order' }).click();
    await expect(wos.getByText('draft', { exact: true })).toBeVisible();
    await wos.getByRole('button', { name: 'Issue' }).click();
    await expect(wos.getByText('issued', { exact: true })).toBeVisible();
    const pdf = await pdfFrom(
      page,
      'wo',
      wos.getByRole('link', { name: 'Installation report (PDF)' }),
    );
    const text = await pdfText(new Uint8Array(pdf));
    for (const size of ['29 3/4"', '107 3/4"', '36"', '83 9/16"', '23 7/8"']) {
      expect(text).toContain(size);
    }
    await wos.getByRole('button', { name: 'Complete' }).click();
    await expect(wos.getByText('completed', { exact: true })).toBeVisible();
    await expect(page.getByText('Awaiting invoice', { exact: true })).toBeVisible();
    await shotTop(page, 'job-workflow');
  });

  await test.step('the dashboard moves the job from ready-to-install to ready-to-invoice', async () => {
    await page.goto('/');
    await expect(
      page.getByRole('region', { name: 'Ready to invoice' }).getByRole('link', { name: jobLabel }),
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Ready to install' }).getByRole('link', { name: jobLabel }),
    ).toHaveCount(0);
    await shotTop(page, 'dashboard-cards');
  });
});
