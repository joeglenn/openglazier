import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 9 against the real api, Postgres, Caddy, Chromium (PDFs) and Mailpit (real SMTP that never
 * leaves the compose network): an accepted quote → deposit invoice → issue with email → Mailpit has
 * it with the PDF → its link opens the customer page, which says card payment is off (no Stripe
 * keys); quote and invoice links do not cross; a manual payment mails a receipt; deposit, progress
 * and final invoices tie to the quote to the cent and the job reaches PAID; Void issues a credit
 * note; the reminder sweep (the CLI, run twice) mails one overdue reminder and none to an opted-out
 * customer, and aging shows the balance. Runs after phase1.spec.ts as its signed-in owner.
 *
 * Card payments are not exercised here: no Stripe keys exist (see the skipped test at the end).
 */
test.use({ storageState: OWNER_STATE });

const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://127.0.0.1:8025';
const shot = (page: Page, name: string) => saveShot(page, name, 'real');
const csrfOf = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';

async function api<T>(page: Page, method: string, path: string, body?: unknown, key?: string) {
  const res = await page.request.fetch(`/api${path}`, {
    method,
    headers: {
      'x-csrf-token': await csrfOf(page),
      ...(key === undefined ? {} : { 'idempotency-key': key }),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

const stranger = async (browser: Browser) =>
  (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();

interface Row {
  id: string;
  version: number;
}
interface Invoice extends Row {
  number: string | null;
  status: string;
  overdue: boolean;
  lines: unknown[];
  totals: { total: { cents: string } };
  balance: { cents: string };
}
interface Mail {
  ID: string;
  Subject: string;
  Attachments: number;
}

/** What Mailpit caught for `to`. */
async function inbox(request: APIRequestContext, to: string): Promise<Mail[]> {
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { messages: Mail[] }).messages;
}
/** Waits for `n` messages to `to` (the email worker sends after the commit). */
async function mailFor(request: APIRequestContext, to: string, n: number): Promise<Mail[]> {
  await expect.poll(async () => (await inbox(request, to)).length, { timeout: 30_000 }).toBe(n);
  return inbox(request, to);
}
async function message(request: APIRequestContext, id: string) {
  return (await (await request.get(`${MAILPIT}/api/v1/message/${id}`)).json()) as {
    Text: string;
    Attachments: { FileName: string; ContentType: string }[];
  };
}

/** `openglazier sweep-reminders` against this instance; returns how many documents it queued. */
function sweep(): number {
  const out = execFileSync('node', ['../api/dist/cli.js', 'sweep-reminders'], { encoding: 'utf8' });
  return Number(/Queued reminders for (\d+)/.exec(out)?.[1] ?? NaN);
}

async function companyToday(page: Page) {
  const { timezone } = await api<{ timezone: string }>(page, 'GET', '/settings/company');
  return { timezone, date: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format() };
}

/**
 * SYNTHETIC (Review Focus 5): the customer accepts 1 × $1,234.50 + 2 × $100.00 with GST 5%, a quote
 * total of $1,506.23. Each customer gets its own Mailpit address.
 */
async function acceptedJob(page: Page, name: string, extra: Record<string, unknown> = {}) {
  const email = `${name.toLowerCase().replace(/\W+/g, '-')}-${randomUUID().slice(0, 8)}@example.com`;
  const c = await api<Row>(page, 'POST', '/customers', {
    name,
    type: 'residential',
    email,
    ...extra,
  });
  const job = await api<Row>(page, 'POST', '/jobs', { customerId: c.id, title: 'Ensuite shower' });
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
  const quoteToken = sent.portalUrl.split('/p/')[1] ?? '';
  await api(page, 'POST', `/portal/${quoteToken}/accept`, { optionId, name });
  return { jobId: job.id, customerId: c.id, email, quoteToken };
}

const draft = (page: Page, jobId: string, body: object) =>
  api<Invoice>(page, 'POST', `/jobs/${jobId}/invoices`, body);
const issue = async (page: Page, inv: Row) =>
  (
    await api<{ invoice: Invoice }>(page, 'POST', `/invoices/${inv.id}/issue`, {
      version: inv.version,
    })
  ).invoice;
const jobStatus = async (page: Page, jobId: string) =>
  (await api<{ status: { auto: string } }>(page, 'GET', `/jobs/${jobId}`)).status.auto;

test('accepted quote → deposit invoice → issue with email → Mailpit has it with the PDF → its link opens the customer page, with no card payment and no Stripe keys; quote and invoice links do not cross', async ({
  page,
  browser,
}) => {
  // Emails carry links only once a public domain is set (comms.md); nothing needs to resolve it.
  await api(page, 'PUT', '/settings/domain', { domain: 'glass.example.com' });
  try {
    const { jobId, email, quoteToken } = await acceptedJob(page, 'Jo Smith');
    await page.goto(`/jobs/${jobId}`);
    const panel = page.getByRole('region', { name: 'Invoices' });
    await panel.getByRole('button', { name: 'Deposit invoice' }).click();
    await expect(page.getByLabel('Percent of the accepted quote')).toHaveValue('50%');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('heading', { name: 'Draft deposit' })).toBeVisible();
    await page.getByLabel('Email the customer').check();
    await page.getByRole('button', { name: 'Issue invoice' }).click();
    const heading = page.getByRole('heading', { name: /^Deposit INV-\d{6}$/ });
    await expect(heading).toBeVisible();
    const number = ((await heading.textContent()) ?? '').replace('Deposit ', '');
    await expect(page.getByRole('table', { name: 'Invoice totals' })).toContainText('$753.11');
    await shot(page, 'invoice-issued');

    const [mail] = await mailFor(page.request, email, 1);
    expect(mail?.Subject).toMatch(new RegExp(`^Invoice ${number} from `));
    const full = await message(page.request, mail?.ID ?? '');
    expect(full.Attachments.map((a) => [a.FileName, a.ContentType])).toEqual([
      [`${number}.pdf`, 'application/pdf'],
    ]);
    expect(full.Text).toContain('$753.11');
    const link = /https:\/\/glass\.example\.com(\/i\/[\w-]{43})/.exec(full.Text)?.[1] ?? '';
    expect(link).not.toBe('');
    const diary = await api<{ kind: string; body: string }[]>(page, 'GET', `/jobs/${jobId}/diary`);
    expect(diary.some((e) => e.kind === 'email' && e.body.startsWith('Email to Jo Smith'))).toBe(
      true,
    );

    // The emailed link, opened on this instance (the domain stands in for its public address).
    const customer = await stranger(browser);
    await customer.goto(link);
    await expect(customer.getByRole('heading', { name: `Deposit ${number}` })).toBeVisible();
    await expect(customer.getByRole('navigation')).toHaveCount(0);
    await expect(
      customer.getByText('Online card payment isn’t available for this invoice.'),
    ).toBeVisible();
    await expect(customer.getByRole('button', { name: 'Pay by card' })).toHaveCount(0);
    await shot(customer, 'invoice-portal-no-stripe');
    const invoiceToken = link.slice('/i/'.length);
    const pdf = await customer.request.get(`/api/customer-invoices/${invoiceToken}/pdf`);
    expect([pdf.status(), pdf.headers()['content-type']]).toEqual([200, 'application/pdf']);

    // A quote token is no invoice link and an invoice token no quote link: one 404 for both.
    for (const path of [`/api/customer-invoices/${quoteToken}`, `/api/portal/${invoiceToken}`])
      expect((await customer.request.get(path)).status()).toBe(404);
    // Without Stripe keys the pay routes refuse and the webhook trusts nothing.
    const preview = await customer.request.post(
      `/api/customer-invoices/${invoiceToken}/payment-preview`,
      { data: { amount: { cents: '75311' }, confirmationTokenId: 'ctoken_forged' } },
    );
    expect(preview.status()).toBe(422);
    const forged = await customer.request.post('/api/webhooks/stripe', {
      headers: { 'stripe-signature': 't=1,v1=forged', 'content-type': 'application/json' },
      data: { id: 'evt_forged', type: 'payment_intent.succeeded' },
    });
    expect(forged.status()).toBe(400);
  } finally {
    await api(page, 'PUT', '/settings/domain', { domain: null });
  }
});

test('a manual payment (one per Idempotency-Key) marks the invoice Paid and mails a receipt; deposit, progress and final tie to the quote to the cent; the job reaches PAID', async ({
  page,
}) => {
  const { jobId, email } = await acceptedJob(page, 'Sam Lee');
  const deposit = await issue(page, await draft(page, jobId, { kind: 'deposit', percentBp: 5000 }));
  expect(deposit.totals.total.cents).toBe('75311');
  expect(await jobStatus(page, jobId)).toBe('INVOICED');

  await page.goto(`/invoices/${deposit.id}`);
  await page.getByRole('button', { name: 'Record payment' }).click();
  const dialog = page.getByRole('dialog', { name: `Record a payment on ${deposit.number ?? ''}` });
  await dialog.getByLabel('Amount').fill('753.11');
  await dialog.getByRole('button', { name: 'Save payment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  await shot(page, 'invoice-paid');
  const [receipt] = await mailFor(page.request, email, 1);
  expect(receipt?.Subject).toMatch(/receipt/i);
  expect(receipt?.Attachments).toBe(1);
  const [payment] = await api<Row[]>(page, 'GET', `/invoices/${deposit.id}/payments`);
  const pdf = await page.request.get(`/api/payments/${payment?.id ?? ''}/receipt.pdf`);
  expect([pdf.status(), pdf.headers()['content-type']]).toEqual([200, 'application/pdf']);

  const progress = await issue(
    page,
    await draft(page, jobId, { kind: 'progress', percentBp: 3000 }),
  );
  expect(progress.totals.total.cents).toBe('45187');
  // A resent Idempotency-Key replays the first answer: still one payment.
  const { date } = await companyToday(page);
  const key = randomUUID();
  const body = { method: 'cheque', amount: progress.balance, receivedOn: date, reference: '1042' };
  const first = await api<Row>(page, 'POST', `/invoices/${progress.id}/payments`, body, key);
  const again = await api<Row>(page, 'POST', `/invoices/${progress.id}/payments`, body, key);
  expect(again.id).toBe(first.id);
  expect(await api<Row[]>(page, 'GET', `/invoices/${progress.id}/payments`)).toHaveLength(1);

  const final = await issue(page, await draft(page, jobId, { kind: 'final' }));
  expect(final.totals.total.cents).toBe('30125');
  // $753.11 + $451.87 + $301.25 = $1,506.23: the accepted quote to the cent.
  const sum = [deposit, progress, final].reduce((s, i) => s + BigInt(i.totals.total.cents), 0n);
  expect(sum).toBe(150623n);
  expect(await jobStatus(page, jobId)).toBe('INVOICED');
  await api(
    page,
    'POST',
    `/invoices/${final.id}/payments`,
    { method: 'etransfer', amount: final.balance, receivedOn: date, reference: '' },
    randomUUID(),
  );
  expect(await jobStatus(page, jobId)).toBe('PAID');
  // Three receipts in all, one per payment.
  await mailFor(page.request, email, 3);
});

test('Void issues a credit note for the full total: the invoice is Credited and the credit note prints', async ({
  page,
}) => {
  const { jobId } = await acceptedJob(page, 'Ridge Homes');
  const inv = await issue(page, await draft(page, jobId, { kind: 'deposit', percentBp: 5000 }));
  await page.goto(`/invoices/${inv.id}`);
  await page.getByRole('button', { name: 'Void' }).click();
  const v = page.getByRole('dialog', { name: `Void ${inv.number ?? ''}` });
  await expect(v).toContainText('Issue a credit note for $753.11?');
  await v.getByRole('button', { name: 'Issue credit note' }).click();
  await expect(page.getByText('Credited', { exact: true })).toBeVisible();
  const docs = await api<Invoice[]>(page, 'GET', `/jobs/${jobId}/invoices`);
  const cn = docs.find((d) => d.number?.startsWith('CN-'));
  expect(cn?.totals.total.cents).toBe('-75311');
  const pdf = await page.request.get(`/api/invoices/${cn?.id ?? ''}/pdf`);
  expect([pdf.status(), pdf.headers()['content-type']]).toEqual([200, 'application/pdf']);
  expect((await api<Invoice>(page, 'GET', `/invoices/${inv.id}`)).status).toBe('CREDITED');
});

test('the reminder sweep mails one overdue reminder however often it runs and none to an opted-out customer; the job and aging show it overdue', async ({
  page,
}) => {
  test.skip(
    Boolean(process.env['E2E_IMAGE']),
    'sweep-reminders runs inside the image; pnpm e2e:real covers it',
  );
  const { timezone, date } = await companyToday(page);
  // Sending hours around now, company time (they may wrap midnight), whenever the suite runs.
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' })
      .format()
      .slice(0, 2),
  );
  const saved = await api<object>(page, 'GET', '/settings/reminders');
  await api(page, 'PUT', '/settings/reminders', {
    ...saved,
    quietEndHour: (hour + 23) % 24,
    quietStartHour: (hour + 2) % 24,
  });
  try {
    const tenDaysAgo = new Date(Date.parse(`${date}T12:00:00Z`) - 10 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const overdue = async (name: string, extra: Record<string, unknown> = {}) => {
      const a = await acceptedJob(page, name, extra);
      const d = await draft(page, a.jobId, { kind: 'deposit', percentBp: 5000 });
      const edited = await api<Invoice>(page, 'PUT', `/invoices/${d.id}`, {
        version: d.version,
        dueOn: tenDaysAgo,
        presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
        terms: '',
        notes: '',
        lines: d.lines,
      });
      return { ...a, invoice: await issue(page, edited) };
    };
    const late = await overdue('Pat Late');
    const quiet = await overdue('Kim Quiet', { remindersOptOut: true });
    expect(late.invoice.overdue).toBe(true);
    expect(await jobStatus(page, late.jobId)).toBe('INVOICE_OVERDUE');

    expect(sweep()).toBeGreaterThanOrEqual(1);
    expect(sweep()).toBe(0); // reminders_sent: a second sweep queues nothing
    const [reminder] = await mailFor(page.request, late.email, 1);
    expect(reminder?.Subject).toContain(late.invoice.number ?? '-');
    expect((await message(page.request, reminder?.ID ?? '')).Text).toContain('$753.11');
    await page.waitForTimeout(3_000); // time for a duplicate to arrive, if there were one
    expect(await inbox(page.request, late.email)).toHaveLength(1);
    expect(await inbox(page.request, quiet.email)).toEqual([]);

    const aging = await api<{
      customers: { customerId: string; buckets: Record<string, { cents: string }> }[];
    }>(page, 'GET', '/aging');
    const row = aging.customers.find((c) => c.customerId === late.customerId);
    expect(row?.buckets['1-30']?.cents).toBe('75311');
    await page.goto('/invoices');
    await expect(page.getByRole('button', { name: /^1–30 days/ })).not.toContainText('$0.00');
    await expect(
      page
        .getByRole('table', { name: 'Invoices list' })
        .getByRole('row', { name: new RegExp(late.invoice.number ?? '-') }),
    ).toContainText(/overdue/i);
    await shot(page, 'invoices-aging');
  } finally {
    await api(page, 'PUT', '/settings/reminders', saved);
  }
});

// TODO(real-data): no Stripe test keys exist yet (owner question 1), so nothing here is a Stripe
// result. When ~/og-private/stripe.env holds STRIPE_TEST_SECRET_KEY and STRIPE_TEST_PUBLISHABLE_KEY:
// make e2e-real.sh pass them to the app as STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY and start
// `stripe/stripe-cli listen --forward-to http://openglazier/api/webhooks/stripe` on the compose
// network (its printed whsec_ becomes STRIPE_WEBHOOK_SECRET), write this test, then run
// `set -a; . ~/og-private/stripe.env; set +a; pnpm e2e:real`.
test.skip('spec E2E #1 in Stripe test mode: deposit → pay 4242 → PAID; a replayed signed webhook gives one payment; final → pay → job PAID', () => {
  // frameLocator for the Payment Element; postal code A1A 1A1; poll the invoice until PAID; the
  // receipt email is in Mailpit; replay the stripe-cli event and count one payment.
});
