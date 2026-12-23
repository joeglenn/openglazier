import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_DB_KEY, type MockDb } from '../src/mocks/db.js';

/** Seeds the mock api state before the app loads (kept across reloads). */
export async function seed(page: Page, db: Partial<MockDb>): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [MOCK_DB_KEY, JSON.stringify(db)] as const,
  );
}

/** Saves a labelled (mock or real) screenshot when OG_SHOTS names a directory; a no-op otherwise. */
export async function shot(
  page: Page,
  name: string,
  label = 'mock',
  fullPage = true,
): Promise<void> {
  const dir = process.env['OG_SHOTS'];
  if (dir === undefined || dir === '') return;
  mkdirSync(dir, { recursive: true });
  const width = page.viewportSize()?.width ?? 0;
  await page.screenshot({ path: join(dir, `${label}-${width}-${name}.png`), fullPage });
}

/** A calendar day column's label, formatted by the page's own Intl as the schedule formats it. */
export const dayLabel = (page: Page, date: string): Promise<string> =>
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
