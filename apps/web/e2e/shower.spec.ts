import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
});

const open = async (page: Page, template: string) => {
  await page.goto(`/designs/shower?template=${template}`);
  await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold dev worker
};
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 992;
/** A field in an input section; a phone opens only Opening at first. */
const field = async (page: Page, section: string, label: string) => {
  const control = page.getByRole('button', { name: section, exact: true });
  if ((await control.getAttribute('aria-expanded')) === 'false') await control.click();
  return page.getByLabel(label, { exact: true });
};
const row = (page: Page, panel: string) =>
  page.getByRole('table', { name: 'Cut list' }).getByRole('row').filter({ hasText: panel });
const drawing = async (page: Page, name: string) =>
  decodeURIComponent((await page.getByAltText(name).getAttribute('src')) ?? '');
const frames = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __ogViewerInfo: { render: { frame: number } } }).__ogViewerInfo.render
        .frame,
  );
/** The first save opens the design at its own url, where there is no template picker. */
const saveNew = async (page: Page) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/designs\/shower\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('combobox', { name: 'Template' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
};

test('template → change the width → cut sizes, drawing and 3D follow; fits a phone', async ({
  page,
}) => {
  await open(page, 'door-panel');
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await expect(row(page, 'd1 (door)')).toContainText('24"71 1/2"rectangle');
  await expect(row(page, 'p1 (fixed)')).toContainText('35 1/4"71 3/4"');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, 'shower-door-panel');

  for (const label of ['Width at top', 'Width at middle', 'Width at bottom']) {
    await page.getByLabel(label, { exact: true }).fill('64');
  }
  await expect(row(page, 'p1 (fixed)')).toContainText('39 1/4"71 3/4"');
  await expect.poll(() => drawing(page, 'Front elevation')).toContain('>39 1/4"<');
  expect(await drawing(page, 'Plan view')).toContain('class="swing"');
});

test('3D leads; elevation and plan sit side by side on a desktop, one view at a time on a phone', async ({
  page,
}) => {
  await open(page, 'door-panel');
  const viewer = page.getByTestId('viewer3d');
  const elevation = page.getByAltText('Front elevation');
  const plan = page.getByAltText('Plan view');
  await expect(viewer).toBeVisible();
  if (phone(page)) {
    await expect(elevation).toBeHidden();
    const views = page.getByRole('radiogroup', { name: 'View' });
    await views.getByText('Elevation').click();
    await expect(elevation).toBeVisible();
    await expect(viewer).toBeHidden();
    await shot(page, 'shower-phone-elevation');
    await views.getByText('Plan').click();
    await expect(plan).toBeVisible();
    await expect(elevation).toBeHidden();
  } else {
    await expect(page.getByRole('radiogroup', { name: 'View' })).toBeHidden();
    const v = await viewer.boundingBox();
    const e = await elevation.boundingBox();
    const p = await plan.boundingBox();
    if (!v || !e || !p) throw new Error('a view has no box');
    // 3D is the big view, about 60% of the 900 px window; the drawings share the row under it.
    expect(v.height).toBeGreaterThan(500);
    expect([e.y > v.y + v.height, Math.abs(e.y - p.y) < 40, p.x > e.x]).toEqual([true, true, true]);
  }
});

test('the drawings show the whole shower, with cut sizes readable at this width', async ({
  page,
}) => {
  await open(page, 'door-panel-return-90');
  for (const [alt, view] of [
    ['Front elevation', 'Elevation'],
    ['Plan view', 'Plan'],
  ] as const) {
    if (phone(page)) await page.getByRole('radiogroup', { name: 'View' }).getByText(view).click();
    const img = page.getByAltText(alt);
    await expect(img).toBeVisible();
    const m = await img.evaluate((el: HTMLImageElement) => {
      const svg = decodeURIComponent(el.src.slice(el.src.indexOf(',') + 1));
      const [, , w = 1, h = 1] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? '').split(' ').map(Number);
      const sizes = [...svg.matchAll(/font-size="([\d.]+)" text-anchor/g)].map((x) => Number(x[1]));
      const scale = Math.min(el.clientWidth / w, el.clientHeight / h);
      return {
        natural: el.naturalWidth / el.naturalHeight,
        shown: el.clientWidth / el.clientHeight,
        drawn: w / h,
        contain: getComputedStyle(el).objectFit === 'contain',
        textPx: sizes.length ? Math.min(...sizes) * scale : null,
      };
    });
    // The image's own ratio is the drawing's, and the box shows all of it (no crop).
    expect(Math.abs(m.natural - m.drawn)).toBeLessThan(0.01);
    expect(m.contain || Math.abs(m.shown - m.drawn) < 0.02).toBe(true);
    if (alt === 'Front elevation') expect(m.textPx).toBeGreaterThanOrEqual(12);
  }
  await shot(page, 'shower-drawings');
});

test('optional measures say what a blank does; the hash is behind Details; no empty Length column', async ({
  page,
}) => {
  await open(page, 'door-panel');
  await expect(page.getByLabel('Height at left', { exact: true })).toHaveAttribute(
    'placeholder',
    'optional — uses glass height',
  );
  await expect(await field(page, 'Door', 'Door width')).toHaveAttribute('placeholder', 'auto');
  const hardware = page.getByRole('table', { name: 'Hardware' });
  await expect(hardware.getByRole('columnheader', { name: 'Item' })).toBeVisible();
  await expect(hardware.getByRole('columnheader', { name: 'Length' })).toHaveCount(0);
  const hash = page.getByTestId('result-hash');
  await expect(hash).toBeHidden();
  await page.getByText('Details', { exact: true }).click();
  await expect(hash).toBeVisible();

  await open(page, 'sliding-bypass');
  await expect(hardware.getByRole('columnheader', { name: 'Length' })).toBeVisible();
});

