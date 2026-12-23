import { zonedToUtc } from '@openglazier/contracts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

// America/Regina has kept UTC−6 for decades, so Node (which seeds) and Chromium (which renders)
// agree on every instant whatever tzdata each ships.
const TZ = 'America/Regina';
const MON = '2027-01-11';
const TUE = '2027-01-12';
const WED = '2027-01-13';
const at = (date: string, time: string) => zonedToUtc(date, time, TZ).toISOString();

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

/** A day column's label, formatted by the page's own Intl. */
const label = (page: Page, date: string) =>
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
const column = async (page: Page, date: string) =>
  page.getByRole('group', { name: await label(page, date) });

async function workOrder(page: Page, customer: string, kind: string) {
  const c = await api<Row>(page, 'POST', '/customers', { name: customer, type: 'residential' });
  const job = await api<Row>(page, 'POST', '/jobs', { customerId: c.id, title: `${customer} job` });
  const wo = await api<Row>(page, 'POST', `/jobs/${job.id}/work-orders`, { kind });
  return api<Row>(page, 'POST', `/work-orders/${wo.id}/issue`, { version: wo.version });
}

/** SYNTHETIC: two crew, a double booking on Monday, Alex's training Wednesday, one WO to book. */
async function week(page: Page) {
  const sam = await api<Row>(page, 'POST', '/crew-members', { name: 'Sam', color: '#1c7ed6' });
  const alex = await api<Row>(page, 'POST', '/crew-members', { name: 'Alex', color: '#e8590c' });
  await workOrder(page, 'Jo Smith', 'install');
  const measure = await workOrder(page, 'Lee Chan', 'measure');
  await api(page, 'POST', `/work-orders/${measure.id}/visits`, {
    startsAt: at(MON, '09:00'),
    endsAt: at(MON, '10:30'),
    crewMemberIds: [sam.id],
    highlight: 'Bring the big ladder',
  });
  const service = await workOrder(page, 'Pat Moreau', 'service');
  await api(page, 'POST', `/work-orders/${service.id}/visits`, {
    startsAt: at(MON, '10:00'),
    endsAt: at(MON, '11:30'),
    crewMemberIds: [sam.id, alex.id],
  });
  await api(page, 'POST', '/blocked-time', {
    crewMemberId: alex.id,
    startsAt: at(WED, '12:00'),
    endsAt: at(WED, '16:00'),
    reason: 'Supplier training',
  });
}

const fitsWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** Drags a card by its top edge, so the drop point is its new start (1 px a minute from 07:00). */
const dragTo = (card: Locator, target: Locator, minutesAfter7: number) =>
  card.dragTo(target, {
    sourcePosition: { x: 10, y: 2 },
    targetPosition: { x: 20, y: minutesAfter7 + 2 },
  });

test('book an issued WO from the unscheduled list, drag it to tomorrow, reload: it is on tomorrow (roadmap exit)', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible(); // the mock is up
  await week(page);
  await page.goto(`/schedule?view=week&date=${MON}`);
  const monday = await column(page, MON);
  const double = monday.getByRole('button', { name: /WO-000003/ });
  await expect(double).toHaveAttribute('data-conflicts', '1');
  await expect(monday.getByRole('button', { name: /WO-000002/ })).toContainText(
    'Bring the big ladder',
  );
  await shot(page, 'schedule-week');
  expect(await fitsWidth(page)).toBe(true);

  await double.click();
  const visit = page.getByRole('dialog', { name: 'Visit WO-000003' });
  await expect(visit.getByText('Sam is booked on another visit 09:00–10:30')).toBeVisible();
  await expect(visit.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
  await shot(page, 'schedule-conflict');
  await page.keyboard.press('Escape');
  await expect(visit).toBeHidden();

  const toBook = page
    .getByRole('region', { name: 'To schedule' })
    .getByRole('button', { name: /WO-000001/ });
  if (isMobile) {
    // Touch has no HTML drag and drop: the dialog books it.
    await toBook.click();
    const dialog = page.getByRole('dialog', { name: 'Schedule WO-000001' });
    // The actions stay on screen at 390 px: no scrolling the dialog to find Save.
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
    await shot(page, 'visit-dialog');
    await dialog.getByLabel('Date').fill(TUE);
    await dialog.getByLabel('Start').fill('13:00');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByRole('button', { name: 'Done' }).click();
  } else {
    await dragTo(toBook, monday, 360);
    const booked = monday.getByRole('button', { name: /WO-000001/ });
    await expect(booked).toContainText('13:00–17:00');
    await dragTo(booked, await column(page, TUE), 360);
    await expect(page.getByRole('status')).toContainText('Moved WO-000001');
  }
  await page.reload();
  await expect((await column(page, TUE)).getByRole('button', { name: /WO-000001/ })).toContainText(
    '13:00–17:00',
  );
  await expect(monday.getByRole('button', { name: /WO-000001/ })).toHaveCount(0);

  await page.goto(`/schedule?view=day&date=${MON}`);
  await expect(
    page.getByRole('group', { name: 'Alex' }).getByRole('button', { name: /WO-000003/ }),
  ).toBeVisible();
  await shot(page, 'schedule-day');
  expect(await fitsWidth(page)).toBe(true);
});

test('the customer page confirms; the calendar card shows Confirmed', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible(); // the mock is up
  const wo = await workOrder(page, 'Jo Smith', 'install');
  const v = await api<Row>(page, 'POST', `/work-orders/${wo.id}/visits`, {
    startsAt: at(TUE, '08:00'),
    endsAt: at(TUE, '12:00'),
  });
  const { url } = await api<{ url: string }>(page, 'POST', `/visits/${v.id}/appointment-link`, {});
  await page.goto(new URL(url).pathname);
  await expect(page.getByRole('heading', { name: 'Your install' })).toBeVisible();
  await expect(page.getByText(/^Arriving between 8:00 a\.m\. and 10:00 a\.m\./)).toBeVisible();
  await shot(page, 'appointment');
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText(/Confirmed — see you on/)).toBeVisible();
  await shot(page, 'appointment-confirmed');
  expect(await fitsWidth(page)).toBe(true);

  await page.goto(`/schedule?view=week&date=${MON}`);
  await expect((await column(page, TUE)).getByRole('button', { name: /WO-000001/ })).toContainText(
    'Confirmed',
  );
});
