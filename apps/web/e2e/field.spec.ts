import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { zonedToUtc } from '@openglazier/contracts';
import { expect, test, type Page } from '@playwright/test';
import { MOCK_DB_KEY, seededOwner } from '../src/mocks/db.js';
import { MOCK_WORK_KEY } from '../src/mocks/work-db.js';
import { seed, shot } from './helpers.js';

// America/Regina has kept UTC−6 for decades, so Node and Chromium agree on every instant.
const TZ = 'America/Regina';

test.beforeEach(async ({ page }) => {
  await seed(
    page,
    seededOwner({
      company: { name: 'Example Glass Co', units: 'imperial', currency: 'CAD', timezone: TZ },
    }),
  );
});

interface Row {
  id: string;
  version: number;
}

/** Calls the mock api from inside the page, where the MSW worker answers. */
async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(`/api${p}`, {
        method: m,
        headers: { 'content-type': 'application/json', 'x-csrf-token': 'seeded-csrf' },
        ...(b === undefined ? {} : { body: JSON.stringify(b) }),
      });
      if (!res.ok) throw new Error(`${m} ${p}: ${String(res.status)} ${await res.text()}`);
      return (await res.json()) as T;
    },
    [method, path, body] as const,
  );
}

/** SYNTHETIC: a shower job at a site, an issued install work order and a visit today 09:00–12:00. */
async function visitToday(page: Page, customer = 'Jo Smith', crewMemberIds: string[] = []) {
  const input = DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')?.input;
  const c = await api<Row>(page, 'POST', '/customers', {
    name: customer,
    type: 'residential',
    phone: '+14035550123',
  });
  const site = await api<Row>(page, 'POST', `/customers/${c.id}/sites`, {
    address: '100 Example St SW',
    accessNotes: 'Side door; dog in the yard',
  });
  const job = await api<Row>(page, 'POST', '/jobs', {
    customerId: c.id,
    siteId: site.id,
    title: 'Ensuite shower',
  });
  const d = await api<Row>(page, 'POST', '/designs', {
    moduleId: 'shower',
    name: 'Smith ensuite',
    input,
  });
  await api(page, 'POST', `/jobs/${job.id}/items`, {
    description: 'Ensuite shower',
    designId: d.id,
  });
  const wo = await api<Row>(page, 'POST', `/jobs/${job.id}/work-orders`, { kind: 'install' });
  await api(page, 'POST', `/work-orders/${wo.id}/issue`, { version: wo.version });
  const today = await page.evaluate(
    (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()),
    TZ,
  );
  await api(page, 'POST', `/work-orders/${wo.id}/visits`, {
    startsAt: zonedToUtc(today, '09:00', TZ).toISOString(),
    endsAt: zonedToUtc(today, '12:00', TZ).toISOString(),
    highlight: 'Bring the suction cups',
    crewMemberIds,
  });
  return today;
}

/** A SYNTHETIC JPEG drawn by the page's own canvas. */
const jpeg = (page: Page) =>
  page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    ctx.fillStyle = '#5c7cfa';
    ctx.fillRect(0, 0, 640, 480);
    const blob = await new Promise<Blob | null>((r) => {
      c.toBlob(r, 'image/jpeg', 0.9);
    });
    if (!blob) throw new Error('no jpeg');
    return [...new Uint8Array(await blob.arrayBuffer())];
  });

const status = (page: Page, text: string) =>
  expect(page.getByRole('button', { name: `Sync status: ${text}` })).toBeVisible();

