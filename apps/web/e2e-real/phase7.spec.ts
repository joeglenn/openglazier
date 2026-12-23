import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 7 against the real api and real Caddy: schedule an install for a work order from the job
 * page, the customer confirms through the appointment link in a browser with no session, the
 * calendar card shows Confirmed, the calendar feed carries the event, dragging the card to the next
 * day persists, a regenerated feed retires the old URL, and the run sheet is a PDF; then the railing
 * designer saves, prices, downloads its DXF and matches the api's hash. Runs after phase1.spec.ts,
 * as its signed-in owner.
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

/** A day column's label, formatted by the page's own Intl (as the calendar formats it). */
const dayLabel = (page: Page, date: string) =>
  page.evaluate(
    (d) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'UTC',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(new Date(`${d}T12:00:00Z`)),
    date,
  );

interface Row {
  id: string;
  version: number;
}

test('install visit → the customer confirms by link → calendar shows Confirmed → feed → drag to the next day persists → a new feed retires the old URL → run sheet PDF', async ({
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

  // Drag the card to the next day (the grid is 1 px a minute from 07:00; it starts at 08:00).
  const next = new Date(Date.parse(`${scheduledFor}T12:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  await page
    .getByRole('button', { name: new RegExp(wo.number) })
    .dragTo(page.getByRole('group', { name: await dayLabel(page, next) }), {
      sourcePosition: { x: 10, y: 2 },
      targetPosition: { x: 20, y: 62 },
    });
  await expect(page.getByRole('status')).toContainText(`Moved ${wo.number}`);
  await page.reload();
  await expect(
    page
      .getByRole('group', { name: await dayLabel(page, next) })
      .getByRole('button', { name: new RegExp(wo.number) }),
  ).toBeVisible();
  expect(
    (await api<{ scheduledFor: string }>(page, 'GET', `/work-orders/${wo.id}`)).scheduledFor,
  ).toBe(next);
  await page.goto(`/jobs/${job.id}`);
  await expect(page.getByRole('region', { name: 'Work orders' })).toContainText(
    await dayLabel(page, next),
  );

  await api(page, 'POST', '/calendar-feed', {});
  expect((await customer.request.get(feed.url)).status()).toBe(404);

  const sheet = await page.request.get(`/api/run-sheet?date=${next}`);
  expect([sheet.status(), sheet.headers()['content-type']]).toEqual([200, 'application/pdf']);
  expect((await sheet.body()).subarray(0, 5).toString()).toBe('%PDF-');
});

test('railing: the deck template saves, the server prices its glass, the DXF has its 6 panels, the hashes agree', async ({
  page,
}) => {
  await page.goto('/designs/railing?template=deck-2-corners');
  const hash = page.getByTestId('result-hash');
  await expect(hash).not.toBeEmpty({ timeout: 30_000 }); // cold worker
  await page.getByLabel('Design name').fill('Ridge deck');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/designs\/railing\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  await expect(page.getByTestId('sell-price')).toHaveText(/^\$[\d,]+\.\d\d$/);
  // e2e-real.sh seeds the SAMPLE Prairie book, which prices glass and edgework only: the glass is
  // priced and every missing line is railing hardware.
  const missing = page.getByRole('alert', { name: 'MISSING_PRICE' }).getByRole('listitem');
  await expect(missing).not.toHaveCount(0);
  for (const key of await missing.allInnerTexts()) expect(key).toMatch(/^GENERIC-/);
  await shot(page, 'railing-saved');

  // The browser's solve and the api's (CpuPool) give one hash.
  const id = page.url().split('/').at(-1) ?? '';
  const stored = await api<{ resultHash: string }>(page, 'GET', `/designs/${id}`);
  await expect(hash).toHaveText(stored.resultHash);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download DXF' }).click(),
  ]);
  const dxf = await readFile(await download.path(), 'utf8');
  expect(dxf.match(/LWPOLYLINE\r?\n\s*8\r?\nCUT\r?\n/g)).toHaveLength(6);
});
