import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 11 against the real api, Postgres, Caddy and Chromium: a SYNTHETIC hinge with a reorder
 * point shows on the Low stock card; a stock PO with its SKU picked in the form, received in full,
 * adds 4 once (a replayed receive adds nothing); "Use from stock" on a job takes 4 off with a diary
 * line; then an accepted quote → deposit → manual e-Transfer today appears in the accountant export
 * for today, which ties, and whose CSV and PDF links download; a payment dated before its invoice
 * is refused. Runs after phase1.spec.ts as its signed-in owner, on a shared instance, so the export
 * may also hold other specs' documents of today: it asserts ties and its own rows only.
 */
test.use({ storageState: OWNER_STATE });

const SKU = 'SYN-E2E-HINGE';
const shot = (page: Page, name: string) => saveShot(page, name, 'real');
const csrfOf = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';

async function api<T>(page: Page, method: string, path: string, body?: unknown) {
  const res = await page.request.fetch(`/api${path}`, {
    method,
    headers: { 'x-csrf-token': await csrfOf(page) },
    ...(body === undefined ? {} : { data: body }),
  });
  if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}
interface Row {
  id: string;
  version: number;
}
const onHand = async (page: Page) =>
  (await api<{ sku: string; onHand: number }[]>(page, 'GET', '/catalog/hardware')).find(
    (h) => h.sku === SKU,
  )?.onHand;
const lowStock = async (page: Page) => {
  await page.goto('/');
  return page.getByRole('region', { name: 'Low stock' });
};
async function pick(
  page: Page,
  label: string,
  option: RegExp,
  scope: Locator = page.locator('body'),
) {
  await scope.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).first().click();
}

/** SYNTHETIC: 1 × $1,234.50 + 2 × $100.00, GST 5%: a $1,506.23 quote, accepted on its portal. */
async function acceptedJob(page: Page) {
  const c = await api<Row>(page, 'POST', '/customers', {
    name: 'SYNTHETIC Stock Customer',
    type: 'residential',
    email: `stock-${randomUUID().slice(0, 8)}@example.com`,
  });
  const job = await api<Row>(page, 'POST', '/jobs', { customerId: c.id, title: 'Stock shower' });
  let q = await api<Row & { revision: { options: { id: string }[] } }>(
    page,
    'POST',
    `/jobs/${job.id}/quotes`,
  );
  const codes = await api<{ id: string; code: string }[]>(page, 'GET', '/settings/tax-codes');
  const gst = codes.find((t) => t.code === 'GST')?.id ?? '';
  const optionId = q.revision.options[0]?.id ?? '';
  for (const [description, cents, qty] of [
    ['Frameless shower, 3/8" clear', '123450', 1],
    ['Install, per hour', '10000', 2],
  ] as const)
    q = await api(page, 'POST', `/quote-options/${optionId}/lines`, {
      version: q.version,
      line: { kind: 'manual', description, qty, unitPrice: { cents }, taxCodeIds: [gst] },
    });
  const sent = await api<{ portalUrl: string }>(page, 'POST', `/quotes/${q.id}/send`, {
    version: q.version,
  });
  await api(page, 'POST', `/portal/${sent.portalUrl.split('/p/')[1] ?? ''}/accept`, {
    optionId,
    name: 'SYNTHETIC Stock Customer',
  });
  return job.id;
}
const issued = async (page: Page, jobId: string, body: object) => {
  const d = await api<Row>(page, 'POST', `/jobs/${jobId}/invoices`, body);
  return (
    await api<{ invoice: Row & { number: string } }>(page, 'POST', `/invoices/${d.id}/issue`, {
      version: d.version,
    })
  ).invoice;
};