test('today → visit → outcome (unsuccessful needs a note) → photo → clock in → offline note + clock out → sync → sign → Done; the calendar shows Done', async ({
  page,
  context,
}) => {
  await page.goto('/');
  // The MSW worker answers once it controls the page.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const today = await visitToday(page);
  await page.goto('/field');
  const card = page.getByRole('link', { name: /Jo Smith/ });
  await expect(card).toBeVisible();
  await expect(page.getByText('Ready offline')).toBeVisible();
  await shot(page, 'field-today');

  await card.click();
  await expect(page.getByRole('heading', { name: 'Jo Smith' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Plan of Ensuite shower' })).toBeVisible();
  await shot(page, 'field-visit');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'field-visit-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Set outcome: Ensuite shower' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Unsuccessful').click();
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await dialog.getByText('Complete').click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await status(page, 'All synced');

  await page.getByText('After', { exact: true }).click();
  await page.getByLabel('Photo files').setInputFiles({
    name: 'after.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(await jpeg(page)),
  });
  await expect(page.getByRole('img', { name: 'Site photo' })).toBeVisible();
  await page.getByRole('button', { name: 'Clock in', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Clock out \(/ })).toBeVisible();
  await status(page, 'All synced');

  await context.setOffline(true);
  await page
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Old caulk removed; wall dry');
  await page.getByRole('button', { name: 'Add note' }).click();
  await page.getByRole('button', { name: /^Clock out \(/ }).click();
  await status(page, 'Offline · 2 waiting');
  await expect(page.getByText('Waiting to sync')).toHaveCount(2);
  await shot(page, 'field-offline');
  await page.getByRole('button', { name: 'Sync status: Offline · 2 waiting' }).click();
  await expect(page.getByRole('dialog', { name: 'Waiting to sync' })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Note', { exact: true })).toBeVisible();
  // Screenshot after the drawer's slide-in has finished.
  await page.waitForFunction(() => document.getAnimations().length === 0);
  await shot(page, 'field-offline-queue', 'mock', false); // the drawer is fixed to the viewport
  await page.keyboard.press('Escape');

  await context.setOffline(false);
  await status(page, 'All synced');
  await expect(page.getByText('Old caulk removed; wall dry')).toBeVisible();

  await page.getByLabel(/Customer name/).fill('Jo Smith');
  const pad = page.getByLabel('Signature pad: sign with a finger');
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error('no signature pad');
  await page.mouse.move(box.x + 20, box.y + 90);
  await page.mouse.down();
  for (const [x, y] of [
    [80, 40],
    [140, 100],
    [200, 40],
    [260, 100],
    [300, 60],
  ] as const)
    await page.mouse.move(box.x + x, box.y + y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByLabel('Finish the work order')).toBeChecked();
  await page.getByRole('button', { name: 'Mark visit done' }).scrollIntoViewIfNeeded();
  await shot(page, 'field-signature', 'mock', false); // full-page capture tiles badly once scrolled
  await page.getByRole('button', { name: 'Mark visit done' }).click();
  await expect(page.getByText('This visit is done.')).toBeVisible();
  await status(page, 'All synced');
  await expect(page.getByText('Done ✓')).toBeVisible();

  await page.goto(`/schedule?view=day&date=${today}`);
  await expect(page.getByText('Done', { exact: true }).first()).toBeVisible();
});

test('pairing link in a fresh context: crew sees only their visit; the office URL /jobs goes to the login page', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const sam = await api<Row>(page, 'POST', '/crew-members', { name: 'Sam Lee', color: '#1c7ed6' });
  const kim = await api<Row>(page, 'POST', '/crew-members', { name: 'Kim Ng', color: '#e8590c' });
  await visitToday(page, 'Jo Smith', [sam.id]);
  await visitToday(page, 'Al Brown', [kim.id]);
  const { url } = await api<{ url: string }>(page, 'POST', `/crew-members/${sam.id}/devices`, {});

  // The mock api lives in localStorage: the phone gets a copy of the data, but no owner session.
  const [auth, work] = await page.evaluate(
    ([a, w]) => [localStorage.getItem(a) ?? '{}', localStorage.getItem(w) ?? '{}'],
    [MOCK_DB_KEY, MOCK_WORK_KEY] as const,
  );
  const crew = await browser.newContext(baseURL === undefined ? {} : { baseURL });
  await crew.addInitScript(
    ([entries]) => {
      for (const [k, v] of entries)
        if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    },
    [
      [
        [MOCK_DB_KEY, JSON.stringify({ ...(JSON.parse(auth) as object), session: false })],
        [MOCK_WORK_KEY, work],
      ],
    ] as const,
  );
  const phone = await crew.newPage();
  await phone.goto(new URL(url).pathname + new URL(url).hash);
  await expect(phone.getByText('Paired as Sam Lee')).toBeVisible();
  await phone.getByRole('link', { name: 'Open today’s visits' }).click();
  await expect(phone.getByRole('link', { name: /Jo Smith/ })).toBeVisible();
  await expect(phone.getByRole('link', { name: /Al Brown/ })).toHaveCount(0);
  await phone.goto('/jobs');
  await expect(phone).toHaveURL(/\/login$/);
  await crew.close();
});
