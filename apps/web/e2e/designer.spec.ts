import { expect, test, type Page } from '@playwright/test';
import type * as Client from '../src/features/design/useLiveSolve.js';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
  await page.goto('/designs/_test-panel');
  await expect(page.getByTestId('viewer3d').locator('canvas')).toBeVisible({ timeout: 30_000 }); // cold worker
});

const drawingText = async (page: Page) =>
  decodeURIComponent(
    (await page.getByRole('img', { name: 'Shop drawing' }).getAttribute('src')) ?? '',
  );

test('width drives the 3D view and the shop drawing; bad input shows diagnostics', async ({
  page,
}) => {
  const viewer = page.getByTestId('viewer3d');
  const width = page.getByLabel('Width', { exact: true });
  await expect(page.getByText('No problems found.')).toBeVisible();
  await expect(viewer.getByText('20"', { exact: true })).toBeVisible();
  await expect(viewer).toHaveScreenshot('phase3-viewer.png', { maxDiffPixelRatio: 0.01 });
  expect(await drawingText(page)).toContain('>20"<');
  const before = await viewer.screenshot();

  await width.fill('36 3/8');
  await expect(viewer.getByText('36 3/8"', { exact: true })).toBeVisible();
  await expect.poll(() => drawingText(page)).toContain('>36 3/8"<');
  expect((await viewer.screenshot()).equals(before)).toBe(false);
  await shot(page, 'test-panel');

  await page.getByLabel('Hole diameter').fill('1/2');
  await page.getByLabel('Hole centre from left').fill('1/2');
  await page.getByLabel('Hole centre from bottom').fill('15');
  await expect(page.getByText('HOLE_TOO_CLOSE_TO_EDGE')).toBeVisible();
  await shot(page, 'test-panel-diagnostic');

  await width.fill('-5');
  await expect(page.getByText('INPUT_INVALID').first()).toBeVisible();
  await width.fill('wide');
  await expect(page.getByText(/Not a recognised length/)).toBeVisible();
});

test('orbiting renders frames without creating geometry', async ({ page, isMobile }) => {
  const info = () =>
    page.evaluate(() => {
      const i = (
        window as unknown as {
          __ogViewerInfo: { render: { frame: number }; memory: { geometries: number } };
        }
      ).__ogViewerInfo;
      return { frames: i.render.frame, geometries: i.memory.geometries };
    });
  const viewer = page.getByTestId('viewer3d');
  await viewer.scrollIntoViewIfNeeded();
  const box = await viewer.boundingBox();
  if (box === null) throw new Error('viewer not laid out');
  const before = await info();
  await page.waitForTimeout(300);
  expect(await info()).toEqual(before); // idle: no render loop
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (isMobile) {
    // Playwright has no touch drag; send raw touch events (Chromium only).
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx, y }],
      });
    await touch('touchStart', 0);
    for (let i = 1; i <= 30; i++) await touch('touchMove', i * 4);
    await touch('touchEnd', 0);
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) await page.mouse.move(x + i * 4, y + i);
    await page.mouse.up();
  }
  const after = await info();
  expect(after.frames).toBeGreaterThanOrEqual(before.frames + 20);
  expect(after.geometries).toBe(before.geometries);
});

test('a long solve in the worker leaves the main thread free for input', async ({ page }) => {
  await page.evaluate(() => {
    const client = '/src/features/design/useLiveSolve.ts';
    const run = async () => {
      const { wrapWorker } = (await import(client)) as typeof Client;
      const worker = wrapWorker(new Worker('/e2e/slow.worker.ts', { type: 'module' }));
      let maxGapMs = 0;
      let last = performance.now();
      const tick = setInterval(() => {
        const now = performance.now();
        maxGapMs = Math.max(maxGapMs, now - last);
        last = now;
      }, 10);
      const start = performance.now();
      const { result } = await worker.solve(1, 'test-panel', null, {} as never);
      const tookMs = performance.now() - start;
      clearInterval(tick);
      worker.terminate();
      return { tookMs, maxGapMs, code: result.diagnostics[0]?.code };
    };
    Object.assign(window, { __slowSolve: run() });
  });
  const width = page.getByLabel('Width', { exact: true });
  await width.fill('25');
  await expect(width).toHaveValue('25');
  const solving = await page.evaluate(() =>
    Promise.race([
      (window as unknown as { __slowSolve: Promise<unknown> }).__slowSolve.then(() => false),
      Promise.resolve(true),
    ]),
  );
  expect(solving).toBe(true); // typing finished while the worker was still busy
  const r = await page.evaluate(
    () =>
      (
        window as unknown as {
          __slowSolve: Promise<{ tookMs: number; maxGapMs: number; code?: string }>;
        }
      ).__slowSolve,
  );
  expect(r.code).toBe('INPUT_INVALID');
  expect(r.tookMs).toBeGreaterThan(1400);
  // A solve on the main thread would stall it ~1500 ms; SwiftShader frames of the page's own
  // re-render (software WebGL) account for the gaps seen, ~140 ms at worst.
  expect(r.maxGapMs).toBeLessThan(500);
});
