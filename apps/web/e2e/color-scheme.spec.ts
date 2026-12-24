import { expect, test, type Page } from '@playwright/test';
import { seededOwner } from '../src/mocks/db.js';
import { seed, shot } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await seed(page, seededOwner());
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

/**
 * Light boxes (luminance > 0.4) and text under WCAG AA (4.5:1) on the page. A drawing's white
 * paper counts unless the dark filter inverts it; a box needs 50 × 50 px (a switch thumb is white).
 */
const audit = (page: Page) =>
  page.evaluate(() => {
    type C = [number, number, number, number];
    const parse = (s: string): C | null => {
      const n = /^rgba?\(([^)]+)\)$/
        .exec(s)?.[1]
        ?.split(/[\s,/]+/)
        .map(Number);
      if (n) return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1];
      const f = /^color\(srgb ([^)]+)\)$/
        .exec(s)?.[1]
        ?.split(/[\s/]+/)
        .map(Number);
      return f ? [(f[0] ?? 0) * 255, (f[1] ?? 0) * 255, (f[2] ?? 0) * 255, f[3] ?? 1] : null;
    };
    const over = (top: C, under: C): C => {
      const a = top[3];
      return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (under[i] ?? 0) * (1 - a)).concat(1) as C;
    };
    const lum = (c: C) =>
      c
        .slice(0, 3)
        .map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        .reduce((s, v, i) => s + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
    /** The colour behind `el`: its own and its ancestors' backgrounds, composited. */
    const behind = (el: Element | null): C => {
      if (el === null) return [255, 255, 255, 1];
      const bg = parse(getComputedStyle(el).backgroundColor) ?? [0, 0, 0, 0];
      return bg[3] >= 1 ? bg : over(bg, behind(el.parentElement));
    };
    const cls = (el: Element | null) => (el?.getAttribute('class') ?? '').split(' ', 1).join('');
    const name = (el: Element) =>
      `${cls(el.parentElement)} > ${el.tagName.toLowerCase()}.${cls(el)} "${el.textContent.trim().slice(0, 30)}"`;
    const light: string[] = [];
    const low: string[] = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const style = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const bg = parse(style.backgroundColor);
      if (bg && bg[3] >= 0.5 && r.width * r.height > 2500 && !style.filter.includes('invert'))
        if (lum(behind(el)) > 0.4) light.push(name(el));
      const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      if (!text || el.closest('[disabled],[data-disabled],[aria-disabled="true"]')) continue;
      const fg = parse(style.color);
      if (fg === null) continue;
      const back = behind(el);
      const [a, b] = [lum(over(fg, back)), lum(back)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) low.push(`${name(el)} ${ratio.toFixed(2)}`);
    }
    return { light, low };
  });

type Scheme = 'dark' | 'light';

async function expectScheme(page: Page, scheme: Scheme, name: string) {
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme);
  await page.mouse.move(0, 0); // resting colours: a hover tint is not what the page shows
  const { light, low } = await audit(page);
  expect({ light: scheme === 'dark' ? light : [], low }).toEqual({ light: [], low: [] });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => {
    scrollTo(0, 0);
  });
  await shot(page, name, scheme);
}

// The app follows the OS by default; every page reads well (AA) in both schemes.
for (const scheme of ['dark', 'light'] as const) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme });

    test('dashboard, calendar and the shower designer (3D and plan)', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible();
      await expectScheme(page, scheme, 'dashboard');

      await page.goto('/schedule');
      await expect(page.getByRole('heading', { name: /schedule/i }).first()).toBeVisible();
      await expectScheme(page, scheme, 'calendar');

      await page.goto('/designs/shower?template=door-panel');
      await expect(page.getByTestId('result-hash')).not.toBeEmpty({ timeout: 30_000 }); // cold dev worker
      const viewer = page.getByTestId('viewer3d');
      await expect(viewer.locator('canvas')).toBeVisible();
      // The WebGL scene background: a corner pixel of the viewer, decoded by the page.
      const png = (await viewer.screenshot()).toString('base64');
      const corner = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement('canvas');
        [c.width, c.height] = [img.width, img.height];
        const g = c.getContext('2d');
        g?.drawImage(img, 0, 0);
        return [...(g?.getImageData(2, 2, 1, 1).data ?? [])];
      }, png);
      const level = Math.max(...corner.slice(0, 3));
      expect(scheme === 'dark' ? level < 80 : level > 200).toBe(true);
      await expectScheme(page, scheme, 'shower-3d');
      if ((page.viewportSize()?.width ?? 0) < 992) {
        await page.getByRole('radiogroup', { name: 'View' }).getByText('Plan').click();
      }
      await expect(page.getByAltText('Plan view')).toBeVisible();
      await expectScheme(page, scheme, 'shower-plan');
    });

    test('the Reports page, every tab', async ({ page }) => {
      for (const tab of ['jobs', 'quotes', 'cash-flow', 'customers', 'suppliers', 'visits']) {
        await page.goto(`/reports?tab=${tab}&from=2025-01-01&to=2025-03-31&asOf=2025-03-31`);
        await expect(page.getByRole('tabpanel')).toContainText('SYN');
        await expectScheme(page, scheme, `reports-${tab}`);
      }
    });

    test('quote editor and the customer portal', async ({ page, context }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible(); // the mock worker is up
      const c = await api<Row>(page, 'POST', '/customers', {
        name: 'Jo Smith',
        type: 'residential',
      });
      const job = await api<Row>(page, 'POST', '/jobs', {
        customerId: c.id,
        title: 'Ensuite shower',
      });
      const q = await api<Row & { revision: { options: Row[] } }>(
        page,
        'POST',
        `/jobs/${job.id}/quotes`,
      );
      const line = await api<Row>(
        page,
        'POST',
        `/quote-options/${q.revision.options[0]?.id ?? ''}/lines`,
        {
          version: q.version,
          line: {
            kind: 'manual',
            description: 'Frameless shower, 3/8" clear',
            qty: 1,
            unitPrice: { cents: '123450' },
          },
        },
      );
      await page.goto(`/quotes/${q.id}`);
      await expect(page.getByLabel('Description of Frameless shower, 3/8" clear')).toBeVisible();
      await expectScheme(page, scheme, 'quote-editor');

      const sent = await api<{ portalUrl: string }>(page, 'POST', `/quotes/${q.id}/send`, {
        version: line.version,
      });
      const customer = await context.newPage();
      await customer.goto(new URL(sent.portalUrl).pathname);
      await expect(customer.getByText('Jo Smith').first()).toBeVisible();
      await expectScheme(customer, scheme, 'portal');

      // The cancelled badge, whose stock colour vanishes on a dark page.
      await page.reload();
      await page.getByRole('button', { name: 'Cancel quote' }).click();
      await expect(page.getByText('cancelled', { exact: true })).toBeVisible();
      await expectScheme(page, scheme, 'quote-cancelled');
    });
  });
}