test('an out-of-plumb wall gives a trapezoid panel', async ({ page }) => {
  await open(page, 'door-panel');
  await page.getByLabel('Width at top', { exact: true }).fill('60 1/2');
  await expect(row(page, 'p1 (fixed)')).toContainText('trapezoid');
  await expect(row(page, 'd1 (door)')).toContainText('rectangle');
  await shot(page, 'shower-out-of-plumb');
});

test('a door too heavy for its hinges is blocking', async ({ page }) => {
  await open(page, 'door-panel');
  await (await field(page, 'Door', 'Door width')).fill('36');
  await field(page, 'Glass', 'Glass height');
  await page.getByRole('combobox', { name: 'Glass thickness' }).click();
  await page.getByRole('option', { name: '1/2"' }).click();
  await expect(page.getByText('DOOR_TOO_HEAVY')).toBeVisible();
  await expect(page.getByText('Blocking', { exact: true })).toBeVisible();
  await shot(page, 'shower-door-too-heavy');
});

test('a knee wall with a bench renders the triple notch, clamped only where glass is left', async ({
  page,
}) => {
  await open(page, 'knee-wall-notched');
  await expect(row(page, 'p1 (fixed)')).toContainText('3 notches');
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible();
  await expect(page.getByText('No problems found.')).toBeVisible();
  // 35 1/4" panel less the 16 1/4" bench: 19" of curb (2 clamps); 72" less 36 1/4": 35 3/4" of wall (2).
  const clamps = page
    .getByRole('table', { name: 'Hardware' })
    .getByRole('row')
    .filter({ hasText: 'GENERIC-CLAMP' })
    .filter({ hasText: 'p1' });
  await expect(clamps).toHaveText('GENERIC-CLAMP4p1');
  await shot(page, 'shower-triple-notch');
});

test('the door swings open, then the render loop stops; reduced motion jumps', async ({ page }) => {
  await open(page, 'door-panel-return-90');
  const viewer = page.getByTestId('viewer3d');
  await expect(viewer.locator('canvas')).toBeVisible();
  await viewer.scrollIntoViewIfNeeded();
  // Settle before measuring too: on a slow host the first solve and resize still redraw.
  const idle = async () => {
    let n = await frames(page);
    await expect
      .poll(
        async () => {
          const prev = n;
          await page.waitForTimeout(300);
          n = await frames(page);
          return n - prev;
        },
        { timeout: 10_000 },
      )
      .toBe(0);
    return n;
  };
  const before = await idle();
  await page.getByRole('button', { name: 'Open door' }).click();
  await expect(page.getByRole('button', { name: 'Close door' })).toBeVisible();
  const swung = await idle();
  // Rendered, then stopped. Not >= 2: on a loaded host one SwiftShader frame can outlast the whole swing.
  expect(swung).toBeGreaterThan(before);
  await shot(page, 'shower-door-open');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Close door' }).click();
  await expect(page.getByRole('button', { name: 'Open door' })).toBeVisible();
  await page.waitForTimeout(300);
  expect(await frames(page)).toBeLessThanOrEqual(swung + 2);
});

test('save creates then updates the design; the server agrees with the browser; DXF downloads', async ({
  page,
}) => {
  await open(page, 'door-panel');
  await expect(page.getByText('Save the design to price it.')).toBeVisible();
  await saveNew(page);
  await (await field(page, 'Door', 'Door width')).fill('26');
  await expect(row(page, 'd1 (door)')).toContainText('26"');
  await expect(page.getByText('As of the last save; save to update it.')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled();
  await expect(page.getByText(/Developer warning/)).toHaveCount(0); // clientHashMatches: true

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download DXF' }).click(),
  ]);
  const path = await download.path();
  const dxf = await readFile(path, 'utf8');
  expect(dxf).toContain('LWPOLYLINE');
  await shot(page, 'shower-saved');
});

test('a named design is priced on save, listed under Designs with its price, and opens again', async ({
  page,
}) => {
  await open(page, 'door-panel');
  await page.getByLabel('Design name').fill('Smith ensuite');
  await saveNew(page);
  const sell = page.getByTestId('sell-price');
  await expect(sell).toHaveText(/^\$[\d,]+\.\d\d$/);
  const price = (await sell.textContent()) ?? '';
  // The SAMPLE Prairie book prices glass and polish, not the generic hardware.
  await expect(page.getByText('MISSING_PRICE')).toBeVisible();
  await expect(page.getByText('GENERIC-HINGE', { exact: true }).first()).toBeVisible();
  await page.getByText('Cost and margin').click();
  await expect(page.getByText(/^Cost \$[\d,]+\.\d\d · margin -?\d+\.\d%$/)).toBeVisible();
  await shot(page, 'shower-priced');

  await page.goto('/designs');
  const listed = page.getByRole('row').filter({ hasText: 'Smith ensuite' });
  await expect(listed).toContainText('Shower');
  await expect(listed).toContainText(price);
  await shot(page, 'designs-list');
  await listed.getByRole('link', { name: 'Smith ensuite' }).click();
  await expect(page.getByLabel('Design name')).toHaveValue('Smith ensuite');
  await expect(page.getByTestId('sell-price')).toHaveText(price);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });

  await page.goto('/designs');
  await page.getByRole('button', { name: 'New design' }).click();
  await expect(page).toHaveURL(/\/designs\/shower\?template=inline-door$/);
});
