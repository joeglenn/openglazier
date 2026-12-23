import { test } from '@playwright/test';

// TODO(Task 14): the real api lands with lane B; then this runs spec E2E 2 through Caddy.
test.skip('spec E2E 2: offline note + photo + clock-out queue, survive a reload offline, and sync exactly once on reconnect', () => {
  // Seed through the owner api, open /field/visits/:id online, go offline, queue three items,
  // reload offline (service worker + IndexedDB), reconnect, then count exactly one of each.
});
