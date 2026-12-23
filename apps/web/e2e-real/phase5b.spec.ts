import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { shot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/** Phase 5b against the real api and real Caddy, as phase1.spec.ts's signed-in owner. */
test.use({ storageState: OWNER_STATE });

const OPEN_CORNER = fileURLToPath(
  new URL('../../../fixtures/dxf/open-corner-in.dxf', import.meta.url),
);

test('a SYNTHETIC Flexijet DXF with an open corner imports, previews and becomes a flat-glass design', async ({
  page,
}) => {
  await page.goto('/designs/import-dxf');
  await page.locator('input[type=file]').setInputFiles(OPEN_CORNER);
  await expect(page.getByText('A corner was joined')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('table', { name: 'Cut list' })).toContainText('10"10"rectangle');
  await shot(page, 'dxf-import', 'real');

  await page.getByRole('button', { name: 'Create design' }).click();
  await expect(page).toHaveURL(/\/designs\/flat-glass\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeDisabled({ timeout: 30_000 });
  const hash = page.getByTestId('result-hash');
  await expect(hash).not.toBeEmpty({ timeout: 30_000 });
  // The browser's live solve of the stored input gives the hash the api stored.
  const id = page.url().split('/').at(-1) ?? '';
  const stored = (await (await page.request.get(`/api/designs/${id}`)).json()) as {
    resultHash: string;
    input: { source?: { kind: string; fileName: string } };
  };
  expect(stored.input.source).toMatchObject({ kind: 'dxf', fileName: 'open-corner-in.dxf' });
  await expect(hash).toHaveText(stored.resultHash);
  await shot(page, 'flat-imported', 'real');
});
