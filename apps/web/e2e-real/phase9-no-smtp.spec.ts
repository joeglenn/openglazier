import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * The same instance as phase9.spec.ts rebooted with no SMTP_URL (e2e-real.sh's second pass,
 * OG_NO_SMTP=1): Settings and the job's composer say email is not set up, and a message and an
 * invoice emailed on issue reach no one: Mailpit gets nothing, the message is Skipped with the reason
 * and the job diary has a pinned "Not emailed" entry.
 */
test.use({ storageState: OWNER_STATE });

const MAILPIT = process.env['E2E_MAILPIT_URL'] ?? 'http://127.0.0.1:8025';
const csrfOf = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';
async function api<T>(page: Page, method: string, path: string, body?: unknown) {
  const res = await page.request.fetch(`/api${path}`, {
    method,
    headers: { 'x-csrf-token': await csrfOf(page) },
    ...(body === undefined ? {} : { data: body }),
  });
  if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
  return (await res.json()) as T;
}

test('with no SMTP_URL nothing is sent and the UI says so', async ({ page }) => {
  const email = `no-smtp-${randomUUID().slice(0, 8)}@example.com`;
  const c = await api<{ id: string }>(page, 'POST', '/customers', {
    name: 'Lee Offline',
    type: 'residential',
    email,
  });
  const job = await api<{ id: string }>(page, 'POST', '/jobs', {
    customerId: c.id,
    title: 'Mirror',
  });
  const draft = await api<{ id: string; version: number }>(
    page,
    'POST',
    `/jobs/${job.id}/invoices`,
    { kind: 'final' },
  );
  const codes = await api<{ id: string; code: string }[]>(page, 'GET', '/settings/tax-codes');
  const edited = await api<{ id: string; version: number }>(page, 'PUT', `/invoices/${draft.id}`, {
    version: draft.version,
    dueOn: null,
    presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
    terms: '',
    notes: '',
    lines: [
      {
        description: 'Bathroom mirror, 1/4" clear',
        qty: 1,
        unitPrice: { cents: '25000' },
        taxCodeIds: [codes.find((t) => t.code === 'GST')?.id ?? ''],
      },
    ],
  });
  await api(page, 'POST', `/invoices/${edited.id}/issue`, { version: edited.version, email: true });

  await page.goto('/settings?tab=messages');
  await expect(page.getByRole('region', { name: 'Integrations' })).toContainText(
    'Not set up: emails are only logged (set SMTP_URL)',
  );
  await page.goto(`/jobs/${job.id}`);
  const panel = page.getByRole('region', { name: 'Messages' });
  await expect(panel.getByText(/Email is not set up, so nothing is sent/)).toBeVisible();
  await panel.getByLabel('Subject').fill('Glass arrives Tuesday');
  await panel.getByLabel('Message', { exact: true }).fill('We will install on Wednesday.');
  await panel.getByRole('button', { name: 'Send', exact: true }).click();

  // Both messages end Skipped with the reason (never "Sent"), each with a pinned diary entry.
  await expect(async () => {
    await page.reload();
    const items = page.getByRole('region', { name: 'Messages' }).getByRole('listitem');
    await expect(items).toHaveCount(2);
    for (const item of await items.all()) {
      await expect(item).toContainText('Skipped');
      await expect(item).toContainText('Email is not set up: SMTP_URL is not set');
    }
  }).toPass({ timeout: 30_000 });
  const diary = await api<{ body: string; pinned: boolean }[]>(
    page,
    'GET',
    `/jobs/${job.id}/diary`,
  );
  expect(
    diary.filter((e) => e.pinned && e.body.startsWith('Not emailed: email is not set up')),
  ).toHaveLength(2);
  await saveShot(page, 'messages-no-smtp', 'real');
  const res = await page.request.get(
    `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
  );
  expect(((await res.json()) as { messages: unknown[] }).messages).toEqual([]);
});
