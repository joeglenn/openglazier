import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { zonedToUtc } from '@openglazier/contracts';
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import sharp from 'sharp';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/**
 * Phase 8 against the real api, Postgres and Caddy, on a phone (playwright.real.config.ts treats
 * http://openglazier as secure, so the service worker, Web Locks and navigator.storage run): the
 * PWA is installable, spec E2E 2 (offline note + photo + clock-out survive an offline reload and
 * sync exactly once), a resent Idempotency-Key replays, a crew device is scoped to its visits and
 * revocable, an unsuccessful outcome needs a note, the photo the phone sends has no EXIF, and the
 * office sees the field report and the labour. Runs after phase1.spec.ts, as its signed-in owner.
 */
test.use({ storageState: OWNER_STATE });

const shot = (page: Page, name: string) => saveShot(page, name, 'real', false);
const csrfOf = async (ctx: BrowserContext) =>
  (await ctx.cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';

interface Row {
  id: string;
  version: number;
}

async function api<T>(page: Page, method: string, path: string, body?: unknown, key?: string) {
  const res = await page.request.fetch(`/api${path}`, {
    method,
    headers: {
      'x-csrf-token': await csrfOf(page.context()),
      ...(key === undefined ? {} : { 'idempotency-key': key }),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** SYNTHETIC: a shower job at a site, an issued install work order and a visit today 09:00–12:00. */
async function visitToday(page: Page, customer: string, crewMemberIds: string[] = []) {
  const { timeZone } = await api<{ timeZone: string }>(page, 'GET', '/field/me');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  const c = await api<Row>(page, 'POST', '/customers', { name: customer, type: 'residential' });
  const site = await api<Row>(page, 'POST', `/customers/${c.id}/sites`, {
    address: '100 Example St SW',
    accessNotes: 'Side door',
  });
  const job = await api<Row>(page, 'POST', '/jobs', {
    customerId: c.id,
    siteId: site.id,
    title: 'Ensuite shower',
  });
  const input = DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')?.input;
  const d = await api<Row>(page, 'POST', '/designs', { moduleId: 'shower', name: customer, input });
  await api(page, 'POST', `/jobs/${job.id}/items`, {
    description: 'Ensuite shower',
    designId: d.id,
  });
  const wo = await api<Row>(page, 'POST', `/jobs/${job.id}/work-orders`, { kind: 'install' });
  await api(page, 'POST', `/work-orders/${wo.id}/issue`, { version: wo.version });
  const visit = await api<Row>(page, 'POST', `/work-orders/${wo.id}/visits`, {
    startsAt: zonedToUtc(today, '09:00', timeZone).toISOString(),
    endsAt: zonedToUtc(today, '12:00', timeZone).toISOString(),
    crewMemberIds,
  });
  return { jobId: job.id, visitId: visit.id };
}

interface Entry {
  kind: string;
  body: string;
  tags: string[];
  attachments: unknown[];
}
const fieldEntries = async (page: Page, jobId: string, visitId: string) =>
  (await api<Entry[]>(page, 'GET', `/jobs/${jobId}/diary`)).filter((e) =>
    e.tags.includes(`visit:${visitId}`),
  );

const status = (page: Page, text: string) =>
  expect(page.getByRole('button', { name: `Sync status: ${text}` })).toBeVisible({
    timeout: 30_000,
  });

/**
 * SYNTHETIC camera photo: 3200 × 1600 stored pixels, red top half and blue bottom half, EXIF
 * Orientation 6 (shown rotated 90° clockwise, so 1600 × 3200 with red on the right) and a GPS fix.
 */
async function cameraJpeg(): Promise<Buffer> {
  const red = await sharp({
    create: { width: 3200, height: 800, channels: 3, background: '#ff0000' },
  })
    .png()
    .toBuffer();
  const photo = await sharp({
    create: { width: 3200, height: 1600, channels: 3, background: '#0000ff' },
  })
    .composite([{ input: red, top: 0, left: 0 }])
    .jpeg({ quality: 90 })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 0/1' } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const meta = await sharp(photo).metadata();
  expect([meta.orientation, meta.width]).toEqual([6, 3200]);
  // The GPS IFD pointer (tag 0x8825, little-endian as libvips writes it).
  expect(meta.exif?.includes(Buffer.from([0x25, 0x88]))).toBe(true);
  return photo;
}

/** The `file` part of a multipart body, as bytes. */
function filePart(body: Buffer, contentType: string): Buffer {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const b = boundary?.[1] ?? boundary?.[2] ?? '';
  const head = body.indexOf('name="file"');
  const start = body.indexOf('\r\n\r\n', head) + 4;
  return body.subarray(start, body.indexOf(`\r\n--${b}`, start));
}

/** The mean colour of the left and the right half, as `[r, g, b, r, g, b]`. */
const halves = async (img: Buffer) => [
  ...(await sharp(img).resize(2, 1, { fit: 'fill' }).raw().toBuffer()),
];

test('installable: CDP Page.getInstallabilityErrors is [] on /field (roadmap exit; Lighthouse 12 has no PWA audit)', async ({
  playwright,
  baseURL,
}, info) => {
  // A test context is incognito, which is never installable: use a real profile.
  const profile = await mkdtemp(join(tmpdir(), 'og-pwa-'));
  const { channel, launchOptions } = info.project.use;
  const ctx = await playwright.chromium.launchPersistentContext(profile, {
    ...(channel === undefined ? {} : { channel }),
    ...(launchOptions?.args === undefined ? {} : { args: launchOptions.args }),
    ...(baseURL === undefined ? {} : { baseURL }),
  });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto('/field');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const cdp = await ctx.newCDPSession(page);
    expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]);
    const { url } = await cdp.send('Page.getAppManifest');
    expect(url).toMatch(/\/manifest\.webmanifest$/);
  } finally {
    await ctx.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('spec E2E 2: offline note + photo + clock-out queue, survive a reload offline, and sync exactly once on reconnect; the photo sent has no EXIF, ≤ 2560 px, upright', async ({
  page,
  context,
}) => {
  const name = `Offline Basement ${randomUUID().slice(0, 6)}`;
  const { jobId, visitId } = await visitToday(page, name);
  const sent: Buffer[] = [];
  await context.route('**/api/field/visits/*/photos', async (route) => {
    const r = route.request();
    sent.push(filePart(r.postDataBuffer() ?? Buffer.alloc(0), r.headers()['content-type'] ?? ''));
    await route.continue();
  });

  await page.goto('/field');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await page.getByRole('button', { name: 'Clock in', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Clock out \(/ })).toBeVisible();
  await status(page, 'All synced');

  await context.setOffline(true);
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Basement: no signal');
  await page.getByRole('button', { name: 'Add note' }).click();
  await page.getByText('After', { exact: true }).click();
  await page.getByLabel('Photo files').setInputFiles({
    name: 'after.jpg',
    mimeType: 'image/jpeg',
    buffer: await cameraJpeg(),
  });
  await expect(page.getByRole('img', { name: 'Photo (after)' })).toBeVisible();
  await page.getByRole('button', { name: /^Clock out \(/ }).click();
  await status(page, 'Offline · 3 waiting');

  // Offline reload: the app shell comes from the service worker, the visit from IndexedDB.
  await page.reload();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await status(page, 'Offline · 3 waiting');
  await expect(page.getByText('Basement: no signal')).toBeVisible();
  await shot(page, 'field-offline-reload');

  await context.setOffline(false);
  await status(page, 'All synced');
  const once = async () => {
    const entries = await fieldEntries(page, jobId, visitId);
    const logs = await api<{ clockOut: string | null }[]>(page, 'GET', `/jobs/${jobId}/time-logs`);
    return {
      notes: entries.filter((e) => e.body.endsWith('Basement: no signal')).length,
      photos: entries.filter((e) => e.kind === 'photo').length,
      closedLogs: logs.filter((l) => l.clockOut !== null).length,
      logs: logs.length,
    };
  };
  expect(await once()).toEqual({ notes: 1, photos: 1, closedLogs: 1, logs: 1 });
  // Open the app again online (a drain on open): nothing is sent twice.
  await page.reload();
  await status(page, 'All synced');
  await expect(page.getByText('Basement: no signal')).toBeVisible();
  expect(await once()).toEqual({ notes: 1, photos: 1, closedLogs: 1, logs: 1 });

  // The bytes the phone sent, not what the server stored (which strips EXIF as well).
  expect(sent.length).toBeGreaterThan(0);
  const photo = sent.at(-1) ?? Buffer.alloc(0);
  const meta = await sharp(photo).metadata();
  expect([meta.format, meta.exif, meta.orientation]).toEqual(['jpeg', undefined, undefined]);
  expect([meta.width, meta.height]).toEqual([1280, 2560]); // upright and the long side 2560
  // The stored top half (red) is on the right once rotated 90° clockwise; the blue on the left.
  const [lr = 0, , lb = 0, rr = 0, , rb = 0] = await halves(photo);
  expect([lr < 60, lb > 200, rr > 200, rb < 60]).toEqual([true, true, true, true]);
});

test('a resent key through Caddy replays: the same note twice with one Idempotency-Key is one entry, the second Idempotency-Replayed', async ({
  page,
}) => {
  const { jobId, visitId } = await visitToday(page, 'Replay Glass Ltd');
  const key = randomUUID();
  const post = async () =>
    page.request.post(`/api/field/visits/${visitId}/notes`, {
      headers: { 'x-csrf-token': await csrfOf(page.context()), 'idempotency-key': key },
      data: { body: 'Sent twice, kept once' },
    });
  const [a, b] = [await post(), await post()];
  expect([a.status(), b.status()]).toEqual([201, 201]);
  expect(b.headers()['idempotency-replayed']).toBe('true');
  expect(a.headers()['idempotency-replayed']).toBeUndefined();
  expect(((await b.json()) as Row).id).toBe(((await a.json()) as Row).id);
  const reused = await page.request.post(`/api/field/visits/${visitId}/notes`, {
    headers: { 'x-csrf-token': await csrfOf(page.context()), 'idempotency-key': key },
    data: { body: 'Something else' },
  });
  expect(reused.status()).toBe(422);
  const entries = await fieldEntries(page, jobId, visitId);
  expect(entries.filter((e) => e.body.endsWith('Sent twice, kept once'))).toHaveLength(1);
});

test('an unsuccessful outcome without a note is rejected (roadmap exit): 400 note from the api', async ({
  page,
}) => {
  const { visitId } = await visitToday(page, 'No Note Homes');
  const { tasks } = await api<{ tasks: Row[] }>(page, 'GET', `/field/visits/${visitId}`);
  const res = await page.request.put(`/api/field/visit-tasks/${tasks[0]?.id ?? ''}/outcome`, {
    headers: { 'x-csrf-token': await csrfOf(page.context()), 'idempotency-key': randomUUID() },
    data: { outcome: 'unsuccessful', note: '' },
  });
  expect(res.status()).toBe(400);
  const problem = (await res.json()) as { errors: { path: string }[] };
  expect(problem.errors.map((e) => e.path)).toEqual(['note']);
});

/** A request carrying only the device's own cookies (no owner session), as the phone sends them. */
const asDevice = async (crew: BrowserContext, request: APIRequestContext) => {
  const cookies = await crew.cookies();
  const value = (name: string) => cookies.find((c) => c.name === name)?.value ?? '';
  const headers = {
    cookie: `og_field=${value('og_field')}; og_csrf=${value('og_csrf')}`,
    'x-csrf-token': value('og_csrf'),
  };
  return (path: string) => request.get(path, { headers });
};

test('crew device through Caddy: paired from the office dialog in a fresh context, sees only its visit, /api/jobs is 401, another crew’s visit is 404, revoke → 401', async ({
  page,
  browser,
  playwright,
}) => {
  const tag = randomUUID().slice(0, 6);
  const [sam, kim] = [`Sam ${tag}`, `Kim ${tag}`];
  const samRow = await api<Row>(page, 'POST', '/crew-members', { name: sam, color: '#1c7ed6' });
  const kimRow = await api<Row>(page, 'POST', '/crew-members', { name: kim, color: '#e8590c' });
  await visitToday(page, `Crew Visit ${tag}`, [samRow.id]);
  const other = await visitToday(page, `Other Crew ${tag}`, [kimRow.id]);

  // The owner pairs a phone from Settings (the office side against the real api).
  await page.goto('/settings?tab=scheduling');
  await page
    .getByRole('region', { name: `${sam}: phones` })
    .getByRole('button', { name: 'Pair a phone' })
    .click();
  const dialog = page.getByRole('dialog', { name: `Pair a phone for ${sam}` });
  await expect(dialog.getByRole('timer')).toContainText('Expires in 1');
  const link = await dialog.getByLabel('Pairing link').inputValue();
  expect(link).toMatch(/^http:\/\/openglazier\/pair#[\w-]{20,}$/);
  await shot(page, 'pairing-dialog');
  await page.keyboard.press('Escape');

  const crew = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const phone = await crew.newPage();
  await phone.goto(link);
  await expect(phone.getByText(`Paired as ${sam}`)).toBeVisible();
  await phone.getByRole('link', { name: 'Open today’s visits' }).click();
  await expect(phone.getByRole('link', { name: new RegExp(`Crew Visit ${tag}`) })).toBeVisible();
  await expect(phone.getByRole('link', { name: new RegExp(`Other Crew ${tag}`) })).toHaveCount(0);
  await shot(phone, 'field-crew-today');
  // The office URL on a crew phone has no session: the login page, no job data.
  await phone.goto('/jobs');
  await expect(phone).toHaveURL(/\/login$/);

  const request = await playwright.request.newContext({ baseURL: 'http://openglazier' });
  const get = await asDevice(crew, request);
  expect((await get('/api/field/me')).status()).toBe(200);
  expect((await get('/api/jobs')).status()).toBe(401);
  const theirs = await get(`/api/field/visits/${other.visitId}`);
  const unknown = await get(`/api/field/visits/${randomUUID()}`);
  expect([theirs.status(), unknown.status()]).toEqual([404, 404]);
  expect(((await theirs.json()) as { code: string }).code).toBe(
    ((await unknown.json()) as { code: string }).code,
  );

  const [device] = await api<Row[]>(page, 'GET', `/crew-members/${samRow.id}/devices`);
  await api(page, 'DELETE', `/field-devices/${device?.id ?? ''}`);
  expect((await get('/api/field/me')).status()).toBe(401);
  await phone.goto('/field');
  await expect(phone.getByText('This phone isn’t paired')).toBeVisible();
  await request.dispose();
  await crew.close();
});

test('office side: a visit signed off on the phone shows its outcomes, time and signature in the visit dialog; labour shows in job costing', async ({
  page,
}) => {
  const { jobId, visitId } = await visitToday(page, 'Signed Off Ltd');
  const log = randomUUID();
  const t = Date.now();
  await api(
    page,
    'POST',
    `/field/visits/${visitId}/clock-in`,
    {
      id: log,
      at: new Date(t - 90 * 60_000).toISOString(),
    },
    randomUUID(),
  );
  await api(
    page,
    'POST',
    `/field/time-logs/${log}/clock-out`,
    { at: new Date(t).toISOString() },
    randomUUID(),
  );

  // Outcomes, signature and Done through the field app's own UI.
  await page.goto(`/field/visits/${visitId}`);
  await page.getByRole('button', { name: 'Set outcome: Ensuite shower' }).click();
  const outcome = page.getByRole('dialog');
  await outcome.getByText('Partial').click();
  await outcome.getByLabel('What happened').fill('Return panel needs a new template');
  await outcome.getByRole('button', { name: 'Save', exact: true }).click();
  await status(page, 'All synced');
  await page.getByLabel(/Customer name/).fill('Jo Example');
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
  ] as const)
    await page.mouse.move(box.x + x, box.y + y, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Mark visit done' }).click();
  await expect(page.getByText('This visit is done.')).toBeVisible();
  await status(page, 'All synced');

  await page.goto(`/schedule?visit=${visitId}`);
  const report = page.getByRole('dialog').getByRole('region', { name: 'On site' });
  await expect(report).toContainText('Signed off by Jo Example');
  await expect(report).toContainText('Partial');
  await expect(report).toContainText('Return panel needs a new template');
  const signature = report.getByRole('img', { name: 'Signature of Jo Example' });
  await expect(signature).toBeVisible();
  // The signed storage URL loads through Caddy.
  expect(await signature.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await shot(page, 'visit-field-report');

  const costing = await api<{ labour: { minutes: number; cost: { cents: string } } }>(
    page,
    'GET',
    `/jobs/${jobId}/costing`,
  );
  expect(costing.labour.minutes).toBe(90);
  expect(BigInt(costing.labour.cost.cents)).toBeGreaterThan(0n);
  await page.goto(`/jobs/${jobId}`);
  const row = page.getByRole('table', { name: 'Costing' }).getByRole('row', { name: /Labour/ });
  await expect(row).toContainText('1:30 · $');
  await expect(page.getByRole('table', { name: 'Time logs' })).toBeVisible();
  await shot(page, 'job-costing-labour');
});
