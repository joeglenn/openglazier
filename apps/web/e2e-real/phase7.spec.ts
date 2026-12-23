import { expect, test, type Browser, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 7 against the real api and real Caddy: schedule an install for a work order from the job
 * page, the customer confirms through the appointment link in a browser with no session, the
 * calendar card shows Confirmed, and the calendar feed carries the confirmed event. Runs after
 * phase1.spec.ts, as its signed-in owner.
 */
test.use({ storageState: OWNER_STATE });

const shot = (page: Page, name: string) => saveShot(page, name, 'real');
const csrfOf = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const res = await page.request.fetch(`/api${path}`, {
    method,
    headers: { 'x-csrf-token': await csrfOf(page) },
    ...(body === undefined ? {} : { data: body }),
  });
  if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
  return (await res.json()) as T;
}

const stranger = async (browser: Browser) =>
  (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();

interface Row {
  id: string;
  version: number;
}

// TODO(Task 19): unskip once lane B (scheduling api, Tasks 5–8) is on main; then run pnpm e2e:real.
test.skip('install visit → the customer confirms by link → calendar shows Confirmed → the feed has the event', async ({
  page,
  browser,
}) => {
  const c = await api<Row>(page, 'POST', '/customers', {
    name: 'Ridge Homes',
    type: 'residential',
  });
  const job = await api<Row>(page, 'POST', '/jobs', { customerId: c.id, title: 'Deck railing' });
  const wo = await api<Row & { number: string }>(page, 'POST', `/jobs/${job.id}/work-orders`, {
    kind: 'install',
  });

  // The dialog prefills the next weekday 08:00 in the company timezone and 4 h for an install.
  await page.goto(`/jobs/${job.id}`);
  const panel = page.getByRole('region', { name: 'Work orders' });
  await panel.getByRole('button', { name: 'Schedule' }).click();
  const dialog = page.getByRole('dialog', { name: `Schedule ${wo.number}` });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click(); // no materials yet: a warning
  const [visit] = await api<(Row & { startsAt: string })[]>(
    page,
    'GET',
    `/work-orders/${wo.id}/visits`,
  );
  expect(visit).toBeDefined();
  const { scheduledFor } = await api<{ scheduledFor: string }>(
    page,
    'GET',
    `/work-orders/${wo.id}`,
  );

  const { url } = await api<{ url: string }>(
    page,
    'POST',
    `/visits/${visit?.id ?? ''}/appointment-link`,
    {},
  );
  const customer = await stranger(browser);
  await customer.goto(url);
  await expect(customer.getByRole('heading', { name: 'Your install' })).toBeVisible();
  await customer.getByRole('button', { name: 'Confirm' }).click();
  await expect(customer.getByText(/Confirmed — see you on/)).toBeVisible();
  await shot(customer, 'appointment-confirmed');

  await page.goto(`/schedule?view=week&date=${scheduledFor}`);
  await expect(page.getByRole('button', { name: new RegExp(wo.number) })).toContainText(
    'Confirmed',
  );
  await shot(page, 'schedule-week');

  const feed = await api<{ url: string }>(page, 'POST', '/calendar-feed', {});
  const ics = await customer.request.get(feed.url);
  expect(ics.headers()['content-type']).toMatch(/^text\/calendar/);
  const body = await ics.text();
  expect(body).toContain(`UID:${visit?.id ?? ''}@openglazier`);
  expect(body).toMatch(/STATUS:CONFIRMED/);
});
