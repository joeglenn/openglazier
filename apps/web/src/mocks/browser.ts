import { setupWorker } from 'msw/browser';
import { loadDb, resetMockDb } from './db.js';
import { handlers } from './handlers.js';

export async function startMockWorker(): Promise<void> {
  resetMockDb(loadDb()); // re-syncs the og_csrf cookie with stored (or e2e-seeded) state
  await setupWorker(...handlers).start({ onUnhandledFrame: 'bypass' });
}
