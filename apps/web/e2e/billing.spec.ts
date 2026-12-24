import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

/** A call to the mock api from the page (the MSW worker answers it), as the SPA makes it. */
async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ([method, path, body]) => {
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('og_csrf='))
        ?.slice(8);
      const r = await fetch(`/api${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf ?? '' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!r.ok) throw new Error(`${method} ${path}: ${String(r.status)} ${await r.text()}`);
      return (r.status === 204 ? null : await r.json()) as T;
    },
    [method, path, body] as const,
  );
}
const shotTop = async (page: Page, name: string) => {
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await shot(page, name);
};

/** SYNTHETIC: Jo Smith accepted 1 × $1,234.50 + 2 × $100.00 with GST; the surcharge is on at 2.40%. */
async function acceptedJob(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const c = await api<{ id: string }>(page, 'POST', '/customers', {
    name: 'Jo Smith',
    type: 'residential',
    email: 'jo@example.com',
    phone: '+15550100123',
  });
  const job = await api<{ id: string }>(page, 'POST', '/jobs', {
    customerId: c.id,
    title: 'Ensuite shower',
  });
  let q = await api<{ id: string; version: number; revision: { options: { id: string }[] } }>(
    page,
    'POST',
    `/jobs/${job.id}/quotes`,
  );
  const [gst] = await api<{ id: string }[]>(page, 'GET', '/settings/tax-codes');
  const optionId = q.revision.options[0]?.id ?? '';
  for (const [description, cents, qty] of [
    ['Frameless shower, 3/8" clear', '123450', 1],
    ['Install, per hour', '10000', 2],
  ] as const)
    q = await api(page, 'POST', `/quote-options/${optionId}/lines`, {
      version: q.version,
      line: { kind: 'manual', description, qty, unitPrice: { cents }, taxCodeIds: [gst?.id] },
    });
  const sent = await api<{ portalUrl: string }>(page, 'POST', `/quotes/${q.id}/send`, {
    version: q.version,
  });
  await api(page, 'POST', `/portal/${sent.portalUrl.split('/p/')[1] ?? ''}/accept`, {
    optionId,
    name: 'Jo Smith',
  });
  const notice = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
  await api(page, 'PUT', '/settings/billing', {
    depositBp: 5000,
    invoiceTerms: 'Due on receipt. Thank you for your business.',
    presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
    surcharge: {
      enabled: true,
      rateBp: 240,
      noticeGivenOn: notice,
      attestNotified: true,
      attestNotQuebec: true,
    },
  });
  return job.id;
}

test('accepted job → Deposit 50% → Issue → Record payment → Partial; customer pays the rest by card with the surcharge shown; Void a second invoice → Credited', async ({
  page,
  context,
}) => {
  const jobId = await acceptedJob(page);
  await page.goto(`/jobs/${jobId}`);
  const panel = page.getByRole('region', { name: 'Invoices' });
  await panel.getByRole('button', { name: 'Deposit invoice' }).click();
  await expect(page.getByLabel('Percent of the accepted quote')).toHaveValue('50%');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Draft deposit' })).toBeVisible();
  await page.getByLabel('Email the customer').check();
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await expect(page.getByRole('heading', { name: 'Deposit INV-000001' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Invoice totals' })).toContainText('$753.11');

  await page.getByRole('button', { name: 'Record payment' }).click();
  const pay = page.getByRole('dialog', { name: 'Record a payment on INV-000001' });
  await pay.getByLabel('Amount').fill('300.00');
  await pay.getByRole('button', { name: 'Save payment' }).click();
  await expect(pay).toBeHidden();
  await expect(page.getByText('Partial', { exact: true })).toBeVisible();
  await expect(page.getByText('$453.11')).toBeVisible();
  await shotTop(page, 'invoice');

  await page.getByRole('button', { name: 'Customer link', exact: true }).click();
  const link = await page.getByRole('textbox', { name: 'Customer link' }).inputValue();
  expect(link).toMatch(/\/i\/[\w-]{43}$/);

  // A second invoice voided with a full credit note.
  await page.goto(`/jobs/${jobId}`);
  await panel.getByRole('button', { name: 'Progress invoice' }).click();
  await page.getByLabel('Percent of the accepted quote').fill('30');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await expect(page.getByRole('heading', { name: 'Progress invoice INV-000002' })).toBeVisible();
  await page.getByRole('button', { name: 'Void' }).click();
  const v = page.getByRole('dialog', { name: 'Void INV-000002' });
  await expect(v).toContainText('Issue a credit note for $451.87?');
  await v.getByRole('button', { name: 'Issue credit note' }).click();
  await expect(page.getByText('Credited', { exact: true })).toBeVisible();

  await page.goto('/invoices');
  const list = page.getByRole('table', { name: 'Invoices list' });
  await expect(list.getByRole('row')).toHaveCount(4);
  await expect(page.getByRole('button', { name: /Current/ })).toContainText('$453.11');
  await shotTop(page, 'invoices');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const customer = await context.newPage();
  await customer.goto(new URL(link).pathname);
  await expect(customer.getByRole('heading', { name: 'Deposit INV-000001' })).toBeVisible();
  await expect(customer.getByRole('navigation')).toHaveCount(0); // no app chrome
  await expect(customer.getByText('Credit card surcharge').first()).toBeVisible();
  await customer.getByRole('button', { name: 'Pay by card' }).click();
  await customer.getByLabel('Test card').selectOption('ctoken_mockcredit');
  await customer.getByRole('button', { name: 'Review payment' }).click();
  const breakdown = customer.getByRole('group', { name: 'Payment breakdown' });
  // floor(45311 × 2.40%) = 1087 ¢ (round down, never over the cap).
  await expect(breakdown).toContainText('$10.87');
  await expect(breakdown.getByRole('button', { name: 'Pay $463.98' })).toBeVisible();
  await shotTop(customer, 'pay');
  await breakdown.getByRole('button', { name: 'Pay $463.98' }).click();
  await expect(customer.getByText('Your payment was received.', { exact: false })).toBeVisible();
  expect(await customer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );

  await page.reload();
  await expect(list.getByRole('row', { name: /INV-000001/ })).toContainText('Paid');

  await page.goto(`/jobs/${jobId}`);
  const messages = page.getByRole('region', { name: 'Messages' });
  await messages.getByLabel('Subject').fill('Glass arrives Tuesday');
  await messages
    .getByLabel('Message', { exact: true })
    .fill('We will install on Wednesday morning.');
  await messages.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(messages.getByRole('listitem').first()).toContainText('Glass arrives Tuesday');
  await messages.scrollIntoViewIfNeeded();
  await shot(page, 'messages', 'mock', false);

  await page.goto('/settings?tab=billing');
  await expect(page.getByRole('region', { name: 'Card surcharge' })).toBeVisible();
  await shotTop(page, 'billing-settings');
  await page.goto('/settings?tab=messages');
  await expect(page.getByRole('region', { name: 'Message templates' })).toBeVisible();
  await shotTop(page, 'message-settings');
});

test('with no Stripe keys the customer page says how to pay otherwise', async ({
  page,
  context,
}) => {
  const jobId = await acceptedJob(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('og-mock-work') ?? '{}') as {
      integrations: { stripe: string | null };
    };
    db.integrations.stripe = null;
    localStorage.setItem('og-mock-work', JSON.stringify(db));
  });
  const draft = await api<{ id: string; version: number }>(
    page,
    'POST',
    `/jobs/${jobId}/invoices`,
    {
      kind: 'final',
    },
  );
  const { portalUrl } = await api<{ portalUrl: string }>(
    page,
    'POST',
    `/invoices/${draft.id}/issue`,
    {
      version: draft.version,
    },
  );
  const customer = await context.newPage();
  await customer.goto(new URL(portalUrl).pathname);
  await expect(
    customer.getByText('Online card payment isn’t available for this invoice.'),
  ).toBeVisible();
  await expect(customer.getByText(/contact Example Glass Co/)).toBeVisible();
  await expect(customer.getByRole('button', { name: 'Pay by card' })).toHaveCount(0);
  await shotTop(customer, 'pay-no-keys');
});
