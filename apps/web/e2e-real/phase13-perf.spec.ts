// Named phase13-*: the real specs run in file order on one instance, after phase1.spec.ts saved OWNER_STATE.
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { expect, test } from '@playwright/test';
import { OWNER_STATE } from './owner.js';

test.use({ storageState: OWNER_STATE });

// Spec §7: saving a design answers in under 300 ms at the 95th percentile on the real stack.
test('design save p95 < 300 ms: one SAMPLE-priced shower design saved 50 times with PUT', async ({
  page,
}, info) => {
  const [template] = DESIGN_MODULES.shower.templates();
  if (!template) throw new Error('no shower template');
  const csrf = (await page.context().cookies()).find((c) => c.name === 'og_csrf')?.value ?? '';
  const headers = { 'x-csrf-token': csrf };
  const created = await page.request.post('/api/designs', {
    headers,
    data: { moduleId: 'shower', name: 'SYNTHETIC save p95', input: template.input },
  });
  expect(created.status()).toBe(201);
  let { id, version } = (await created.json()) as { id: string; version: number };
  const ms: number[] = [];
  for (let n = 0; n < 50; n++) {
    const t0 = performance.now();
    const saved = await page.request.put(`/api/designs/${id}`, {
      headers,
      data: { version, name: `SYNTHETIC save p95 #${String(n)}`, input: template.input },
    });
    ms.push(performance.now() - t0);
    expect(saved.status()).toBe(200);
    ({ id, version } = (await saved.json()) as { id: string; version: number });
  }
  ms.sort((a, b) => a - b);
  const p95 = ms[Math.ceil(ms.length * 0.95) - 1] ?? Infinity;
  info.annotations.push({
    type: 'save p95',
    description: `${p95.toFixed(1)} ms (median ${(ms[25] ?? 0).toFixed(1)} ms)`,
  });
  console.log(
    `design save p95 ${p95.toFixed(1)} ms, median ${(ms[25] ?? 0).toFixed(1)} ms, max ${(ms.at(-1) ?? 0).toFixed(1)} ms`,
  );
  expect(p95).toBeLessThan(300);
});
