import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

const modal = (page: Page) => page.getByRole('dialog');
const fits = async (page: Page, what: string) => {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `${what} scrolls sideways`,
  ).toBe(true);
};
const pick = async (page: Page, label: string, option: string) => {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option }).click();
};

test('F7/Q15 on a phone: customer → job → shower design → quote → work order, none scrolls sideways', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'the 390 px pass');
  await page.goto('/customers');
  await page.getByRole('button', { name: 'New customer' }).click();
  await modal(page).getByLabel('Name').fill('Jo Smith');
  await modal(page).getByRole('button', { name: 'Save customer' }).click();
  await fits(page, 'customers');
  await page.getByRole('link', { name: 'Jo Smith' }).click();
  await fits(page, 'customer');
  await page.getByRole('button', { name: 'New job' }).click();
  await modal(page).getByLabel('Job title').fill('Ensuite shower');
  await modal(page).getByRole('button', { name: 'Create job' }).click();
  await expect(page.getByRole('heading', { name: 'J-000001 · Ensuite shower' })).toBeVisible();
  const job = page.url();
  await fits(page, 'job');

  await page.goto('/designs/shower?template=door-panel');
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 });
  await page.getByLabel('Design name').fill('Smith ensuite');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  await fits(page, 'shower designer');

  await page.goto(job);
  await pick(page, 'Design', 'Smith ensuite');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('link', { name: 'Design: Smith ensuite' })).toBeVisible();
  await fits(page, 'job with an item');

  await page.getByRole('button', { name: 'New quote' }).click();
  await expect(page.getByRole('heading', { name: /Q-000001/ })).toBeVisible();
  await pick(page, 'Job item', 'Smith ensuite');
  await page.getByRole('button', { name: 'Add item line' }).click();
  await expect(page.getByLabel('Description of Smith ensuite')).toBeVisible();
  await fits(page, 'quote');

  await page.goto(job);
  await page.getByRole('button', { name: 'New work order' }).click();
  await expect(page.getByRole('region', { name: 'Work orders' })).toContainText('WO-000001');
  await fits(page, 'job with a work order');
});

/** The owner session is a field principal too, so the page writes as the field app would. */
async function fieldWrite(page: Page, path: string, body: unknown, method = 'POST') {
  const status = await page.evaluate(
    async ([p, b, m]) => {
      const csrf = document.cookie.split('; ').find((c) => c.startsWith('og_csrf=')) ?? '';
      const res = await fetch(`/api/field${p}`, {
        method: m,
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': decodeURIComponent(csrf.slice('og_csrf='.length)),
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify(b),
      });
      return res.status;
    },
    [path, body, method] as const,
  );
  expect(status, path).toBeLessThan(300);
}
const json = (page: Page, path: string) =>
  page.evaluate(async (p) => (await fetch(`/api${p}`)).json() as Promise<unknown>, path);

test("the pairing dialog and a done visit's field report (screenshots)", async ({ page }) => {
  await page.goto('/settings?tab=scheduling');
  await page.getByLabel('New crew member: name').fill('Sam Lee');
  await page.getByRole('button', { name: 'Add crew member' }).click();
  const phones = page.getByRole('region', { name: 'Sam Lee: phones' });
  await phones.getByRole('button', { name: 'Pair a phone' }).click();
  const pair = page.getByRole('dialog', { name: 'Pair a phone for Sam Lee' });
  await expect(pair.getByRole('timer')).toContainText('Expires in 1');
  await shot(page, 'pairing-dialog');
  await page.keyboard.press('Escape');

  await page.goto('/customers');
  await page.getByRole('button', { name: 'New customer' }).click();
  await modal(page).getByLabel('Name').fill('Jo Smith');
  await modal(page).getByRole('button', { name: 'Save customer' }).click();
  await page.getByRole('link', { name: 'Jo Smith' }).click();
  await page.getByRole('button', { name: 'New job' }).click();
  await modal(page).getByLabel('Job title').fill('Ensuite shower');
  await modal(page).getByRole('button', { name: 'Create job' }).click();
  await expect(page.getByRole('heading', { name: 'J-000001 · Ensuite shower' })).toBeVisible();
  await page.getByRole('button', { name: 'New work order' }).click();
  const wos = page.getByRole('region', { name: 'Work orders' });
  await wos.getByRole('button', { name: 'Schedule' }).click();
  await modal(page).getByRole('button', { name: 'Save', exact: true }).click();

  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  // Booked once Save has answered (with or without warnings; the goto below closes the dialog).
  const booked = async () =>
    ((await json(page, `/visits?from=${day(-1)}&to=${day(30)}`)) as { id: string }[])[0];
  await expect.poll(booked).toBeDefined();
  const visit = await booked();
  if (visit === undefined) throw new Error('no visit booked');
  const t = Date.now();
  const log = crypto.randomUUID();
  await fieldWrite(page, `/visits/${visit.id}/clock-in`, {
    id: log,
    at: new Date(t - 135 * 60_000).toISOString(),
  });
  await fieldWrite(page, `/time-logs/${log}/clock-out`, { at: new Date(t).toISOString() });
  const bundle = (await json(page, `/field/visits/${visit.id}`)) as { tasks: { id: string }[] };
  for (const task of bundle.tasks)
    await fieldWrite(
      page,
      `/visit-tasks/${task.id}/outcome`,
      {
        outcome: 'partial',
        note: 'The back wall is out of plumb; the return panel needs a new template',
      },
      'PUT',
    );
  // A SYNTHETIC signature, drawn the way the field app's pad draws one.
  const signaturePng = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 300;
    c.height = 100;
    const g = c.getContext('2d');
    if (g === null) return '';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(20, 70);
    g.bezierCurveTo(60, 0, 90, 110, 130, 50);
    g.bezierCurveTo(160, 10, 200, 90, 280, 40);
    g.stroke();
    return c.toDataURL('image/png').split(',')[1] ?? '';
  });
  await fieldWrite(page, `/visits/${visit.id}/done`, {
    at: new Date(t).toISOString(),
    signedBy: 'Jo Smith',
    signaturePng,
  });

  await page.goto(`/schedule?visit=${visit.id}`);
  const report = page.getByRole('dialog').getByRole('region', { name: 'On site' });
  await expect(report).toContainText('Signed off by Jo Smith');
  await expect(report).toContainText('Partial');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled();
  await shot(page, 'visit-field-report');
});