test('A8 stock: reorder point → Low stock card; a received PO adds once; Use from stock takes off with a diary line', async ({
  page,
}) => {
  await test.step('catalogue: the hinge, on hand 1, reorder at 2 → the Low stock card lists it', async () => {
    await page.goto('/catalog?tab=hardware');
    await page.getByLabel('SKU').fill(SKU);
    await page.getByLabel('Name').fill('SYNTHETIC e2e hinge');
    await page.getByRole('button', { name: 'Add hardware' }).click();
    await page.getByRole('button', { name: `Stock of ${SKU}` }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('On hand').fill('1');
    await dialog.getByLabel('Reorder at').fill('2');
    await dialog.getByRole('button', { name: 'Save stock' }).click();
    await expect(dialog).toBeHidden();
    await expect(await lowStock(page)).toContainText(`${SKU} · SYNTHETIC e2e hinge`);
    await expect(page.getByRole('region', { name: 'Low stock' })).toContainText(
      'On hand 1 · reorder at 2',
    );
  });

  let poId = '';
  await test.step('a stock PO for 4, SKU picked in the form, sent and received in full → 5', async () => {
    await page.goto('/purchase-orders');
    await pick(page, 'Supplier for a stock order', /SAMPLE/);
    await page.getByRole('button', { name: 'New stock order' }).click();
    await expect(page).toHaveURL(/\/purchase-orders\/[0-9a-f-]{36}$/);
    poId = page.url().split('/').at(-1) ?? '';
    await pick(page, 'Catalogue SKU', new RegExp(`^${SKU}`));
    await page.getByLabel('Qty', { exact: true }).fill('4');
    await page.getByLabel('Unit cost').fill('12.50');
    await page.getByRole('button', { name: 'Add line' }).click();
    await expect(page.getByText(`SKU ${SKU}`)).toBeVisible();
    for (const box of [
      'I checked the drawings and cut sizes',
      'No size on this order comes from an approximate measure',
      'I checked every quantity',
    ])
      await page.getByRole('checkbox', { name: box }).check();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /^Receive PO-/ });
    await dialog.getByRole('button', { name: 'Receive all' }).click();
    await dialog.getByRole('button', { name: 'Save receipt' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('received', { exact: true })).toBeVisible();
    expect(await onHand(page)).toBe(5);
    await expect(await lowStock(page)).not.toContainText(SKU);
  });

  await test.step('the same receive again (a second tab, its old version) adds nothing', async () => {
    const po = await api<Row & { lines: { id: string; qty: number }[] }>(
      page,
      'GET',
      `/purchase-orders/${poId}`,
    );
    const lines = po.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty }));
    await api(page, 'POST', `/purchase-orders/${poId}/receive`, { version: po.version - 1, lines });
    expect(await onHand(page)).toBe(5);
  });

  await test.step('Use from stock 4 on a job → 1 left, a diary line, the card lists it again', async () => {
    const job = await api<Row>(page, 'POST', '/jobs', {
      customerId: (
        await api<Row>(page, 'POST', '/customers', { name: 'SYNTHETIC Jo', type: 'residential' })
      ).id,
      title: 'Hinge swap',
    });
    await page.goto(`/jobs/${job.id}`);
    const panel = page.getByRole('region', { name: 'Use from stock' });
    await pick(page, 'Item', new RegExp(`^${SKU} · SYNTHETIC e2e hinge \\(on hand 5\\)`), panel);
    await panel.getByLabel('Quantity').fill('4');
    await panel.getByRole('button', { name: 'Use', exact: true }).click();
    await expect(
      page.getByText(`Used from stock: 4 × ${SKU} SYNTHETIC e2e hinge (1 left)`),
    ).toBeVisible();
    await shot(page, 'use-from-stock');
    expect(await onHand(page)).toBe(1);
    await expect(await lowStock(page)).toContainText('On hand 1 · reorder at 2');
    await shot(page, 'low-stock-card');
  });
});

test('I13: a deposit paid today is in today’s accountant export, which ties; its CSV and PDF download; a payment before its invoice is refused', async ({
  page,
}) => {
  const jobId = await acceptedJob(page);
  const deposit = await issued(page, jobId, { kind: 'deposit', percentBp: 5000 });
  const { timezone } = await api<{ timezone: string }>(page, 'GET', '/settings/company');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format();

  await page.goto(`/invoices/${deposit.id}`);
  await page.getByRole('button', { name: 'Record payment' }).click();
  let dialog = page.getByRole('dialog', { name: `Record a payment on ${deposit.number}` });
  await dialog.getByLabel('Method').selectOption('etransfer');
  await dialog.getByLabel('Amount').fill('753.11');
  await dialog.getByLabel('Received on').fill(today);
  await dialog.getByRole('button', { name: 'Save payment' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/invoices');
  await page.getByRole('link', { name: 'Accountant export' }).click();
  await page.getByLabel('From', { exact: true }).fill(today);
  await page.getByLabel('To', { exact: true }).fill(today);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByText(`${today} to ${today}`)).toBeVisible();
  await expect(page.getByText('Ties to the ledger')).toBeVisible();
  await expect(page.getByText(/^Invoices: /)).toContainText(deposit.number);
  await shot(page, 'accountant-export');

  const get = async (name: string) => {
    const href = (await page.getByRole('link', { name }).getAttribute('href')) ?? '';
    expect(href).toContain(`from=${today}&to=${today}`);
    return page.request.get(href);
  };
  const invoices = await (await get('Invoices CSV')).text();
  expect(invoices).toMatch(new RegExp(`${deposit.number},Deposit,.*,717\\.25,35\\.86,753\\.11`));
  const payments = await (await get('Payments CSV')).text();
  expect(payments).toMatch(
    new RegExp(`${today},Payment,${deposit.number},.*,753\\.11,0\\.00,753\\.11`),
  );
  const pdf = await get('PDF');
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect((await pdf.body()).subarray(0, 5).toString('latin1')).toBe('%PDF-');

  const progress = await issued(page, jobId, { kind: 'progress', percentBp: 3000 });
  await page.goto(`/invoices/${progress.id}`);
  await page.getByRole('button', { name: 'Record payment' }).click();
  dialog = page.getByRole('dialog', { name: `Record a payment on ${progress.number}` });
  await dialog.getByLabel('Amount').fill('100.00');
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  await dialog.getByLabel('Received on').fill(yesterday);
  await dialog.getByRole('button', { name: 'Save payment' }).click();
  await expect(dialog.getByText(/Not before the invoice date/)).toBeVisible();
});
